import { describe, expect, it, vi } from "vitest";
import { runGatewaySmoke } from "../scripts/gateway-smoke.js";

const key = `prisma_vk_${"A".repeat(43)}`;
const id = "6282d18e-b661-4d8f-bdb4-eebb5ca098d4";
const baseUrl = "https://gateway.example.test";
const chatPath = "/v1/chat/completions";
const response = (status, body, headers) =>
  globalThis.Response.json(body, { status, headers });

describe("gateway deployment smoke check", () => {
  it("handles cold readiness and checks auth, usage, trace, and quota with a single completion", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(503, { status: "unavailable" }))
      .mockResolvedValueOnce(response(200, { status: "ok" }))
      .mockResolvedValueOnce(response(401, { error: { code: "unauthorized" } }))
      .mockResolvedValueOnce(response(200, { completedRequests: 0 }))
      .mockResolvedValueOnce(
        response(
          200,
          {
            id: `chatcmpl-${id}`,
            object: "chat.completion",
            choices: [{ message: { content: "OK" } }],
            usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 },
          },
          { "X-Request-Id": id },
        ),
      )
      .mockResolvedValueOnce(response(200, { completedRequests: 1 }))
      .mockResolvedValueOnce(
        response(200, {
          requestId: id,
          status: "succeeded",
          usage: { inputTokens: "8", outputTokens: "1", totalTokens: "9" },
          attempts: [{ attemptNumber: 1, outcome: "succeeded" }],
        }),
      )
      .mockResolvedValueOnce(
        response(429, { error: { code: "budget_exhausted" } }),
      );
    const wait = vi.fn();

    await expect(
      runGatewaySmoke({ baseUrl, apiKey: key, fetchImpl, wait }),
    ).resolves.toEqual({
      status: "ok",
      requestId: id,
      completedRequests: 1,
      providerAttempts: 1,
      budgetExhaustionVerified: true,
    });
    expect(fetchImpl.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/health",
      "/health",
      chatPath,
      "/v1/usage",
      chatPath,
      "/v1/usage",
      `/v1/requests/${id}`,
      chatPath,
    ]);
    expect(
      fetchImpl.mock.calls
        .slice(0, 3)
        .every(([, options]) => !options.headers.Authorization),
    ).toBe(true);
    expect(
      fetchImpl.mock.calls
        .slice(3)
        .every(
          ([, options]) => options.headers.Authorization === `Bearer ${key}`,
        ),
    ).toBe(true);
    expect(
      fetchImpl.mock.calls.every(([, options]) => options.redirect === "error"),
    ).toBe(true);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it.each([
    "http://gateway.example.test",
    "https://gateway.example.test/path",
    "https://user@gateway.example.test",
  ])(
    "rejects an unsafe destination without sending requests",
    async (baseUrl) => {
      const fetchImpl = vi.fn();
      await expect(
        runGatewaySmoke({ baseUrl, apiKey: key, fetchImpl }),
      ).rejects.toThrow("GATEWAY_BASE_URL");
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it("stops before an authenticated chat if the supplied key is already used", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(200, { status: "ok" }))
      .mockResolvedValueOnce(response(401, { error: { code: "unauthorized" } }))
      .mockResolvedValueOnce(response(200, { completedRequests: 1 }));

    await expect(
      runGatewaySmoke({ baseUrl, apiKey: key, fetchImpl }),
    ).rejects.toThrow("fresh one-request key");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
