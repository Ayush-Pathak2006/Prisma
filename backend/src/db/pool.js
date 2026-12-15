import { readFileSync } from "node:fs";
import pg from "pg";

const { Pool } = pg;

export function createPool(config, logger) {
  const ca = config.DATABASE_CA_FILE
    ? readFileSync(config.DATABASE_CA_FILE, "utf8")
    : undefined;

  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    ssl: { rejectUnauthorized: true, ca },
    max: 5,
    connectionTimeoutMillis: 2_000,
    query_timeout: 2_000,
    application_name: "prisma-llm-gateway",
  });

  pool.on("error", () => {
    logger.warn(
      { event: "postgres_idle_client_error" },
      "Lost an idle PostgreSQL connection",
    );
  });

  return pool;
}
