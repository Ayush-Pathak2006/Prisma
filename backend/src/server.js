import { once } from "node:events";
import { createServer } from "node:http";
import process from "node:process";
import { promisify } from "node:util";
import pino from "pino";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPool } from "./db/pool.js";
import { createBudgetRepository } from "./modules/budget/repository.js";
import { createBudgetService } from "./modules/budget/service.js";
import {
  createGatewayService,
  providerAttemptTimeoutMs,
} from "./modules/gateway/service.js";
import { createKeyRepository } from "./modules/keys/repository.js";
import { createProvider } from "./modules/providers/index.js";
import { ProviderError } from "./modules/providers/provider-error.js";
import { createTraceRepository } from "./modules/traces/repository.js";
import { createUsageRepository } from "./modules/usage/repository.js";
import { createUsageService } from "./modules/usage/service.js";

const logger = pino({ name: "Prisma" });

async function start() {
  let config;
  try {
    config = loadEnv(process.env);
  } catch (error) {
    logger.fatal(error.message);
    process.exitCode = 1;
    return;
  }

  let pool;
  try {
    pool = createPool(config, logger);
  } catch {
    logger.fatal(
      "Unable to initialize the PostgreSQL pool. Check DATABASE_CA_FILE if set.",
    );
    process.exitCode = 1;
    return;
  }

  const keyRepository = createKeyRepository(pool);
  const usageService = createUsageService(createUsageRepository(pool));
  const budgetService = createBudgetService(createBudgetRepository(pool));
  let provider = null;
  try {
    provider = createProvider(process.env, {
      timeoutMs: providerAttemptTimeoutMs,
    });
  } catch (error) {
    if (!(error instanceof ProviderError) || error.code !== "configuration") {
      await pool.end();
      throw error;
    }
    logger.warn("Chat provider is not configured");
  }
  const app = createApp({
    checkDatabase: () => pool.query("SELECT 1"),
    adminKeys: config.ADMIN_API_KEY
      ? {
          repository: keyRepository,
          adminApiKey: config.ADMIN_API_KEY,
        }
      : undefined,
    usage: { keyRepository, service: usageService },
    gateway: {
      keyRepository,
      service: createGatewayService({ budgetService, provider, usageService }),
    },
    traces: { keyRepository, repository: createTraceRepository(pool) },
  });
  const server = createServer(app);

  try {
    server.listen(config.PORT, "0.0.0.0");
    await once(server, "listening");
  } catch {
    await pool.end();
    logger.fatal({ port: config.PORT }, "Unable to bind the HTTP server");
    process.exitCode = 1;
    return;
  }

  logger.info({ port: config.PORT }, "Prisma HTTP server listening");

  const closeServer = promisify(server.close.bind(server));
  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Prisma shutdown started");

    try {
      await closeServer();
    } finally {
      await pool.end();
    }
  }

  function handleSignal(signal) {
    shutdown(signal).catch(() => {
      logger.error("Prisma shutdown failed");
      process.exitCode = 1;
    });
  }

  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);
}

start().catch(() => {
  logger.fatal("Prisma startup failed");
  process.exitCode = 1;
});
