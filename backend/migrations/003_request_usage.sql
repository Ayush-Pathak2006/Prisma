ALTER TABLE prisma.requests
    ADD COLUMN IF NOT EXISTS provider text
        CHECK (char_length(provider) BETWEEN 1 AND 64),
    ADD COLUMN IF NOT EXISTS responding_model text
        CHECK (char_length(responding_model) BETWEEN 1 AND 128),
    ADD COLUMN IF NOT EXISTS completed_at timestamptz,
    ADD COLUMN IF NOT EXISTS input_tokens bigint CHECK (input_tokens >= 0),
    ADD COLUMN IF NOT EXISTS output_tokens bigint CHECK (output_tokens >= 0),
    ADD COLUMN IF NOT EXISTS total_tokens bigint CHECK (total_tokens >= 0),
    ADD COLUMN IF NOT EXISTS cached_input_tokens bigint CHECK (cached_input_tokens >= 0),
    ADD COLUMN IF NOT EXISTS reasoning_tokens bigint CHECK (reasoning_tokens >= 0),
    ADD COLUMN IF NOT EXISTS estimated_cost_usd numeric(20, 9)
        CHECK (estimated_cost_usd >= 0);

CREATE INDEX IF NOT EXISTS requests_succeeded_api_key_idx
    ON prisma.requests (api_key_id) WHERE status = 'succeeded';
