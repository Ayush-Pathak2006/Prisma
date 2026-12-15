import { createHash, randomBytes } from "node:crypto";

export const adminKeyPattern = /^prisma_admin_[A-Za-z0-9_-]{43}$/;
export const virtualKeyPattern = /^prisma_vk_[A-Za-z0-9_-]{43}$/;

export function issueVirtualKey() {
  return `prisma_vk_${randomBytes(32).toString("base64url")}`;
}

export function hashKey(key) {
  return createHash("sha256").update(key, "utf8").digest();
}

export function getBearerToken(authorization) {
  return /^Bearer ([^\s,]+)$/i.exec(authorization ?? "")?.[1] ?? null;
}
