export function createUsageRepository(database) {
  return {
    async markSucceeded({
      apiKeyId,
      requestId,
      provider,
      model,
      usage,
      estimatedCostUsd,
    }) {
      const result = await database.query(
        `UPDATE prisma.requests
         SET status = 'succeeded', completed_at = now(), provider = $3,
             responding_model = $4, input_tokens = $5, output_tokens = $6,
             total_tokens = $7, cached_input_tokens = $8, reasoning_tokens = $9,
             estimated_cost_usd = $10
         WHERE id = $1 AND api_key_id = $2 AND status = 'admitted'
         RETURNING id AS "requestId", completed_at AS "completedAt",
                   estimated_cost_usd::text AS "estimatedCostUsd"`,
        [
          requestId,
          apiKeyId,
          provider,
          model,
          usage.inputTokens,
          usage.outputTokens,
          usage.totalTokens,
          usage.cachedInputTokens,
          usage.reasoningTokens,
          estimatedCostUsd,
        ],
      );

      return result.rows[0] ?? null;
    },

    async markFailed({ apiKeyId, requestId }) {
      const result = await database.query(
        `UPDATE prisma.requests
         SET status = 'failed', completed_at = now()
         WHERE id = $1 AND api_key_id = $2 AND status = 'admitted'`,
        [requestId, apiKeyId],
      );

      return result.rowCount === 1;
    },

    async summarize(apiKeyId) {
      const result = await database.query(
        `SELECT COUNT(*)::integer AS "completedRequests",
                COUNT(estimated_cost_usd)::integer AS "pricedRequests",
                (COUNT(*) - COUNT(estimated_cost_usd))::integer AS "unpricedRequests",
                CASE WHEN COUNT(*) = 0 THEN '0.000000000'
                     ELSE SUM(estimated_cost_usd)::text END AS "estimatedCostUsd",
                CASE WHEN COUNT(input_tokens) = COUNT(*)
                     THEN COALESCE(SUM(input_tokens), 0)::text END AS "inputTokens",
                CASE WHEN COUNT(output_tokens) = COUNT(*)
                     THEN COALESCE(SUM(output_tokens), 0)::text END AS "outputTokens",
                CASE WHEN COUNT(total_tokens) = COUNT(*)
                     THEN COALESCE(SUM(total_tokens), 0)::text END AS "totalTokens"
         FROM prisma.requests
         WHERE api_key_id = $1 AND status = 'succeeded'`,
        [apiKeyId],
      );

      return result.rows[0];
    },
  };
}
