import { performance } from "node:perf_hooks";
import { z } from "zod";
import { ProviderError } from "../providers/provider-error.js";

const errorCode = z.enum([
  "authentication",
  "configuration",
  "content_blocked",
  "invalid_request",
  "invalid_response",
  "network",
  "rate_limit",
  "timeout",
  "unavailable",
  "upstream_error",
]);
const upstreamStatus = z.number().int().min(400).max(599);
const attempt = z
  .object({
    attemptNumber: z.number().int().min(1).max(2),
    provider: z.string().min(1).max(64),
    model: z.string().min(1).max(128),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    durationMs: z.number().int().min(0).max(2_147_483_647),
    outcome: z.enum(["succeeded", "failed"]),
    errorCode: errorCode.nullable(),
    upstreamStatus: upstreamStatus.nullable(),
  })
  .refine((detail) =>
    detail.outcome === "succeeded"
      ? detail.errorCode === null && detail.upstreamStatus === null
      : detail.errorCode !== null,
  );

export const attemptList = z
  .array(attempt)
  .max(2)
  .refine((entries) =>
    entries.every((entry, index) => entry.attemptNumber === index + 1),
  );

export async function traceAttempt({ provider, input, signal, attempts }) {
  signal.throwIfAborted();
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let outcome = "succeeded";
  let error = null;
  let status = null;

  try {
    return await provider.generate(input, { signal });
  } catch (failure) {
    outcome = "failed";
    // Save only recognized classifications and the HTTP status, never the error message.
    const code =
      failure instanceof ProviderError
        ? errorCode.safeParse(failure.code)
        : null;
    error = signal.aborted ? "timeout" : (code?.data ?? "upstream_error");
    if (
      failure instanceof ProviderError &&
      upstreamStatus.safeParse(failure.status).success
    ) {
      status = failure.status;
    }
    throw failure;
  } finally {
    attempts.push({
      attemptNumber: attempts.length + 1,
      provider: provider.provider,
      model: provider.model,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - start),
      outcome,
      errorCode: error,
      upstreamStatus: status,
    });
  }
}
