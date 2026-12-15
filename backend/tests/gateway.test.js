import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  createGatewayService,
  providerAttemptTimeoutMs,
} from "../src/modules/gateway/service.js";
import { createChatClient } from "../src/modules/providers/openai-compatible.js";
import { ProviderError } from "../src/modules/providers/provider-error.js";

const path = "/v1/chat/completions";
const apiKeyId = "1b874753-ed22-455b-84cb-72ca15585b63";
const requestId = "6282d18e-b661-4d8f-bdb4-eebb5ca098d4";
const key = `prisma_vk_${"A".repeat(43)}`;
const chat = {
  model: "prisma-default",
  messages: [{ role: "user", content: "Say OK." }],
};
const result = {
  provider: "gemini",
  model: "gemini-3.5-flash-lite",
  text: "test reply",
  finishReason: "stop",
  usage: { inputTokens: 8, outputTokens: 1, totalTokens: 9 },
};
const admission = {
  outcome: "admitted",
  request: { id: requestId, createdAt: new Date("2026-12-15T00:00:00Z") },
};

function expectedAttempt(
  attemptNumber,
  outcome,
  errorCode = null,
  upstreamStatus = null,
) {
  return {
    attemptNumber,
    provider: result.provider,
    model: result.model,
    startedAt: expect.any(String),
    finishedAt: expect.any(String),
    durationMs: expect.any(Number),
    outcome,
    errorCode,
    upstreamStatus,
  };
}

function fixture({ configured = true, ...options } = {}) {
  const keyRepository = {
    findActiveByHash: vi
      .fn()
      .mockResolvedValue({ id: apiKeyId, requestLimit: 5 }),
  };
  const budgetService = { admit: vi.fn().mockResolvedValue(admission) };
  const provider = {
    provider: result.provider,
    model: result.model,
    generate: vi.fn().mockResolvedValue(result),
  };
  const usageService = {
    recordSuccess: vi.fn().mockResolvedValue({ requestId }),
    recordFailure: vi.fn().mockResolvedValue(undefined),
  };
  const waitForRetry = vi.fn().mockResolvedValue(undefined);
  const service = createGatewayService({
    budgetService,
    provider: configured ? provider : null,
    usageService,
    waitForRetry,
    ...options,
  });
  const app = createApp({
    checkDatabase: async () => {},
    gateway: { keyRepository, service },
  });
  const post = () =>
    request(app).post(path).set("Authorization", `Bearer ${key}`);
  return {
    app,
    post,
    budgetService,
    provider,
    usageService,
    keyRepository,
    waitForRetry,
  };
}

describe("POST /v1/chat/completions", () => {
  it("returns the completion only after the usage write finishes", async () => {
    const { post, budgetService, provider, usageService } = fixture();
    const events = [];
    let releaseSave;
    const pendingSave = new Promise((resolve) => {
      releaseSave = resolve;
    });

    budgetService.admit.mockImplementation(async () => {
      events.push("admitted");
      return admission;
    });
    provider.generate.mockImplementation(async () => {
      events.push("provider");
      return result;
    });
    usageService.recordSuccess.mockImplementation(async () => {
      events.push("save started");
      await pendingSave;
      events.push("save finished");
    });
    const responseReceived = post()
      .send(chat)
      .then((response) => {
        events.push("http response");
        return response;
      });

    try {
      await vi.waitFor(() =>
        expect(usageService.recordSuccess).toHaveBeenCalledTimes(1),
      );
      expect(events).toEqual(["admitted", "provider", "save started"]);
    } finally {
      releaseSave();
    }

    const response = await responseReceived;
    expect(events).toEqual([
      "admitted",
      "provider",
      "save started",
      "save finished",
      "http response",
    ]);
    expect(response.status).toBe(200);
    expect(response.headers["x-request-id"]).toBe(requestId);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      id: `chatcmpl-${requestId}`,
      object: "chat.completion",
      created: Math.floor(admission.request.createdAt.getTime() / 1_000),
      model: result.model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: result.text },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 },
    });
    expect(budgetService.admit).toHaveBeenCalledExactlyOnceWith({
      apiKeyId,
      requestedModel: result.model,
    });
    expect(usageService.recordSuccess).toHaveBeenCalledExactlyOnceWith({
      apiKeyId,
      requestId,
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      attempts: [expectedAttempt(1, "succeeded")],
    });
  });

  it("omits unavailable usage counts without replacing them with zeroes", async () => {
    const { post, provider } = fixture();
    provider.generate.mockResolvedValueOnce({
      ...result,
      usage: { inputTokens: null, outputTokens: 0, totalTokens: null },
    });
    expect((await post().send(chat).expect(200)).body.usage).toEqual({
      completion_tokens: 0,
    });
  });

  it("rejects missing and inactive virtual keys before admission", async () => {
    const { app, post, keyRepository, budgetService, provider } = fixture();
    await request(app)
      .post(path)
      .send(chat)
      .expect(401)
      .expect("WWW-Authenticate", "Bearer");
    expect(keyRepository.findActiveByHash).not.toHaveBeenCalled();
    keyRepository.findActiveByHash.mockResolvedValueOnce(null);
    await post().send(chat).expect(401);
    expect(budgetService.admit).not.toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it.each([
    { ...chat, model: "some-other-model" },
    { ...chat, stream: true },
    { ...chat, messages: [{ role: "tool", content: "unknown role" }] },
    { ...chat, max_tokens: 1_025 },
  ])("rejects unsupported inputs before admission", async (body) => {
    const { post, budgetService, provider } = fixture();
    const response = await post().send(body).expect(400);
    expect(response.body.error.code).toBe("invalid_request");
    expect(budgetService.admit).not.toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it("rejects oversized and malformed bodies without contacting a provider", async () => {
    const { post, budgetService, provider } = fixture();
    await post()
      .set("Content-Type", "application/json")
      .send("{bad JSON")
      .expect(400);
    await post()
      .send({
        ...chat,
        messages: [{ role: "user", content: "a".repeat(65_536) }],
      })
      .expect(413);
    expect(budgetService.admit).not.toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it.each([
    ["exhausted", 429, "budget_exhausted"],
    ["inactive", 401, "unauthorized"],
  ])(
    "does not proceed to the provider after %s admission",
    async (outcome, status, code) => {
      const { post, budgetService, provider, usageService } = fixture();
      budgetService.admit.mockResolvedValueOnce({ outcome });

      const response = await post().send(chat).expect(status);

      expect(response.body.error.code).toBe(code);
      expect(provider.generate).not.toHaveBeenCalled();
      expect(usageService.recordSuccess).not.toHaveBeenCalled();
      expect(usageService.recordFailure).not.toHaveBeenCalled();
    },
  );

  it("fails closed on an admission database error", async () => {
    const { post, budgetService, provider } = fixture();
    budgetService.admit.mockRejectedValueOnce(
      new Error("private database error"),
    );
    const response = await post().send(chat).expect(503);
    expect(response.body.error.code).toBe("admission_unavailable");
    expect(response.text).not.toContain("private database error");
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it("explains the Prisma virtual key limit when it blocks an over-budget request", async () => {
    const { post, budgetService, provider } = fixture();
    budgetService.admit.mockResolvedValueOnce({ outcome: "exhausted" });

    await post()
      .send(chat)
      .expect(429, {
        error: {
          code: "budget_exhausted",
          type: "rate_limit_error",
          message:
            "Prisma blocked this request because this virtual key has reached its limit of 5 requests. No call was sent to the model provider.",
          requestBudget: { limit: 5, used: 5, remaining: 0 },
        },
      });
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it("keeps an unconfigured provider from consuming a quota slot", async () => {
    const { post, budgetService } = fixture({ configured: false });
    const response = await post().send(chat).expect(503);
    expect(response.body.error.code).toBe("provider_unconfigured");
    expect(budgetService.admit).not.toHaveBeenCalled();
  });

  it("retries once after a transient error using the original admission and deadline", async () => {
    const { post, budgetService, provider, waitForRetry, usageService } =
      fixture();
    provider.generate.mockRejectedValueOnce(
      new ProviderError("unavailable", "busy", 503),
    );
    await post().send(chat).expect(200).expect("X-Request-Id", requestId);

    expect(budgetService.admit).toHaveBeenCalledTimes(1);
    expect(provider.generate).toHaveBeenCalledTimes(2);
    expect(provider.generate.mock.calls[1][1].signal).toBe(
      provider.generate.mock.calls[0][1].signal,
    );
    expect(waitForRetry).toHaveBeenCalledTimes(1);
    expect(usageService.recordSuccess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attempts: [
          expectedAttempt(1, "failed", "unavailable", 503),
          expectedAttempt(2, "succeeded"),
        ],
      }),
    );
    expect(usageService.recordFailure).not.toHaveBeenCalled();
  });

  it("stops after the second transient failure", async () => {
    const { post, budgetService, provider, usageService } = fixture();
    provider.generate.mockRejectedValue(
      new ProviderError("network", "private provider error"),
    );
    const response = await post()
      .send(chat)
      .expect(502)
      .expect("X-Request-Id", requestId);
    expect(response.text).not.toContain("private provider error");
    expect(provider.generate).toHaveBeenCalledTimes(2);
    expect(budgetService.admit).toHaveBeenCalledTimes(1);
    expect(usageService.recordSuccess).not.toHaveBeenCalled();
    expect(usageService.recordFailure).toHaveBeenCalledExactlyOnceWith({
      apiKeyId,
      requestId,
      attempts: [
        expectedAttempt(1, "failed", "network"),
        expectedAttempt(2, "failed", "network"),
      ],
    });
  });

  it.each([
    ["rate_limit", 429, 503, "upstream_rate_limit"],
    ["authentication", 401, 502, "upstream_error"],
    ["content_blocked", null, 422, "content_blocked"],
  ])(
    "does not retry a provider %s",
    async (failure, upstreamStatus, status, code) => {
      const { post, provider, waitForRetry, usageService } = fixture();
      provider.generate.mockRejectedValueOnce(
        new ProviderError(failure, "private details", upstreamStatus),
      );
      const response = await post().send(chat).expect(status);
      expect(response.body.error.code).toBe(code);
      expect(waitForRetry).not.toHaveBeenCalled();
      expect(provider.generate).toHaveBeenCalledTimes(1);
      expect(usageService.recordFailure).toHaveBeenCalledExactlyOnceWith({
        apiKeyId,
        requestId,
        attempts: [expectedAttempt(1, "failed", failure, upstreamStatus)],
      });
    },
  );

  it("does not start a retry after the shared deadline expires during backoff", async () => {
    const { post, provider, usageService } = fixture({
      providerWindowMs: 20,
      waitForRetry: () => delay(50),
    });
    provider.generate.mockRejectedValueOnce(
      new ProviderError("network", "connection failed"),
    );
    const response = await post().send(chat).expect(504);
    expect(response.body.error.code).toBe("upstream_timeout");
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(usageService.recordFailure).toHaveBeenCalledExactlyOnceWith({
      apiKeyId,
      requestId,
      attempts: [expectedAttempt(1, "failed", "network")],
    });
  });

  it("withholds the reply on a usage write failure without attempting the provider again", async () => {
    const { post, budgetService, provider, usageService } = fixture();
    usageService.recordSuccess.mockRejectedValueOnce(
      new Error("private write error"),
    );
    const response = await post()
      .send(chat)
      .expect(503)
      .expect("X-Request-Id", requestId);
    expect(response.body.error.code).toBe("usage_unavailable");
    expect(response.text).not.toContain(result.text);
    expect(response.text).not.toContain("private write error");
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(budgetService.admit).toHaveBeenCalledTimes(1);
    expect(usageService.recordFailure).not.toHaveBeenCalled();
  });
});

it("returns a slow Gemini completion without retrying after the old deadline", async () => {
  vi.useFakeTimers();
  const timeout = vi
    .spyOn(globalThis.AbortSignal, "timeout")
    .mockImplementation((ms) => {
      const controller = new globalThis.AbortController();
      globalThis.setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
  try {
    const fetchImpl = vi.fn(
      (_url, { signal }) =>
        new Promise((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            resolve(
              globalThis.Response.json({
                choices: [{ message: { content: result.text } }],
              }),
            );
          }, 11_000);
          signal.addEventListener(
            "abort",
            () => {
              globalThis.clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true },
          );
        }),
    );
    const provider = createChatClient(
      {
        provider: "gemini",
        endpoint: "https://llm.example.test/chat/completions",
        model: result.model,
        apiKey: "fixture-only",
      },
      { fetchImpl, timeoutMs: providerAttemptTimeoutMs },
    );
    const budgetService = { admit: vi.fn().mockResolvedValue(admission) };
    const usageService = {
      recordSuccess: vi.fn().mockResolvedValue({ requestId }),
    };
    const gateway = createGatewayService({
      provider,
      budgetService,
      usageService,
    });
    const complete = expect(
      gateway.complete({ apiKeyId, messages: chat.messages }),
    ).resolves.toMatchObject({ result: { text: result.text } });
    await vi.advanceTimersByTimeAsync(11_000);
    await complete;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budgetService.admit).toHaveBeenCalledTimes(1);
    expect(usageService.recordSuccess).toHaveBeenCalledTimes(1);
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }
});

it("cancels fetch when the shared gateway signal aborts before the attempt timeout", async () => {
  const deadline = new globalThis.AbortController();
  const fetchImpl = vi.fn(
    (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const provider = createChatClient(
    {
      provider: "fixture",
      endpoint: "https://llm.example.test/chat/completions",
      model: "test-model",
      apiKey: "fixture-only",
    },
    { fetchImpl, timeoutMs: 8_000 },
  );

  const pending = provider.generate(
    { messages: chat.messages },
    { signal: deadline.signal },
  );
  deadline.abort();
  await expect(pending).rejects.toMatchObject({ code: "timeout" });
  expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);
});
