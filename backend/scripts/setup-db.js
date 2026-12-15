import { readFile } from "node:fs/promises";
import process from "node:process";
import { URL } from "node:url";
import pino from "pino";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";

const logger = pino({ name: "Prisma" });
let pool;

try {
  const args = process.argv.slice(2);
  const keysOnly = args.length === 1 && args[0] === "--keys-only";
  if (args.length && !keysOnly) {
    throw new Error("Unexpected database setup arguments.");
  }

  const migrations = ["001_api_keys.sql"];
  if (!keysOnly)
    migrations.push(
      "002_request_admissions.sql",
      "003_request_usage.sql",
      "004_provider_attempts.sql",
    );

  pool = createPool(loadEnv(process.env), logger);
  for (const name of migrations) {
    const sql = await readFile(
      new URL(`../migrations/${name}`, import.meta.url),
      "utf8",
    );
    await pool.query(sql);
    logger.info({ migration: name }, "Applied Prisma database migration");
  }
} catch {
  logger.error(
    "Unable to set up Prisma database storage. Check configuration and permissions.",
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
