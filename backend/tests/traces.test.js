import { createHash } from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { ProviderError } from "../src/modules/providers/provider-error.js";
import { attemptList, traceAttempt } from "../src/modules/traces/attempts.js";

const ownerId = "1b874753-ed22-455b-84cb-72ca15585b63";
const requestId = "6282d18e-b661-4d8f-bdb4-eebb5ca098d4";
const key = `prisma_vk_${"A".repeat(43)}`;
const path = `/v1/requests/${requestId}`;
const timestamp = "2026-12-15T00:00:00.000Z";
const savedAttempt = {
  attemptNumber: 1,
  provider: "gemini",
  model: "gemini-3.5-flash-lite",
  startedAt: timestamp,
  finishedAt: timestamp,
  durationMs: 0,
  outcome: "succeeded",
  errorCode: null,
  upstreamStatus: null,
};

describe("attempt metadata", () => {
  it("keeps only supported fields and rejects duplicate or misordered attempts", () => {
    expect(
      attemptList.parse([{ ...savedAttempt, privateText: "hidden fixture" }]),
    ).toEqual([savedAttempt]);
    expect(attemptList.safeParse([savedAttempt, savedAttempt]).success).toBe(
      false,
    );
    expect(
      attemptList.safeParse([{ ...savedAttempt, attemptNumber: 2 }]).success,
    ).toBe(false);
  });

  it("omits error text and rejects an unrecognized provider error code", async () => {
    const attempts = [];
    const error = new ProviderError(
      "private fixture marker",
      "private response body",
      503,
    );
    const provider = {
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      generate: vi.fn().mockRejectedValue(error),
    };

    await expect(
      traceAttempt({
        provider,
        input: { messages: [{ role: "user", content: "prompt fixture" }] },
        signal: new globalThis.AbortController().signal,
        attempts,
      }),
    ).rejects.toBe(error);
    expect(attempts).toEqual([
      {
        ...savedAttempt,
        startedAt: expect.any(String),
        finishedAt: expect.any(String),
        durationMs: expect.any(Number),
        outcome: "failed",
        errorCode: "upstream_error",
        upstreamStatus: 503,
      },
    ]);
  });

  it("does not record an attempt if the deadline has already expired", async () => {
    const controller = new globalThis.AbortController();
    controller.abort();
    const provider = { generate: vi.fn() };
    const attempts = [];

    await expect(
      traceAttempt({
        provider,
        input: {},
        signal: controller.signal,
        attempts,
      }),
    ).rejects.toBe(controller.signal.reason);
    expect(provider.generate).not.toHaveBeenCalled();
    expect(attempts).toEqual([]);
  });
});

describe("GET /v1/requests/:id", () => {
  function fixture() {
    const keyRepository = {
      findActiveByHash: vi.fn(async (digest) =>
        digest.equals(createHash("sha256").update(key).digest())
          ? { id: ownerId }
          : null,
      ),
    };
    const trace = { requestId, status: "succeeded", attempts: [savedAttempt] };
    const repository = {
      findOwned: vi.fn().mockResolvedValue(trace),
      listRecentOwned: vi
        .fn()
        .mockResolvedValue([
          { requestId, status: "succeeded", createdAt: timestamp },
        ]),
    };
    const app = createApp({
      checkDatabase: async () => {},
      traces: { keyRepository, repository },
    });
    const get = (url = path) =>
      request(app).get(url).set("Authorization", `Bearer ${key}`);
    return { app, get, repository, trace };
  }

  it("queries by the request ID and effective owner and returns an uncached trace", async () => {
    const { get, repository, trace } = fixture();
    await get().expect(200).expect("Cache-Control", "no-store").expect(trace);
    expect(repository.findOwned).toHaveBeenCalledExactlyOnceWith({
      requestId,
      apiKeyId: ownerId,
    });
  });

  it("returns a generic 404 when the ownership lookup has no row", async () => {
    const { get, repository } = fixture();
    repository.findOwned.mockResolvedValueOnce(null);
    await get().expect(404).expect({ error: "request_not_found" });
  });

  it("rejects missing and inactive credentials before reading a trace", async () => {
    const { app, repository } = fixture();
    await request(app).get(path).expect(401);
    await request(app)
      .get(path)
      .set("Authorization", `Bearer prisma_vk_${"B".repeat(43)}`)
      .expect(401);
    expect(repository.findOwned).not.toHaveBeenCalled();
  });

  it.each([
    "/v1/requests/not-a-uuid",
    "/v1/requests/%E0%A4%A",
    `${path}?apiKeyId=${ownerId}`,
  ])("does not look up a malformed trace request", async (url) => {
    const { get, repository } = fixture();
    await get(url).expect(400).expect({ error: "invalid_trace_request" });
    expect(repository.findOwned).not.toHaveBeenCalled();
  });

  it("returns a safe error when trace storage is unavailable", async () => {
    const { get, repository } = fixture();
    repository.findOwned.mockRejectedValueOnce(
      new Error("private storage detail"),
    );
    await get().expect(503).expect({ error: "trace_unavailable" });
  });

  it("lists only the authenticated key's recent requests and prevents caching", async () => {
    const { get, repository } = fixture();
    await get("/v1/requests")
      .expect("Cache-Control", "no-store")
      .expect(200, {
        requests: [{ requestId, status: "succeeded", createdAt: timestamp }],
      });
    expect(repository.listRecentOwned).toHaveBeenCalledExactlyOnceWith(ownerId);
  });

  it("rejects anonymous history reads and caller-supplied key IDs", async () => {
    const { app, get, repository } = fixture();
    await request(app).get("/v1/requests").expect(401);
    await get("/v1/requests?apiKeyId=" + ownerId).expect(400);
    expect(repository.listRecentOwned).not.toHaveBeenCalled();
  });
});
