CREATE TABLE IF NOT EXISTS prisma.provider_attempts (
    request_id uuid NOT NULL REFERENCES prisma.requests (id) ON DELETE CASCADE,
    attempt_number smallint NOT NULL CHECK (attempt_number BETWEEN 1 AND 2),
    provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 64),
    model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 128),
    started_at timestamptz NOT NULL,
    finished_at timestamptz NOT NULL,
    duration_ms integer NOT NULL CHECK (duration_ms >= 0),
    outcome text NOT NULL CHECK (outcome IN ('succeeded', 'failed')),
    error_code text CHECK (char_length(error_code) BETWEEN 1 AND 32),
    upstream_status smallint CHECK (upstream_status BETWEEN 400 AND 599),
    PRIMARY KEY (request_id, attempt_number),
    CHECK (
        (outcome = 'succeeded' AND error_code IS NULL AND upstream_status IS NULL)
        OR (outcome = 'failed' AND error_code IS NOT NULL)
    )
);

REVOKE ALL ON TABLE prisma.provider_attempts FROM PUBLIC;
