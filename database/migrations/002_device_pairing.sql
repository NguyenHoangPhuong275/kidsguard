-- KidsGuard Phase 2 Schema: Real Android Device Pairing Codes
-- Adds single-use, short-lived SHA-256 hashed pairing codes bound to a parent's real child.

CREATE TABLE device_pairing_codes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT NOT NULL,
  child_id BIGINT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT device_pairing_codes_child_parent_fk
    FOREIGN KEY (child_id, parent_id)
    REFERENCES children (id, parent_id)
    ON DELETE CASCADE
);

CREATE INDEX device_pairing_codes_expires_idx ON device_pairing_codes (expires_at);
CREATE INDEX device_pairing_codes_child_created_idx ON device_pairing_codes (child_id, created_at DESC);
