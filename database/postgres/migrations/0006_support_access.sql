-- Replay prevention for explicitly configured, signed, read-only vendor support requests.
CREATE TABLE owner_support_requests (nonce uuid PRIMARY KEY, expires_at timestamptz NOT NULL);
