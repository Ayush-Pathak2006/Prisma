import { createHash } from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { requireVirtualKey } from "../src/modules/keys/auth.js";
import { issueVirtualKey } from "../src/modules/keys/credentials.js";

const adminKey = `prisma_admin_${"A".repeat(43)}`;
const virtualKey = `prisma_vk_${"B".repeat(43)}`;
const keyId = "1b874753-ed22-455b-84cb-72ca15585b63";
const keySettings = { label: "Testing", requestLimit: 5 };

function fixture() {
  const repository = {
    create: vi.fn(async ({ id, label, requestLimit }) => ({
      id,
      label,
      requestLimit,
      createdAt: "2026-12-15T00:00:00.000Z",
    })),
    findActiveByHash: vi.fn().mockResolvedValue(null),
    revoke: vi.fn().mockResolvedValue(true),
  };
  const app = createApp({
    checkDatabase: async () => {},
    adminKeys: { repository, adminApiKey: adminKey },
  });
  const downstream = vi.fn((req, res) => res.json(req.virtualKey));
  app.get("/test/identity", requireVirtualKey(repository), downstream);
  return { app, repository, downstream };
}

describe("admin key configuration", () => {
  const DATABASE_URL =
    "postgresql://test_user:test_password@db.example.test/test";

  it("allows the admin routes to be disabled while health remains available", async () => {
    expect(
      loadEnv({ DATABASE_URL, ADMIN_API_KEY: " " }).ADMIN_API_KEY,
    ).toBeUndefined();
    const app = createApp({ checkDatabase: async () => {} });
    await request(app).post("/admin/keys").send(keySettings).expect(404);
    await request(app).get("/health").expect(200);
  });

  it("accepts a correctly formatted admin credential and rejects a virtual key", () => {
    expect(
      loadEnv({ DATABASE_URL, ADMIN_API_KEY: adminKey }).ADMIN_API_KEY,
    ).toBe(adminKey);
    expect(() => loadEnv({ DATABASE_URL, ADMIN_API_KEY: virtualKey })).toThrow(
      /^Invalid configuration: ADMIN_API_KEY\. See \.env\.example\.$/,
    );
  });
});

describe("POST /admin/keys", () => {
  it("issues a raw key once while saving only its digest and safe metadata", async () => {
    const { app, repository } = fixture();
    const response = await request(app)
      .post("/admin/keys")
      .set("Authorization", `Bearer ${adminKey}`)
      .send(keySettings)
      .expect(201)
      .expect("Cache-Control", "no-store");

    expect(response.body).toEqual({
      id: expect.any(String),
      ...keySettings,
      createdAt: "2026-12-15T00:00:00.000Z",
      apiKey: expect.stringMatching(/^prisma_vk_[A-Za-z0-9_-]{43}$/),
    });
    const digest = createHash("sha256").update(response.body.apiKey).digest();
    expect(repository.create).toHaveBeenCalledExactlyOnceWith({
      id: response.body.id,
      digest,
      ...keySettings,
    });
    expect(issueVirtualKey()).not.toBe(response.body.apiKey);
  });

  it.each([
    "",
    `Bearer ${virtualKey}`,
    `Bearer prisma_admin_${"C".repeat(43)}`,
  ])(
    "rejects an absent or unauthorized credential before accessing storage",
    async (authorization) => {
      const { app, repository } = fixture();
      const call = request(app).post("/admin/keys").send(keySettings);
      if (authorization) call.set("Authorization", authorization);
      await call.expect(401).expect({ error: "unauthorized" });
      expect(repository.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    { label: " ", requestLimit: 5 },
    { label: "Testing", requestLimit: 0 },
    { label: "Testing", requestLimit: 1.5 },
    { label: "Testing", requestLimit: 2_147_483_648 },
    { ...keySettings, apiKey: "caller-supplied-key" },
  ])("rejects invalid key settings", async (body) => {
    const { app, repository } = fixture();
    await request(app)
      .post("/admin/keys")
      .set("Authorization", `Bearer ${adminKey}`)
      .send(body)
      .expect(400)
      .expect({ error: "invalid_key_settings" });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("responds safely to bad JSON and oversized requests", async () => {
    const { app, repository } = fixture();
    await request(app)
      .post("/admin/keys")
      .set("Authorization", `Bearer ${adminKey}`)
      .set("Content-Type", "application/json")
      .send("{bad JSON")
      .expect(400)
      .expect({ error: "invalid_json" });
    await request(app)
      .post("/admin/keys")
      .set("Authorization", `Bearer ${adminKey}`)
      .send({ ...keySettings, label: "x".repeat(4_100) })
      .expect(413)
      .expect({ error: "body_too_large" });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("hides internal details if storage fails", async () => {
    const { app, repository } = fixture();
    repository.create.mockRejectedValueOnce(new Error(virtualKey));
    await request(app)
      .post("/admin/keys")
      .set("Authorization", `Bearer ${adminKey}`)
      .send(keySettings)
      .expect(503)
      .expect({ error: "key_store_unavailable" });
  });
});

describe("PATCH /admin/keys/:id", () => {
  it("validates the admin token, UUID, and revocation body before storage", async () => {
    const { app, repository } = fixture();
    await request(app)
      .patch(`/admin/keys/${keyId}`)
      .send({ revoked: true })
      .expect(401);
    await request(app)
      .patch("/admin/keys/invalid")
      .set("Authorization", `Bearer ${adminKey}`)
      .send({ revoked: true })
      .expect(400);
    await request(app)
      .patch(`/admin/keys/${keyId}`)
      .set("Authorization", `Bearer ${adminKey}`)
      .send({ revoked: false })
      .expect(400);
    expect(repository.revoke).not.toHaveBeenCalled();
  });

  it("revokes a known ID and returns 404 for an unknown ID", async () => {
    const { app, repository } = fixture();
    const revoke = () =>
      request(app)
        .patch(`/admin/keys/${keyId}`)
        .set("Authorization", `Bearer ${adminKey}`)
        .send({ revoked: true });

    await revoke().expect(204).expect("");
    expect(repository.revoke).toHaveBeenCalledExactlyOnceWith(keyId);

    repository.revoke.mockResolvedValueOnce(false);
    await revoke().expect(404).expect({ error: "key_not_found" });
  });
});

describe("virtual key middleware", () => {
  it("provides only the active key identity and limit downstream", async () => {
    const { app, repository, downstream } = fixture();
    repository.findActiveByHash.mockResolvedValueOnce({
      id: keyId,
      requestLimit: 5,
      privateField: "must not reach the handler",
    });

    await request(app)
      .get("/test/identity")
      .set("Authorization", `Bearer ${virtualKey}`)
      .expect(200)
      .expect({ id: keyId, requestLimit: 5 });
    const digest = createHash("sha256").update(virtualKey).digest();
    expect(repository.findActiveByHash).toHaveBeenCalledExactlyOnceWith(digest);
    expect(downstream).toHaveBeenCalledTimes(1);
  });

  it("rejects missing or wrong-format tokens without a lookup", async () => {
    const { app, repository, downstream } = fixture();
    await request(app).get("/test/identity").expect(401);
    await request(app)
      .get("/test/identity")
      .set("Authorization", `Bearer ${adminKey}`)
      .expect(401);
    expect(repository.findActiveByHash).not.toHaveBeenCalled();
    expect(downstream).not.toHaveBeenCalled();
  });

  it("denies unknown keys and fails closed on database errors", async () => {
    const { app, repository, downstream } = fixture();
    const authenticate = () =>
      request(app)
        .get("/test/identity")
        .set("Authorization", `Bearer ${virtualKey}`);
    await authenticate().expect(401).expect({ error: "unauthorized" });
    repository.findActiveByHash.mockRejectedValueOnce(new Error(virtualKey));
    await authenticate().expect(503).expect({ error: "key_store_unavailable" });
    expect(downstream).not.toHaveBeenCalled();
  });
});
