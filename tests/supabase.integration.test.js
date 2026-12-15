import { readFileSync } from "node:fs";
import process from "node:process";
import { parseEnv } from "node:util";
import { expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";

const smokeEnabled = process.env.PRISMA_TEST_SUPABASE === "1";
const diagnosticCodes = new Set([
  "28P01", // Invalid PostgreSQL password
  "EACCES",
  "ECONNREFUSED",
  "ENETUNREACH",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
]);

it.runIf(smokeEnabled)(
  "runs SELECT 1 through the configured PostgreSQL pool",
  async () => {
    const env = parseEnv(readFileSync(".env", "utf8"));
    const config = loadEnv(env);
    const pool = createPool(config, { warn() {} });

    try {
      const result = await pool.query("SELECT 1 AS ready").catch((error) => {
        const code = diagnosticCodes.has(error.code) ? ` (${error.code})` : "";
        throw new Error(`PostgreSQL readiness query failed${code}`);
      });
      expect(result.rows).toEqual([{ ready: 1 }]);
    } finally {
      await pool.end();
    }
  },
);
