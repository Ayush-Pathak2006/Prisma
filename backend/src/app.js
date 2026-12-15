import express from "express";
import { fileURLToPath, URL } from "node:url";
import { createGatewayRouter } from "./modules/gateway/routes.js";
import { createAdminKeysRouter } from "./modules/keys/admin-routes.js";
import { createTraceRouter } from "./modules/traces/routes.js";
import { createUsageRouter } from "./modules/usage/routes.js";

export function createApp({
  checkDatabase,
  adminKeys,
  usage,
  gateway,
  traces,
}) {
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", async (_request, response) => {
    response.set("Cache-Control", "no-store");

    try {
      await checkDatabase();
    } catch {
      return response.status(503).json({ status: "unavailable" });
    }

    return response.status(200).json({ status: "ok" });
  });

  if (adminKeys) {
    app.use("/admin/keys", createAdminKeysRouter(adminKeys));
  }
  if (usage) {
    app.use("/v1/usage", createUsageRouter(usage));
  }
  if (gateway) {
    app.use("/v1/chat/completions", createGatewayRouter(gateway));
  }
  if (traces) {
    app.use("/v1/requests", createTraceRouter(traces));
  }

  const frontend = fileURLToPath(
    new URL("../../frontend/public/", import.meta.url),
  );
  app.use(
    express.static(frontend, {
      setHeaders(response) {
        response.setHeader(
          "Content-Security-Policy",
          "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        );
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");
      },
    }),
  );

  return app;
}
