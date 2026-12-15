import { timingSafeEqual } from "node:crypto";
import {
  adminKeyPattern,
  getBearerToken,
  hashKey,
  virtualKeyPattern,
} from "./credentials.js";

function unauthorized(response) {
  return response
    .set("WWW-Authenticate", "Bearer")
    .status(401)
    .json({ error: "unauthorized" });
}

export function requireAdmin(adminApiKey) {
  const expectedDigest = hashKey(adminApiKey);

  return (request, response, next) => {
    const token = getBearerToken(request.get("authorization"));
    // SHA-256 gives timingSafeEqual two equal-length inputs.
    if (
      !token ||
      !adminKeyPattern.test(token) ||
      !timingSafeEqual(hashKey(token), expectedDigest)
    ) {
      return unauthorized(response);
    }

    return next();
  };
}

export function requireVirtualKey(repository) {
  return async (request, response, next) => {
    const token = getBearerToken(request.get("authorization"));
    if (!token || !virtualKeyPattern.test(token)) {
      return unauthorized(response);
    }

    let key;
    try {
      key = await repository.findActiveByHash(hashKey(token));
    } catch {
      return response.status(503).json({ error: "key_store_unavailable" });
    }

    if (!key) {
      return unauthorized(response);
    }

    request.virtualKey = { id: key.id, requestLimit: key.requestLimit };
    return next();
  };
}
