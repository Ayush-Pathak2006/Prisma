import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import process from "node:process";
import { parseEnv } from "node:util";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { runGatewaySmoke } from "../scripts/gateway-smoke.js";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";
import { createBudgetRepository } from "../src/modules/budget/repository.js";
import { createBudgetService } from "../src/modules/budget/service.js";
import {
  createGatewayService,
  providerAttemptTimeoutMs,
} from "../src/modules/gateway/service.js";
import { hashKey, issueVirtualKey } from "../src/modules/keys/credentials.js";
import { createKeyRepository } from "../src/modules/keys/repository.js";
import { createProvider } from "../src/modules/providers/index.js";
import { ProviderError } from "../src/modules/providers/provider-error.js";
import { createTraceRepository } from "../src/modules/traces/repository.js";
import { createUsageRepository } from "../src/modules/usage/repository.js";
import { createUsageService } from "../src/modules/usage/service.js";

const supabaseEnabled = process.env.PRISMA_TEST_SUPABASE === "1";
const geminiEnabled = supabaseEnabled && process.env.PRISMA_TEST_GEMINI === "1";
const model = "gemini-3.5-flash-lite";
const mockResult = {
  provider: "gemini",
  model,
  text: "OK",
  finishReason: "stop",
  usage: { inputTokens: 8, outputTokens: 1, totalTokens: 9 },
};

async function withGateway(makeProvider, test) {
  const env = parseEnv(readFileSync(".env", "utf8"));
  const provider = makeProvider(env);
  const pool = createPool(loadEnv(env), { warn() {} });
  const keyRepository = createKeyRepository(pool);
  const budgetService = createBudgetService(createBudgetRepository(pool));
  const usageRepository = createUsageRepository(pool);
  const usageService = createUsageService(usageRepository);
  const service = createGatewayService({
    budgetService,
    provider,
    usageService,
  });
  const app = createApp({
    checkDatabase: async () => {},
    usage: { keyRepository, service: usageService },
    gateway: { keyRepository, service },
    traces: { keyRepository, repository: createTraceRepository(pool) },
  });
  const fixtureIds = [];
  async function issueFixture() {
    const id = randomUUID();
    const raw = issueVirtualKey();
    await keyRepository.create({
      id,
      digest: hashKey(raw),
      label: "Gateway integration fixture",
      requestLimit: 1,
    });
    fixtureIds.push(id);
    return { id, raw };
  }

  try {
    const { id, raw } = await issueFixture();
    const chat = () =>
      request(app)
        .post("/v1/chat/completions")
        .set("Authorization", `Bearer ${raw}`)
        .send({
          model: "prisma-default",
          messages: [{ role: "user", content: "Reply with just the word OK." }],
        });
    const usage = () =>
      request(app).get("/v1/usage").set("Authorization", `Bearer ${raw}`);
    const trace = (requestId, key = raw) =>
      request(app)
        .get(`/v1/requests/${requestId}`)
        .set("Authorization", `Bearer ${key}`);
    const history = (key = raw) =>
      request(app).get("/v1/requests").set("Authorization", `Bearer ${key}`);
    async function smoke() {
      const server = app.listen(0, "127.0.0.1");
      try {
        await once(server, "listening");
        return await runGatewaySmoke({
          baseUrl: `http://127.0.0.1:${server.address().port}`,
          apiKey: raw,
        });
      } finally {
        await new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    }
    async function snapshot() {
      const key = await pool.query(
        "SELECT used_requests FROM prisma.api_keys WHERE id = $1",
        [id],
      );
      const rows = await pool.query(
        `SELECT id, status, completed_at, provider, input_tokens,
                output_tokens, total_tokens, estimated_cost_usd
         FROM prisma.requests WHERE api_key_id = $1`,
        [id],
      );
      return { used: key.rows[0].used_requests, requests: rows.rows };
    }
    await test({
      chat,
      usage,
      trace,
      history,
      smoke,
      snapshot,
      provider,
      id,
      issueFixture,
      keyRepository,
      budgetService,
      usageRepository,
    });
  } finally {
    try {
      for (const id of fixtureIds) {
        await pool.query("DELETE FROM prisma.requests WHERE api_key_id = $1", [
          id,
        ]);
        const cleanup = await pool.query(
          "DELETE FROM prisma.api_keys WHERE id = $1",
          [id],
        );
        expect(cleanup.rowCount).toBe(1);
      }
    } finally {
      await pool.end();
    }
  }
}

it.runIf(supabaseEnabled)(
  "admits, persists, reports usage, and blocks the next gateway call",
  async () => {
    await withGateway(
      () => ({
        provider: "gemini",
        model,
        generate: vi.fn().mockResolvedValue(mockResult),
      }),
      async ({ chat, usage, snapshot, provider }) => {
        const completion = await chat().expect(200);
        const requestId = completion.headers["x-request-id"];
        expect(completion.body.id).toBe(`chatcmpl-${requestId}`);

        expect(await snapshot()).toEqual({
          used: 1,
          requests: [
            {
              id: requestId,
              status: "succeeded",
              completed_at: expect.any(Date),
              provider: "gemini",
              input_tokens: "8",
              output_tokens: "1",
              total_tokens: "9",
              estimated_cost_usd: "0.000004900",
            },
          ],
        });
        const summary = await usage().expect(200);
        expect(summary.body).toMatchObject({
          completedRequests: 1,
          estimatedCostUsd: "0.000004900",
        });

        const denied = await chat().expect(429);
        expect(denied.body.error.code).toBe("budget_exhausted");
        expect(provider.generate).toHaveBeenCalledTimes(1);
        expect((await snapshot()).requests).toHaveLength(1);
      },
    );
  },
  20_000,
);

it.runIf(supabaseEnabled)(
  "records a terminal provider failure without refunding the quota",
  async () => {
    await withGateway(
      () => ({
        provider: "gemini",
        model,
        generate: vi
          .fn()
          .mockRejectedValue(
            new ProviderError("rate_limit", "fixture limit", 429),
          ),
      }),
      async ({ chat, usage, trace, snapshot, provider }) => {
        const failed = await chat().expect(503);
        expect(failed.body.error.code).toBe("upstream_rate_limit");
        expect(await snapshot()).toMatchObject({
          used: 1,
          requests: [
            {
              id: failed.headers["x-request-id"],
              status: "failed",
              completed_at: expect.any(Date),
              estimated_cost_usd: null,
            },
          ],
        });
        expect((await usage().expect(200)).body.completedRequests).toBe(0);
        const traced = await trace(failed.headers["x-request-id"]).expect(200);
        expect(traced.body).toMatchObject({
          status: "failed",
          attempts: [
            {
              attemptNumber: 1,
              outcome: "failed",
              errorCode: "rate_limit",
              upstreamStatus: 429,
            },
          ],
        });
        expect(traced.text).not.toContain("fixture limit");
        await chat().expect(429);
        expect(provider.generate).toHaveBeenCalledTimes(1);
      },
    );
  },
  20_000,
);

it.runIf(supabaseEnabled)(
  "traces both attempts of a retry and enforces key ownership",
  async () => {
    await withGateway(
      () => ({
        provider: "gemini",
        model,
        generate: vi
          .fn()
          .mockRejectedValueOnce(
            new ProviderError("unavailable", "private upstream failure", 503),
          )
          .mockResolvedValueOnce({
            ...mockResult,
            text: "private upstream answer",
          }),
      }),
      async ({
        chat,
        trace,
        history,
        snapshot,
        provider,
        id,
        issueFixture,
        keyRepository,
      }) => {
        const foreign = await issueFixture();
        const completion = await chat().expect(200);
        const requestId = completion.headers["x-request-id"];
        const owned = await trace(requestId)
          .expect(200)
          .expect("Cache-Control", "no-store");

        expect(owned.body).toMatchObject({
          requestId,
          status: "succeeded",
          requestedModel: model,
          respondingModel: model,
          usage: {
            inputTokens: "8",
            outputTokens: "1",
            estimatedCostUsd: "0.000004900",
          },
          attempts: [
            {
              attemptNumber: 1,
              provider: "gemini",
              outcome: "failed",
              errorCode: "unavailable",
              upstreamStatus: 503,
            },
            {
              attemptNumber: 2,
              provider: "gemini",
              outcome: "succeeded",
              errorCode: null,
              upstreamStatus: null,
            },
          ],
        });
        for (const attempt of owned.body.attempts) {
          expect(attempt.durationMs).toBeGreaterThanOrEqual(0);
          expect(Date.parse(attempt.startedAt)).not.toBeNaN();
          expect(Date.parse(attempt.finishedAt)).not.toBeNaN();
        }
        expect(owned.text).not.toContain("private upstream failure");
        expect(owned.text).not.toContain("private upstream answer");
        expect(owned.text).not.toContain("Reply with just the word OK.");
        expect(owned.text).not.toContain(foreign.raw);
        expect(provider.generate).toHaveBeenCalledTimes(2);
        expect((await snapshot()).used).toBe(1);

        const denied = await trace(requestId, foreign.raw).expect(404);
        const missing = await trace(randomUUID(), foreign.raw).expect(404);
        expect(denied.body).toEqual(missing.body);
        const ownHistory = await history().expect(200);
        expect(ownHistory.body.requests).toEqual([
          { requestId, status: "succeeded", createdAt: expect.any(String) },
        ]);
        await history(foreign.raw).expect(200, { requests: [] });
        expect(await keyRepository.revoke(id)).toBe(true);
        await trace(requestId).expect(401);
        await history().expect(401);
      },
    );
  },
  20_000,
);

it.runIf(supabaseEnabled)(
  "rolls back request finalization when a trace insert violates the attempt constraint",
  async () => {
    await withGateway(
      () => ({ provider: "gemini", model, generate: vi.fn() }),
      async ({ trace, snapshot, id, budgetService, usageRepository }) => {
        const admission = await budgetService.admit({
          apiKeyId: id,
          requestedModel: model,
        });
        expect(admission.outcome).toBe("admitted");
        const requestId = admission.request.id;
        const startedAt = new Date().toISOString();
        const attempt = {
          attemptNumber: 1,
          provider: "gemini",
          model,
          startedAt,
          finishedAt: startedAt,
          durationMs: 0,
          outcome: "succeeded",
          errorCode: null,
          upstreamStatus: null,
        };

        // Bypass service validation to exercise the database's atomic rollback.
        await expect(
          usageRepository.markSucceeded({
            apiKeyId: id,
            requestId,
            attempts: [attempt, attempt],
            provider: "gemini",
            model,
            usage: {
              ...mockResult.usage,
              cachedInputTokens: null,
              reasoningTokens: null,
            },
            estimatedCostUsd: "0.000004900",
          }),
        ).rejects.toMatchObject({ code: "23505" });

        const stored = await trace(requestId).expect(200);
        expect(stored.body).toMatchObject({
          status: "admitted",
          completedAt: null,
          attempts: [],
          usage: { estimatedCostUsd: null },
        });
        expect((await snapshot()).used).toBe(1);
      },
    );
  },
  20_000,
);

it.runIf(geminiEnabled)(
  "runs one live Gemini completion through the HTTP gateway",
  async () => {
    await withGateway(
      (env) => {
        const real = createProvider(env, {
          timeoutMs: providerAttemptTimeoutMs,
        });
        return { ...real, generate: vi.fn(real.generate) };
      },
      async ({ chat, snapshot, provider }) => {
        const completion = await chat().expect(200);
        const { used, requests } = await snapshot();
        const [saved] = requests;
        expect(
          completion.body.choices[0].message.content.length,
        ).toBeGreaterThan(0);
        expect(completion.body.usage).toMatchObject({
          prompt_tokens: expect.any(Number),
          completion_tokens: expect.any(Number),
          total_tokens: expect.any(Number),
        });
        expect(used).toBe(1);
        expect(requests).toHaveLength(1);
        expect(saved).toMatchObject({
          id: completion.headers["x-request-id"],
          status: "succeeded",
          provider: "gemini",
          input_tokens: String(completion.body.usage.prompt_tokens),
          output_tokens: String(completion.body.usage.completion_tokens),
          total_tokens: String(completion.body.usage.total_tokens),
        });
        expect(provider.generate.mock.calls.length).toBeGreaterThanOrEqual(1);
        expect(provider.generate.mock.calls.length).toBeLessThanOrEqual(2);
        process.stdout.write(
          `Live gateway smoke: Gemini succeeded, quota used ${used}, ${saved.input_tokens} input and ${saved.output_tokens} output tokens saved.\n`,
        );
      },
    );
  },
  55_000,
);

it.runIf(supabaseEnabled)(
  "runs the deployment smoke check over HTTP with real storage and a stub provider",
  async () => {
    await withGateway(
      () => ({
        provider: "gemini",
        model,
        generate: vi.fn().mockResolvedValue(mockResult),
      }),
      async ({ smoke, snapshot, provider }) => {
        const summary = await smoke();
        expect(summary).toMatchObject({
          status: "ok",
          completedRequests: 1,
          providerAttempts: 1,
          budgetExhaustionVerified: true,
        });
        expect(provider.generate).toHaveBeenCalledTimes(1);
        expect(await snapshot()).toMatchObject({
          used: 1,
          requests: [{ id: summary.requestId, status: "succeeded" }],
        });
      },
    );
  },
  20_000,
);
