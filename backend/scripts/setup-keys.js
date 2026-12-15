import { readFile } from "node:fs/promises";
import process from "node:process";
import { URL } from "node:url";
import pino from "pino";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";

const logger = pino({ name: "Prisma" });
let pool;

try {
  const sql = await readFile(
    new URL("../migrations/001_api_keys.sql", import.meta.url),
    "utf8",
  );
  pool = createPool(loadEnv(process.env), logger);
  await pool.query(sql);
  logger.info("Prisma key storage is ready");
} catch {
  logger.error(
    "Unable to set up Prisma key storage. Check database configuration and permissions.",
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
