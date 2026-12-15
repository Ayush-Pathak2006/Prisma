import { createHash } from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { estimateCostUsd } from "../src/modules/usage/pricing.js";
import { createUsageService } from "../src/modules/usage/service.js";

const apiKeyId = "1b874753-ed22-455b-84cb-72ca15585b63";
const otherKeyId = "86224ec5-eebd-49cb-b20c-48939e3630b2";
const requestId = "6282d18e-b661-4d8f-bdb4-eebb5ca098d4";
const provider = "gemini";
const model = "gemini-3.5-flash-lite";
const reported = { inputTokens: 8, outputTokens: 1, totalTokens: 9 };
const completion = { apiKeyId, requestId, provider, model, usage: reported };
const virtualKey = `prisma_vk_${"A".repeat(43)}`;
const otherKey = `prisma_vk_${"B".repeat(43)}`;

describe("estimateCostUsd", () => {
  it("calculates the sample Gemini usage exactly at the standard rates", () => {
    expect(estimateCostUsd(completion)).toBe("0.000004900");
  });

  it.each([40, 60])(
    "prices cached input and thinking once with %s reported output tokens",
    (outputTokens) => {
      const usage = {
        inputTokens: 100,
        outputTokens,
        totalTokens: 160,
        cachedInputTokens: 20,
        reasoningTokens: 20,
      };

      expect(estimateCostUsd({ provider, model, usage })).toBe("0.000174600");
    },
  );

  it("distinguishes a confirmed zero estimate from an unknown one", () => {
    expect(
      estimateCostUsd({
        provider,
        model,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      }),
    ).toBe("0.000000000");
  });

  it.each([
    ["missing input", { usage: { ...reported, inputTokens: null } }],
    ["missing total", { usage: { ...reported, totalTokens: null } }],
    ["unrecognized model", { model: "unknown-model" }],
    ["unrecognized provider", { provider: "unpriced" }],
    ["input above the total", { usage: { ...reported, totalTokens: 7 } }],
    ["output above the remainder", { usage: { ...reported, outputTokens: 2 } }],
    [
      "cached input above total input",
      { usage: { ...reported, cachedInputTokens: 9 } },
    ],
    [
      "reasoning and output that do not reconcile",
      {
        usage: {
          inputTokens: 100,
          totalTokens: 160,
          outputTokens: 30,
          reasoningTokens: 20,
        },
      },
    ],
  ])("keeps the estimate unknown for %s", (_case, override) => {
    expect(estimateCostUsd({ ...completion, ...override })).toBeNull();
  });
});

describe("recordSuccess", () => {
  it("passes only usage metadata and the estimate to the repository", async () => {
    const saved = { requestId, estimatedCostUsd: "0.000004900" };
    const repository = { markSucceeded: vi.fn().mockResolvedValue(saved) };
    const service = createUsageService(repository);

    await expect(
      service.recordSuccess({
        ...completion,
        prompt: "private prompt",
        text: "private reply",
      }),
    ).resolves.toEqual(saved);
    expect(repository.markSucceeded).toHaveBeenCalledExactlyOnceWith({
      ...completion,
      usage: { ...reported, cachedInputTokens: null, reasoningTokens: null },
      estimatedCostUsd: "0.000004900",
    });
  });

  it("records a completion with missing usage and an unknown cost", async () => {
    const repository = {
      markSucceeded: vi.fn().mockResolvedValue({ requestId }),
    };

    await createUsageService(repository).recordSuccess({
      ...completion,
      usage: undefined,
    });

    expect(repository.markSucceeded).toHaveBeenCalledExactlyOnceWith({
      ...completion,
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        cachedInputTokens: null,
        reasoningTokens: null,
      },
      estimatedCostUsd: null,
    });
  });

  it("rejects invalid input before attempting a write", async () => {
    const repository = { markSucceeded: vi.fn() };
    const service = createUsageService(repository);

    await expect(
      service.recordSuccess({ ...completion, apiKeyId: "invalid" }),
    ).rejects.toThrow(TypeError);
    await expect(
      service.recordSuccess({
        ...completion,
        usage: { ...reported, inputTokens: -1 },
      }),
    ).rejects.toThrow(TypeError);
    expect(repository.markSucceeded).not.toHaveBeenCalled();
  });

  it("fails if the owned admitted row could not be finalized", async () => {
    const repository = { markSucceeded: vi.fn().mockResolvedValue(null) };

    await expect(
      createUsageService(repository).recordSuccess(completion),
    ).rejects.toThrow("Usage could not be saved for the admitted request.");
    expect(repository.markSucceeded).toHaveBeenCalledTimes(1);
  });
});

describe("GET /v1/usage", () => {
  function fixture() {
    const digests = new Map([
      [createHash("sha256").update(virtualKey).digest("hex"), apiKeyId],
      [createHash("sha256").update(otherKey).digest("hex"), otherKeyId],
    ]);
    const keyRepository = {
      findActiveByHash: vi.fn(async (digest) => {
        const id = digests.get(digest.toString("hex"));
        return id ? { id, requestLimit: 5 } : null;
      }),
    };
    const summary = {
      completedRequests: 1,
      pricedRequests: 1,
      unpricedRequests: 0,
      estimatedCostUsd: "0.000004900",
      currency: "USD",
      tokens: { input: "8", output: "1", total: "9" },
    };
    const service = {
      getSummary: vi.fn(async (id) => ({
        ...summary,
        estimatedCostUsd:
          id === apiKeyId ? summary.estimatedCostUsd : "0.000180000",
      })),
    };
    const app = createApp({
      checkDatabase: async () => {},
      usage: { keyRepository, service },
    });
    return { app, service, summary };
  }

  it("uses the authenticated identity and marks the report non-cacheable", async () => {
    const { app, service, summary } = fixture();

    await request(app)
      .get("/v1/usage")
      .set("Authorization", `Bearer ${virtualKey}`)
      .expect(200)
      .expect("Cache-Control", "no-store")
      .expect(summary);
    await request(app)
      .get("/v1/usage")
      .set("Authorization", `Bearer ${otherKey}`)
      .expect(200)
      .expect({ ...summary, estimatedCostUsd: "0.000180000" });
    expect(service.getSummary.mock.calls).toEqual([[apiKeyId], [otherKeyId]]);
  });

  it("rejects an attempt to select another key with a query parameter", async () => {
    const { app, service } = fixture();

    await request(app)
      .get("/v1/usage")
      .query({ apiKeyId: otherKeyId })
      .set("Authorization", `Bearer ${virtualKey}`)
      .expect(400)
      .expect({ error: "invalid_query" });
    expect(service.getSummary).not.toHaveBeenCalled();
  });

  it("does not read spend for missing or unknown credentials", async () => {
    const { app, service } = fixture();
    await request(app).get("/v1/usage").expect(401);
    await request(app)
      .get("/v1/usage")
      .set("Authorization", `Bearer prisma_vk_${"C".repeat(43)}`)
      .expect(401);
    expect(service.getSummary).not.toHaveBeenCalled();
  });

  it("keeps storage errors out of the response", async () => {
    const { app, service } = fixture();
    service.getSummary.mockRejectedValueOnce(new Error(virtualKey));
    await request(app)
      .get("/v1/usage")
      .set("Authorization", `Bearer ${virtualKey}`)
      .expect(503)
      .expect({ error: "usage_unavailable" });
  });
});
