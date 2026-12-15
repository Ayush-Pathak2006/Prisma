import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { ProviderError } from "../providers/provider-error.js";
import { traceAttempt } from "../traces/attempts.js";

export const providerAttemptTimeoutMs = 18_000;
const retryableStatus = new Set([500, 502, 503, 504]);

export class GatewayError extends Error {
  constructor(status, code, message, requestId = null) {
    super(message);
    this.name = "GatewayError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function isRetryable(error) {
  return (
    error instanceof ProviderError &&
    (error.code === "network" ||
      error.code === "timeout" ||
      (error.code === "unavailable" && retryableStatus.has(error.status)))
  );
}

function providerFailure(error, signal, requestId) {
  if (
    signal.aborted ||
    (error instanceof ProviderError && error.code === "timeout")
  ) {
    return new GatewayError(
      504,
      "upstream_timeout",
      "The model provider timed out.",
      requestId,
    );
  }
  if (error instanceof ProviderError && error.code === "rate_limit") {
    return new GatewayError(
      503,
      "upstream_rate_limit",
      "The model provider is rate limited.",
      requestId,
    );
  }
  if (error instanceof ProviderError && error.code === "content_blocked") {
    return new GatewayError(
      422,
      "content_blocked",
      "The model provider blocked the content.",
      requestId,
    );
  }
  return new GatewayError(
    502,
    "upstream_error",
    "The model provider did not complete the request.",
    requestId,
  );
}

async function callWithRetry(attempt, waitForRetry) {
  try {
    return await traceAttempt(attempt);
  } catch (error) {
    if (attempt.signal.aborted || !isRetryable(error)) throw error;
  }

  await waitForRetry(attempt.signal);
  return traceAttempt(attempt);
}

export function createGatewayService({
  budgetService,
  provider,
  usageService,
  // Start before admission and stop upstream work with time reserved for the
  // final database write, which has its own connection and query limits.
  providerWindowMs = 42_000,
  waitForRetry = (signal) => delay(randomInt(100, 251), undefined, { signal }),
}) {
  return {
    async complete({ apiKeyId, messages, maxOutputTokens }) {
      if (!provider) {
        throw new GatewayError(
          503,
          "provider_unconfigured",
          "The model provider is unavailable.",
        );
      }
      const signal = globalThis.AbortSignal.timeout(providerWindowMs);

      let admission;
      try {
        admission = await budgetService.admit({
          apiKeyId,
          requestedModel: provider.model,
        });
      } catch {
        throw new GatewayError(
          503,
          "admission_unavailable",
          "Request admission is temporarily unavailable.",
        );
      }
      if (admission.outcome === "exhausted") {
        throw new GatewayError(
          429,
          "budget_exhausted",
          "This key has used its request allowance.",
        );
      }
      if (admission.outcome === "inactive") {
        throw new GatewayError(
          401,
          "unauthorized",
          "A valid virtual API key is required.",
        );
      }
      if (admission.outcome !== "admitted" || !admission.request?.id) {
        throw new GatewayError(
          503,
          "admission_unavailable",
          "Request admission is temporarily unavailable.",
        );
      }

      const request = admission.request;
      const ownership = { apiKeyId, requestId: request.id };
      const attempts = [];
      let result;
      try {
        result = await callWithRetry(
          { provider, input: { messages, maxOutputTokens }, signal, attempts },
          waitForRetry,
        );
      } catch (error) {
        const failure = providerFailure(error, signal, request.id);
        try {
          await usageService.recordFailure({ ...ownership, attempts });
        } catch {
          throw new GatewayError(
            503,
            "usage_unavailable",
            "The request outcome could not be saved.",
            request.id,
          );
        }
        throw failure;
      }

      try {
        await usageService.recordSuccess({
          ...ownership,
          provider: result.provider,
          model: result.model,
          usage: result.usage,
          attempts,
        });
      } catch {
        // Do not repeat upstream work or overwrite a possibly committed result.
        throw new GatewayError(
          503,
          "usage_unavailable",
          "The request outcome could not be saved.",
          request.id,
        );
      }

      return { request, result };
    },
  };
}
