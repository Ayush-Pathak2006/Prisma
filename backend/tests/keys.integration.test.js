import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import { parseEnv } from "node:util";
import request from "supertest";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";
import { requireVirtualKey } from "../src/modules/keys/auth.js";
import { createKeyRepository } from "../src/modules/keys/repository.js";

it.runIf(process.env.PRISMA_TEST_SUPABASE === "1")(
  "issues, authenticates, and revokes a hashed key in PostgreSQL",
  async () => {
    const env = parseEnv(readFileSync(".env", "utf8"));
    const pool = createPool(loadEnv(env), { warn() {} });
    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");
      await client.query(readFileSync("migrations/001_api_keys.sql", "utf8"));

      const repository = createKeyRepository(client);
      const adminApiKey = `prisma_admin_${randomBytes(32).toString("base64url")}`;
      const app = createApp({
        checkDatabase: async () => {},
        adminKeys: { repository, adminApiKey },
      });
      app.get("/test/identity", requireVirtualKey(repository), (req, res) =>
        res.json(req.virtualKey),
      );

      const created = await request(app)
        .post("/admin/keys")
        .set("Authorization", `Bearer ${adminApiKey}`)
        .send({ label: "Module 3 test", requestLimit: 5 })
        .expect(201);
      const { id, apiKey } = created.body;
      const lookup = async () => {
        const result = await client.query(
          "SELECT key_hash, revoked_at FROM prisma.api_keys WHERE id = $1",
          [id],
        );
        return result.rows[0];
      };
      expect(await lookup()).toEqual({
        key_hash: createHash("sha256").update(apiKey).digest(),
        revoked_at: null,
      });

      const authenticate = () =>
        request(app)
          .get("/test/identity")
          .set("Authorization", `Bearer ${apiKey}`);
      await authenticate().expect(200).expect({ id, requestLimit: 5 });

      const revoke = () =>
        request(app)
          .patch(`/admin/keys/${id}`)
          .set("Authorization", `Bearer ${adminApiKey}`)
          .send({ revoked: true });
      await revoke().expect(204);
      expect((await lookup()).revoked_at).toBeInstanceOf(Date);
      await authenticate().expect(401);

      // now() is fixed within one transaction, so simulate an earlier revoke.
      await client.query(
        "UPDATE prisma.api_keys SET revoked_at = revoked_at - interval '1 day' WHERE id = $1",
        [id],
      );
      const original = (await lookup()).revoked_at;
      await revoke().expect(204);
      expect((await lookup()).revoked_at).toEqual(original);
    } finally {
      try {
        await client?.query("ROLLBACK");
      } finally {
        client?.release();
        await pool.end();
      }
    }
  },
  15_000,
);
