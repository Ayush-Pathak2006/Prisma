export function createBudgetRepository(database) {
  return {
    async reserve({ apiKeyId, requestId, requestedModel }) {
      // The INSERT uses only the row updated by the quota check. If it fails,
      // PostgreSQL rolls back the counter increment along with the statement.
      const result = await database.query(
        `WITH reserved_key AS (
           UPDATE prisma.api_keys
           SET used_requests = used_requests + 1
           WHERE id = $1
             AND revoked_at IS NULL
             AND used_requests < request_limit
           RETURNING id
         )
         INSERT INTO prisma.requests (id, api_key_id, requested_model)
         SELECT $2, id, $3 FROM reserved_key
         RETURNING id, api_key_id AS "apiKeyId",
                   requested_model AS "requestedModel", status, created_at AS "createdAt"`,
        [apiKeyId, requestId, requestedModel],
      );

      return result.rows[0] ?? null;
    },

    async isActive(apiKeyId) {
      const result = await database.query(
        "SELECT 1 FROM prisma.api_keys WHERE id = $1 AND revoked_at IS NULL",
        [apiKeyId],
      );

      return result.rowCount === 1;
    },
  };
}
