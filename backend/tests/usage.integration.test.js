import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import { parseEnv } from "node:util";
import request from "supertest";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";
import { createBudgetRepository } from "../src/modules/budget/repository.js";
import { createBudgetService } from "../src/modules/budget/service.js";
import { hashKey, issueVirtualKey } from "../src/modules/keys/credentials.js";
import { createKeyRepository } from "../src/modules/keys/repository.js";
import { createUsageRepository } from "../src/modules/usage/repository.js";
import { createUsageService } from "../src/modules/usage/service.js";

it.runIf(process.env.PRISMA_TEST_SUPABASE === "1")(
  "persists priced and unknown usage once and isolates two keys' summaries",
  async () => {
    const env = parseEnv(readFileSync(".env", "utf8"));
    const pool = createPool(loadEnv(env), { warn() {} });
    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const keyRepository = createKeyRepository(client);
      const budget = createBudgetService(createBudgetRepository(client));
      const usage = createUsageService(createUsageRepository(client));
      const app = createApp({
        checkDatabase: async () => {},
        usage: { keyRepository, service: usage },
      });
      const model = "gemini-3.5-flash-lite";

      async function createTestKey() {
        const id = randomUUID();
        const secret = issueVirtualKey();
        await keyRepository.create({
          id,
          digest: hashKey(secret),
          label: "Module 5 fixture",
          requestLimit: 6,
        });
        return { id, secret };
      }

      async function admit(key) {
        const result = await budget.admit({
          apiKeyId: key.id,
          requestedModel: model,
        });
        expect(result.outcome).toBe("admitted");
        return result.request.id;
      }

      const keyA = await createTestKey();
      const keyB = await createTestKey();
      const summary = (key) =>
        request(app)
          .get("/v1/usage")
          .set("Authorization", `Bearer ${key.secret}`);
      await admit(keyA); // Pending admission contributes no completion or cost.
      await summary(keyA)
        .expect(200)
        .expect({
          completedRequests: 0,
          requestBudget: { limit: 6, used: 1, remaining: 5 },
          pricedRequests: 0,
          unpricedRequests: 0,
          estimatedCostUsd: "0.000000000",
          currency: "USD",
          tokens: { input: "0", output: "0", total: "0" },
        });

      const unknownId = await admit(keyA);
      await usage.recordSuccess({
        apiKeyId: keyA.id,
        requestId: unknownId,
        provider: "gemini",
        model,
        usage: { inputTokens: 10 },
      });
      await summary(keyA)
        .expect(200)
        .expect({
          completedRequests: 1,
          requestBudget: { limit: 6, used: 2, remaining: 4 },
          pricedRequests: 0,
          unpricedRequests: 1,
          estimatedCostUsd: null,
          currency: "USD",
          tokens: { input: "10", output: null, total: null },
        });

      const priced = {
        apiKeyId: keyA.id,
        requestId: await admit(keyA),
        provider: "gemini",
        model,
        usage: { inputTokens: 8, outputTokens: 1, totalTokens: 9 },
      };
      await expect(
        usage.recordSuccess({ ...priced, apiKeyId: keyB.id }),
      ).rejects.toThrow("Usage could not be saved for the admitted request.");
      await expect(usage.recordSuccess(priced)).resolves.toMatchObject({
        requestId: priced.requestId,
        completedAt: expect.any(Date),
        estimatedCostUsd: "0.000004900",
      });
      await expect(
        usage.recordSuccess({
          ...priced,
          usage: { inputTokens: 1, outputTokens: 0, totalTokens: 1 },
        }),
      ).rejects.toThrow("Usage could not be saved for the admitted request.");

      await usage.recordSuccess({
        apiKeyId: keyB.id,
        requestId: await admit(keyB),
        provider: "gemini",
        model,
        usage: { inputTokens: 100, outputTokens: 60, totalTokens: 160 },
      });

      await summary(keyA)
        .expect(200)
        .expect({
          completedRequests: 2,
          requestBudget: { limit: 6, used: 3, remaining: 3 },
          pricedRequests: 1,
          unpricedRequests: 1,
          estimatedCostUsd: "0.000004900",
          currency: "USD",
          tokens: { input: "18", output: null, total: null },
        });
      await summary(keyB)
        .expect(200)
        .expect({
          completedRequests: 1,
          requestBudget: { limit: 6, used: 1, remaining: 5 },
          pricedRequests: 1,
          unpricedRequests: 0,
          estimatedCostUsd: "0.000180000",
          currency: "USD",
          tokens: { input: "100", output: "60", total: "160" },
        });

      const stored = await client.query(
        `SELECT provider, responding_model, status, completed_at,
                input_tokens::text, output_tokens::text, total_tokens::text
         FROM prisma.requests WHERE id = $1`,
        [priced.requestId],
      );
      expect(stored.rows).toEqual([
        {
          provider: "gemini",
          responding_model: model,
          status: "succeeded",
          completed_at: expect.any(Date),
          input_tokens: "8",
          output_tokens: "1",
          total_tokens: "9",
        },
      ]);
    } finally {
      try {
        await client?.query("ROLLBACK");
      } finally {
        client?.release();
        await pool.end();
      }
    }
  },
  20_000,
);
