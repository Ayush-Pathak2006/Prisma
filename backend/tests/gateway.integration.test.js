import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import { parseEnv } from "node:util";
import request from "supertest";
import { expect, it, vi } from "vitest";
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
  const usageService = createUsageService(createUsageRepository(pool));
  const service = createGatewayService({
    budgetService,
    provider,
    usageService,
  });
  const app = createApp({
    checkDatabase: async () => {},
    usage: { keyRepository, service: usageService },
    gateway: { keyRepository, service },
  });
  const id = randomUUID();
  const raw = issueVirtualKey();
  let created = false;
  try {
    await keyRepository.create({
      id,
      digest: hashKey(raw),
      label: "Module 6 gateway integration fixture",
      requestLimit: 1,
    });
    created = true;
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
    await test({ chat, usage, snapshot, provider });
  } finally {
    try {
      if (created) {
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
      () => ({ model, generate: vi.fn().mockResolvedValue(mockResult) }),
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
        model,
        generate: vi
          .fn()
          .mockRejectedValue(
            new ProviderError("rate_limit", "fixture limit", 429),
          ),
      }),
      async ({ chat, usage, snapshot, provider }) => {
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
        await chat().expect(429);
        expect(provider.generate).toHaveBeenCalledTimes(1);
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
        return { model: real.model, generate: vi.fn(real.generate) };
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
        expect(provider.generate).toHaveBeenCalledTimes(1);
        process.stdout.write(
          `Live gateway smoke: Gemini succeeded, quota used ${used}, ${saved.input_tokens} input and ${saved.output_tokens} output tokens saved.\n`,
        );
      },
    );
  },
  30_000,
);
