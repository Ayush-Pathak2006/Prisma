export function createKeyRepository(database) {
  return {
    async create({ id, digest, label, requestLimit }) {
      const result = await database.query(
        `INSERT INTO prisma.api_keys (id, key_hash, label, request_limit)
         VALUES ($1, $2, $3, $4)
         RETURNING id, label, request_limit AS "requestLimit", created_at AS "createdAt"`,
        [id, digest, label, requestLimit],
      );
      return result.rows[0];
    },

    async findActiveByHash(digest) {
      const result = await database.query(
        `SELECT id, request_limit AS "requestLimit"
         FROM prisma.api_keys
         WHERE key_hash = $1 AND revoked_at IS NULL`,
        [digest],
      );
      return result.rows[0] ?? null;
    },

    async revoke(id) {
      // Preserve the first revocation timestamp when a request is repeated.
      const result = await database.query(
        `UPDATE prisma.api_keys
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE id = $1`,
        [id],
      );
      return result.rowCount === 1;
    },
  };
}
