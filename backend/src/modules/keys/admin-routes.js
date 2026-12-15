import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { requireAdmin } from "./auth.js";
import { hashKey, issueVirtualKey } from "./credentials.js";

const createKeyBody = z.strictObject({
  label: z.string().trim().min(1).max(80),
  requestLimit: z.number().int().min(1).max(2_147_483_647),
});
const revokeKeyBody = z.strictObject({ revoked: z.literal(true) });
const keyId = z.uuid();

export function createAdminKeysRouter({ repository, adminApiKey }) {
  const router = express.Router();

  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    return next();
  });
  router.use(requireAdmin(adminApiKey));
  router.use(express.json({ limit: "4kb" }));

  router.post("/", async (request, response) => {
    const parsed = createKeyBody.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ error: "invalid_key_settings" });
    }

    const apiKey = issueVirtualKey();
    let key;
    try {
      key = await repository.create({
        id: randomUUID(),
        digest: hashKey(apiKey),
        ...parsed.data,
      });
    } catch {
      return response.status(503).json({ error: "key_store_unavailable" });
    }

    return response.status(201).json({
      id: key.id,
      label: key.label,
      requestLimit: key.requestLimit,
      createdAt: key.createdAt,
      apiKey,
    });
  });

  router.patch("/:id", async (request, response) => {
    const id = keyId.safeParse(request.params.id);
    if (!id.success || !revokeKeyBody.safeParse(request.body).success) {
      return response.status(400).json({ error: "invalid_revocation_request" });
    }

    let found;
    try {
      found = await repository.revoke(id.data);
    } catch {
      return response.status(503).json({ error: "key_store_unavailable" });
    }

    if (!found) {
      return response.status(404).json({ error: "key_not_found" });
    }

    return response.status(204).end();
  });

  router.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.type === "entity.parse.failed") {
      return response.status(400).json({ error: "invalid_json" });
    }
    if (error.type === "entity.too.large") {
      return response.status(413).json({ error: "body_too_large" });
    }
    if (error.status === 415) {
      return response.status(415).json({ error: "unsupported_body_format" });
    }
    return response.status(500).json({ error: "internal_error" });
  });

  return router;
}
