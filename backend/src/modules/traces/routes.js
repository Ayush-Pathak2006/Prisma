import express from "express";
import { z } from "zod";
import { requireVirtualKey } from "../keys/auth.js";

const requestIdSchema = z.uuid();

export function createTraceRouter({ keyRepository, repository }) {
  const router = express.Router();
  const authenticate = requireVirtualKey(keyRepository);

  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    return next();
  });

  router.get("/", authenticate, async (request, response) => {
    if (Object.keys(request.query).length > 0) {
      return response.status(400).json({ error: "invalid_trace_request" });
    }

    try {
      const requests = await repository.listRecentOwned(request.virtualKey.id);
      return response.status(200).json({ requests });
    } catch {
      return response.status(503).json({ error: "trace_unavailable" });
    }
  });

  router.get("/:id", authenticate, async (request, response) => {
    const id = requestIdSchema.safeParse(request.params.id);
    if (!id.success || Object.keys(request.query).length > 0) {
      return response.status(400).json({ error: "invalid_trace_request" });
    }

    try {
      const trace = await repository.findOwned({
        requestId: id.data,
        apiKeyId: request.virtualKey.id,
      });
      if (!trace) {
        return response.status(404).json({ error: "request_not_found" });
      }
      return response.status(200).json(trace);
    } catch {
      return response.status(503).json({ error: "trace_unavailable" });
    }
  });

  router.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof URIError) {
      return response.status(400).json({ error: "invalid_trace_request" });
    }
    return response.status(500).json({ error: "internal_error" });
  });

  return router;
}
