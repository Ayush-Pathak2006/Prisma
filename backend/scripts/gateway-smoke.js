import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import { z } from "zod";
import { virtualKeyPattern } from "../src/modules/keys/credentials.js";

export class SmokeError extends Error {}

function targetOrigin(value) {
  const url = URL.parse(value ?? "");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url?.hostname);
  if (
    !url ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new SmokeError(
      "GATEWAY_BASE_URL must be an HTTPS origin or an HTTP loopback origin.",
    );
  }
  return url.origin;
}

function requireCheck(condition, message) {
  if (!condition) throw new SmokeError(message);
}

export async function runGatewaySmoke({
  baseUrl,
  apiKey,
  fetchImpl = globalThis.fetch,
  healthAttempts = 3,
  wait = delay,
}) {
  const origin = targetOrigin(baseUrl);
  requireCheck(
    virtualKeyPattern.test(apiKey),
    "PRISMA_VIRTUAL_KEY must be a freshly issued key with a one-request limit.",
  );

  async function call(
    path,
    expectedStatus,
    { body, authenticated = false, timeout = 30_000 } = {},
  ) {
    const headers = { Accept: "application/json" };
    if (authenticated) headers.Authorization = `Bearer ${apiKey}`;
    if (body) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetchImpl(new URL(path, origin), {
        method: body ? "POST" : "GET",
        headers,
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: globalThis.AbortSignal.timeout(timeout),
      });
    } catch {
      throw new SmokeError(
        `${path} could not be reached within the smoke-test deadline.`,
      );
    }
    if (response.status !== expectedStatus) {
      await response.body?.cancel().catch(() => {});
      throw new SmokeError(
        `${path} returned HTTP ${response.status}; expected ${expectedStatus}.`,
      );
    }
    try {
      return { body: await response.json(), headers: response.headers };
    } catch {
      throw new SmokeError(`${path} returned an unreadable JSON response.`);
    }
  }

  // Retry only the credential-free readiness probe to allow a cold start.
  for (let probe = 1; probe <= healthAttempts; probe++) {
    try {
      const health = await call("/health", 200, { timeout: 35_000 });
      requireCheck(
        health.body?.status === "ok",
        "The gateway did not report database readiness.",
      );
      break;
    } catch (error) {
      if (probe === healthAttempts) throw error;
      await wait(2_000);
    }
  }

  const chatPath = "/v1/chat/completions";
  const body = {
    model: "prisma-default",
    messages: [{ role: "user", content: "Reply with just the word OK." }],
    max_tokens: 256,
  };
  const unauthorized = await call(chatPath, 401, { body });
  requireCheck(
    unauthorized.body?.error?.code === "unauthorized",
    "Unauthenticated chat did not return Prisma's authorization error.",
  );

  const before = await call("/v1/usage", 200, { authenticated: true });
  requireCheck(
    before.body?.completedRequests === 0,
    "Use a fresh one-request key for this smoke test.",
  );
  // Allow both provider attempts and time for the gateway's database writes.
  const chat = await call(chatPath, 200, {
    authenticated: true,
    body,
    timeout: 55_000,
  });
  const requestId = chat.headers.get("X-Request-Id");
  requireCheck(
    z.uuid().safeParse(requestId).success &&
      chat.body?.id === `chatcmpl-${requestId}` &&
      chat.body?.object === "chat.completion" &&
      typeof chat.body?.choices?.[0]?.message?.content === "string" &&
      chat.body.choices[0].message.content.trim() !== "",
    "The gateway did not return a traceable text completion.",
  );

  const report = await call("/v1/usage", 200, { authenticated: true });
  requireCheck(
    report.body?.completedRequests === 1,
    "The key's usage report did not record exactly one completion.",
  );
  const { body: trace } = await call(`/v1/requests/${requestId}`, 200, {
    authenticated: true,
  });
  const attempts = trace?.attempts;
  requireCheck(
    trace?.requestId === requestId &&
      trace.status === "succeeded" &&
      Array.isArray(attempts) &&
      attempts.length >= 1 &&
      attempts.length <= 2 &&
      attempts.every(
        (attempt, index) => attempt?.attemptNumber === index + 1,
      ) &&
      attempts.at(-1).outcome === "succeeded",
    "The trace did not show a succeeded request with bounded provider attempts.",
  );
  for (const [field, traceField] of [
    ["prompt_tokens", "inputTokens"],
    ["completion_tokens", "outputTokens"],
    ["total_tokens", "totalTokens"],
  ]) {
    const count = chat.body.usage?.[field];
    if (count == null) continue;
    requireCheck(
      trace.usage?.[traceField] === String(count),
      "Reported token usage did not match the stored trace.",
    );
  }

  const exhausted = await call(chatPath, 429, { authenticated: true, body });
  requireCheck(
    exhausted.body?.error?.code === "budget_exhausted",
    "The second chat request did not fail with budget exhaustion.",
  );

  return {
    status: "ok",
    requestId,
    completedRequests: report.body.completedRequests,
    providerAttempts: attempts.length,
    budgetExhaustionVerified: true,
  };
}
