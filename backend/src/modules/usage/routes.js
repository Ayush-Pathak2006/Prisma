import express from "express";
import { requireVirtualKey } from "../keys/auth.js";

export function createUsageRouter({ keyRepository, service }) {
  const router = express.Router();

  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    return next();
  });

  router.get(
    "/",
    requireVirtualKey(keyRepository),
    async (request, response) => {
      if (Object.keys(request.query).length > 0) {
        return response.status(400).json({ error: "invalid_query" });
      }
      try {
        const summary = await service.getSummary(request.virtualKey.id);
        return response.status(200).json(summary);
      } catch {
        return response.status(503).json({ error: "usage_unavailable" });
      }
    },
  );

  return router;
}
