import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import { parseEnv } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";
import { createBudgetRepository } from "../src/modules/budget/repository.js";
import { createBudgetService } from "../src/modules/budget/service.js";
import { hashKey, issueVirtualKey } from "../src/modules/keys/credentials.js";
import { createKeyRepository } from "../src/modules/keys/repository.js";

describe.runIf(process.env.PRISMA_TEST_SUPABASE === "1")(
  "PostgreSQL budget admission",
  () => {
    const requestedModel = "budget-integration-fixture";
    let pool;
    let keys;
    let repository;
    let budget;

    beforeAll(() => {
      const config = loadEnv(parseEnv(readFileSync(".env", "utf8")));
      pool = createPool(config, { warn() {} });
      keys = createKeyRepository(pool);
      repository = createBudgetRepository(pool);
      budget = createBudgetService(repository);
    });

    afterAll(async () => {
      await pool?.end();
    });

    async function withKey(requestLimit, verify) {
      const apiKeyId = randomUUID();
      const digest = hashKey(issueVirtualKey());
      await keys.create({
        id: apiKeyId,
        digest,
        label: "Module 4 integration fixture",
        requestLimit,
      });

      try {
        await verify({ apiKeyId, digest });
      } finally {
        // Restrict cleanup to the exact key created by this test.
        await pool.query("DELETE FROM prisma.requests WHERE api_key_id = $1", [
          apiKeyId,
        ]);
        const cleanup = await pool.query(
          "DELETE FROM prisma.api_keys WHERE id = $1",
          [apiKeyId],
        );
        expect(cleanup.rowCount).toBe(1);
      }
    }

    async function snapshot(apiKeyId) {
      const key = await pool.query(
        "SELECT used_requests FROM prisma.api_keys WHERE id = $1",
        [apiKeyId],
      );
      const requests = await pool.query(
        "SELECT id, status FROM prisma.requests WHERE api_key_id = $1 ORDER BY id",
        [apiKeyId],
      );
      return { used: key.rows[0].used_requests, requests: requests.rows };
    }

    it("admits exactly five of twenty concurrent attempts for the last five slots", async () => {
      await withKey(8, async ({ apiKeyId }) => {
        for (let i = 0; i < 3; i++) {
          await expect(
            budget.admit({ apiKeyId, requestedModel }),
          ).resolves.toMatchObject({
            outcome: "admitted",
          });
        }
        const before = await snapshot(apiKeyId);
        expect(before.used).toBe(3);
        expect(before.requests).toHaveLength(3);

        const provider = vi.fn();
        const attempts = Array.from({ length: 20 }, async () => {
          const result = await budget.admit({ apiKeyId, requestedModel });
          if (result.outcome === "admitted") provider(result.request.id);
          return result;
        });
        // Let every attempt finish before inspecting the database or cleaning up.
        const completed = await Promise.allSettled(attempts);
        expect(completed.filter(({ status }) => status === "rejected")).toEqual(
          [],
        );
        const outcomes = completed.map(({ value }) => value.outcome);
        const admitted = outcomes.filter(
          (outcome) => outcome === "admitted",
        ).length;
        const denied = outcomes.filter(
          (outcome) => outcome === "exhausted",
        ).length;
        expect(admitted).toBe(5);
        expect(denied).toBe(15);
        expect(provider).toHaveBeenCalledTimes(5);

        const after = await snapshot(apiKeyId);
        expect(after.used).toBe(8);
        expect(after.requests).toHaveLength(8);
        expect(
          after.requests.every(({ status }) => status === "admitted"),
        ).toBe(true);
        const existingIds = new Set(before.requests.map(({ id }) => id));
        const newIds = after.requests
          .map(({ id }) => id)
          .filter((id) => !existingIds.has(id));
        expect(newIds).toEqual(provider.mock.calls.map(([id]) => id).sort());
        process.stdout.write(
          `Budget challenge: ${admitted} admitted, ${denied} denied, ${provider.mock.calls.length} stub provider calls, ${newIds.length} new rows, counter ${before.used} -> ${after.used}.\n`,
        );
      });
    }, 20_000);

    it("rolls back quota consumption if the admission insert fails", async () => {
      await withKey(3, async ({ apiKeyId }) => {
        const requestId = randomUUID();
        const attempt = { apiKeyId, requestedModel, requestId };
        const first = await repository.reserve(attempt);
        expect(first).toMatchObject({
          id: requestId,
          apiKeyId,
          status: "admitted",
        });

        await expect(repository.reserve(attempt)).rejects.toMatchObject({
          code: "23505",
        });
        expect(await snapshot(apiKeyId)).toEqual({
          used: 1,
          requests: [{ id: requestId, status: "admitted" }],
        });
      });
    }, 15_000);

    it("denies a previously authenticated key if it is revoked before admission", async () => {
      await withKey(5, async ({ apiKeyId, digest }) => {
        const identity = await keys.findActiveByHash(digest);
        expect(identity).toMatchObject({ id: apiKeyId });
        expect(await keys.revoke(apiKeyId)).toBe(true);

        await expect(
          budget.admit({ apiKeyId: identity.id, requestedModel }),
        ).resolves.toEqual({
          outcome: "inactive",
        });
        expect(await snapshot(apiKeyId)).toEqual({ used: 0, requests: [] });
      });
    }, 15_000);
  },
);
