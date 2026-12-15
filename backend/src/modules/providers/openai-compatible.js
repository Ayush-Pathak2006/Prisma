import { z } from "zod";
import { chatMessages, maxOutputTokens } from "./chat-request.js";
import { ProviderError } from "./provider-error.js";

const requestSchema = z.object({
  messages: chatMessages,
  maxOutputTokens,
});

function statusError(status) {
  if (status === 401 || status === 403) {
    return new ProviderError(
      "authentication",
      "Provider denied access.",
      status,
    );
  }
  if (status === 402 || status === 404) {
    return new ProviderError(
      "configuration",
      "Provider billing or model configuration failed.",
      status,
    );
  }
  if (status === 429) {
    return new ProviderError(
      "rate_limit",
      "Provider rate or quota limit reached.",
      status,
    );
  }
  if (status === 408 || status === 504) {
    return new ProviderError("timeout", "Provider request timed out.", status);
  }
  if (status >= 500) {
    return new ProviderError("unavailable", "Provider is unavailable.", status);
  }
  if (status === 400 || status === 422) {
    return new ProviderError(
      "invalid_request",
      "Provider rejected the request.",
      status,
    );
  }
  return new ProviderError(
    "upstream_error",
    "Provider returned an unexpected HTTP status.",
    status,
  );
}

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeResponse(body, provider, model) {
  const choice = body?.choices?.[0];
  if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) {
    throw new ProviderError(
      "content_blocked",
      "Provider declined to return the requested content.",
    );
  }
  const text = choice?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw new ProviderError(
      "invalid_response",
      "Provider returned no usable text.",
    );
  }

  const usage = body.usage;
  return {
    provider,
    model:
      typeof body.model === "string" && body.model.trim() ? body.model : model,
    text,
    finishReason:
      typeof choice.finish_reason === "string" ? choice.finish_reason : null,
    usage: {
      inputTokens: tokenCount(usage?.prompt_tokens),
      outputTokens: tokenCount(usage?.completion_tokens),
      totalTokens: tokenCount(usage?.total_tokens),
      cachedInputTokens: tokenCount(
        usage?.prompt_tokens_details?.cached_tokens,
      ),
      reasoningTokens: tokenCount(
        usage?.completion_tokens_details?.reasoning_tokens,
      ),
    },
  };
}

export function createChatClient(
  { provider, endpoint, model, apiKey },
  { fetchImpl = globalThis.fetch, timeoutMs = 12_000 } = {},
) {
  async function generate(request, { signal: deadline } = {}) {
    const input = requestSchema.safeParse(request);
    if (!input.success) {
      throw new ProviderError(
        "invalid_request",
        "Expected text chat messages and a valid output limit.",
      );
    }

    // Either timeout can interrupt the request or reading its response.
    const attempt = globalThis.AbortSignal.timeout(timeoutMs);
    const signal = deadline
      ? globalThis.AbortSignal.any([attempt, deadline])
      : attempt;
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: input.data.messages,
          max_tokens: input.data.maxOutputTokens,
          stream: false,
        }),
        signal,
      });
    } catch {
      if (signal.aborted) {
        throw new ProviderError("timeout", "Provider request timed out.");
      }
      throw new ProviderError("network", "Provider connection failed.");
    }

    if (!response.ok) {
      // Upstream error bodies can contain input or account details.
      await response.body?.cancel().catch(() => {});
      throw statusError(response.status);
    }

    let body;
    try {
      body = await response.json();
    } catch {
      if (signal.aborted) {
        throw new ProviderError("timeout", "Provider response timed out.");
      }
      throw new ProviderError(
        "invalid_response",
        "Provider response could not be read.",
      );
    }

    return normalizeResponse(body, provider, model);
  }

  return { provider, model, generate };
}
