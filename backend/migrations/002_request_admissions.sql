ALTER TABLE prisma.api_keys
    ADD COLUMN IF NOT EXISTS used_requests integer NOT NULL DEFAULT 0
    CONSTRAINT api_keys_used_requests_in_range
    CHECK (used_requests >= 0 AND used_requests <= request_limit);

CREATE TABLE IF NOT EXISTS prisma.requests (
    id uuid PRIMARY KEY,
    api_key_id uuid NOT NULL REFERENCES prisma.api_keys (id),
    requested_model text NOT NULL CHECK (char_length(requested_model) BETWEEN 1 AND 128),
    status text NOT NULL DEFAULT 'admitted',
    created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE prisma.requests FROM PUBLIC;
