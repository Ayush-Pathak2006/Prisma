CREATE SCHEMA IF NOT EXISTS prisma;

CREATE TABLE IF NOT EXISTS prisma.api_keys (
    id uuid PRIMARY KEY,
    key_hash bytea NOT NULL UNIQUE CHECK (octet_length(key_hash) = 32),
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
    request_limit integer NOT NULL CHECK (request_limit > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz
);

REVOKE ALL ON TABLE prisma.api_keys FROM PUBLIC;
