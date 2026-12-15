import express from "express";

export function createApp({ checkDatabase }) {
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

  return app;
}
