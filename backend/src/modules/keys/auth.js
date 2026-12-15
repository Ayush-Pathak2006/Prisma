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

function defaultVirtualKeyError(response, status, code) {
  if (status === 401) return unauthorized(response);
  return response.status(status).json({ error: code });
}

export function requireVirtualKey(
  repository,
  sendError = defaultVirtualKeyError,
) {
  return async (request, response, next) => {
    const token = getBearerToken(request.get("authorization"));
    if (!token || !virtualKeyPattern.test(token)) {
      return sendError(response, 401, "unauthorized");
    }

    let key;
    try {
      key = await repository.findActiveByHash(hashKey(token));
    } catch {
      return sendError(response, 503, "key_store_unavailable");
    }

    if (!key) {
      return sendError(response, 401, "unauthorized");
    }

    request.virtualKey = { id: key.id, requestLimit: key.requestLimit };
    return next();
  };
}
