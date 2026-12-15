export function createTraceRepository(database) {
  return {
    async listRecentOwned(apiKeyId) {
      const result = await database.query(
        `SELECT r.id AS "requestId", r.status, r.created_at AS "createdAt"
         FROM prisma.requests AS r
         JOIN prisma.api_keys AS k ON k.id = r.api_key_id AND k.revoked_at IS NULL
         WHERE r.api_key_id = $1
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT 10`,
        [apiKeyId],
      );

      return result.rows;
    },

    async findOwned({ requestId, apiKeyId }) {
      const result = await database.query(
        `SELECT r.id AS "requestId", r.status,
                r.requested_model AS "requestedModel", r.provider,
                r.responding_model AS "respondingModel",
                r.created_at AS "createdAt", r.completed_at AS "completedAt",
                jsonb_build_object(
                  'inputTokens', r.input_tokens::text,
                  'outputTokens', r.output_tokens::text,
                  'totalTokens', r.total_tokens::text,
                  'cachedInputTokens', r.cached_input_tokens::text,
                  'reasoningTokens', r.reasoning_tokens::text,
                  'estimatedCostUsd', r.estimated_cost_usd::text,
                  'currency', 'USD'
                ) AS usage,
                COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                    'attemptNumber', a.attempt_number,
                    'provider', a.provider, 'model', a.model,
                    'startedAt', a.started_at, 'finishedAt', a.finished_at,
                    'durationMs', a.duration_ms, 'outcome', a.outcome,
                    'errorCode', a.error_code, 'upstreamStatus', a.upstream_status
                  ) ORDER BY a.attempt_number)
                  FROM prisma.provider_attempts AS a
                  WHERE a.request_id = r.id
                ), '[]'::jsonb) AS attempts
         FROM prisma.requests AS r
         JOIN prisma.api_keys AS k ON k.id = r.api_key_id AND k.revoked_at IS NULL
         WHERE r.id = $1 AND r.api_key_id = $2`,
        [requestId, apiKeyId],
      );

      return result.rows[0] ?? null;
    },
  };
}
