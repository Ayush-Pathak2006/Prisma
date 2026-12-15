// This CTE only writes attempts for the request transitioned by the UPDATE.
// PostgreSQL rolls back both writes if either part of the statement fails.
const insertAttempts = `saved_attempts AS (
  INSERT INTO prisma.provider_attempts (
    request_id, attempt_number, provider, model, started_at, finished_at,
    duration_ms, outcome, error_code, upstream_status
  )
  SELECT f.id, a."attemptNumber", a.provider, a.model, a."startedAt",
         a."finishedAt", a."durationMs", a.outcome, a."errorCode", a."upstreamStatus"
  FROM finalized AS f
  CROSS JOIN jsonb_to_recordset($3::jsonb) AS a(
    "attemptNumber" smallint, provider text, model text, "startedAt" timestamptz,
    "finishedAt" timestamptz, "durationMs" integer, outcome text,
    "errorCode" text, "upstreamStatus" smallint
  )
)`;

export function createUsageRepository(database) {
  return {
    async markSucceeded({
      apiKeyId,
      requestId,
      attempts = [],
      provider,
      model,
      usage,
      estimatedCostUsd,
    }) {
      const result = await database.query(
        `WITH finalized AS (
           UPDATE prisma.requests
           SET status = 'succeeded', completed_at = now(), provider = $4,
               responding_model = $5, input_tokens = $6, output_tokens = $7,
               total_tokens = $8, cached_input_tokens = $9, reasoning_tokens = $10,
               estimated_cost_usd = $11
           WHERE id = $1 AND api_key_id = $2 AND status = 'admitted'
           RETURNING id, completed_at, estimated_cost_usd
         ), ${insertAttempts}
         SELECT id AS "requestId", completed_at AS "completedAt",
                estimated_cost_usd::text AS "estimatedCostUsd"
         FROM finalized`,
        [
          requestId,
          apiKeyId,
          JSON.stringify(attempts),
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

    async markFailed({ apiKeyId, requestId, attempts = [] }) {
      const result = await database.query(
        `WITH finalized AS (
           UPDATE prisma.requests
           SET status = 'failed', completed_at = now()
           WHERE id = $1 AND api_key_id = $2 AND status = 'admitted'
           RETURNING id
         ), ${insertAttempts}
         SELECT id FROM finalized`,
        [requestId, apiKeyId, JSON.stringify(attempts)],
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
                     THEN COALESCE(SUM(total_tokens), 0)::text END AS "totalTokens",
                (SELECT jsonb_build_object(
                   'limit', k.request_limit,
                   'used', k.used_requests,
                   'remaining', k.request_limit - k.used_requests
                 )
                 FROM prisma.api_keys AS k
                 WHERE k.id = $1) AS "requestBudget"
         FROM prisma.requests
         WHERE api_key_id = $1 AND status = 'succeeded'`,
        [apiKeyId],
      );

      return result.rows[0];
    },
  };
}
