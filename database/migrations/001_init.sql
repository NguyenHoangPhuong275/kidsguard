-- KidsGuard MVP Schema (PostgreSQL 16/17)
-- Only Phase 1 MVP tables. Phase 2/3 tables (device_pairing_codes, connector_accounts,
-- device_commands) are intentionally excluded from this migration.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE oauth_flows (
  state_hash TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX oauth_flows_expires_at_idx ON oauth_flows (expires_at);

CREATE TABLE parents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  avatar_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  demo_seeded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX parents_email_lower_idx ON parents (LOWER(email));

CREATE TABLE sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  parent_id BIGINT NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX sessions_parent_id_idx ON sessions (parent_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);
CREATE INDEX sessions_revoked_at_idx ON sessions (revoked_at) WHERE revoked_at IS NOT NULL;

CREATE TABLE children (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  google_email TEXT,
  birth_year INT CHECK (birth_year >= 1990),
  avatar_url TEXT,
  timezone TEXT,
  primary_source TEXT NOT NULL DEFAULT 'mock' CHECK (primary_source IN ('mock', 'agent')),
  primary_source_locked BOOLEAN NOT NULL DEFAULT false,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT children_id_parent_unique UNIQUE (id, parent_id)
);

CREATE INDEX children_parent_status_idx ON children (parent_id, status);
CREATE UNIQUE INDEX children_demo_unique_idx ON children (parent_id, display_name) WHERE is_demo = true;

CREATE TABLE devices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  child_id BIGINT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web', 'mock')),
  os_version TEXT,
  agent_version TEXT,
  battery_level INT CHECK (battery_level BETWEEN 0 AND 100),
  is_charging BOOLEAN,
  agent_token_hash TEXT UNIQUE,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_seen_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT devices_id_child_unique UNIQUE (id, child_id)
);

CREATE INDEX devices_child_id_idx ON devices (child_id);
CREATE INDEX devices_status_last_seen_idx ON devices (status, last_seen_at);

CREATE TABLE app_usage_daily (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  child_id BIGINT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  device_id BIGINT NOT NULL,
  date DATE NOT NULL,
  package_name TEXT NOT NULL,
  app_name TEXT NOT NULL,
  foreground_seconds BIGINT NOT NULL CHECK (foreground_seconds BETWEEN 0 AND 90000),
  launch_count INT NOT NULL DEFAULT 0 CHECK (launch_count >= 0),
  source TEXT NOT NULL CHECK (source IN ('mock', 'agent')),
  reported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT app_usage_daily_device_child_fk
    FOREIGN KEY (device_id, child_id)
    REFERENCES devices (id, child_id)
    ON DELETE CASCADE,
  CONSTRAINT app_usage_daily_upsert_unique
    UNIQUE (child_id, device_id, date, package_name, source)
);

CREATE INDEX app_usage_daily_device_child_idx ON app_usage_daily (device_id, child_id);
CREATE INDEX app_usage_daily_child_source_date_idx ON app_usage_daily (child_id, source, date DESC);

CREATE TABLE rules (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  child_id BIGINT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('daily_limit', 'bedtime', 'school_time', 'app_block', 'app_limit')),
  target_package TEXT,
  config JSONB NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  enabled BOOLEAN NOT NULL DEFAULT true,
  updated_by BIGINT REFERENCES parents(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rules_id_child_unique UNIQUE (id, child_id),
  CONSTRAINT rules_target_package_check CHECK (
    (type IN ('app_block', 'app_limit') AND target_package IS NOT NULL)
    OR (type NOT IN ('app_block', 'app_limit') AND target_package IS NULL)
  )
);

CREATE INDEX rules_child_enabled_idx ON rules (child_id, enabled);
CREATE INDEX rules_child_type_idx ON rules (child_id, type);
CREATE INDEX rules_updated_by_idx ON rules (updated_by);
CREATE UNIQUE INDEX rules_active_daily_limit_idx ON rules (child_id) WHERE type = 'daily_limit' AND enabled;
CREATE UNIQUE INDEX rules_active_app_rule_idx ON rules (child_id, type, target_package)
  WHERE type IN ('app_block', 'app_limit') AND enabled;

CREATE TABLE alerts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT NOT NULL,
  child_id BIGINT NOT NULL,
  device_id BIGINT,
  rule_id BIGINT,
  type TEXT NOT NULL CHECK (type IN ('daily_limit_exceeded', 'app_limit_exceeded', 'blocked_app_used', 'device_offline')),
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key TEXT,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT alerts_child_parent_fk
    FOREIGN KEY (child_id, parent_id)
    REFERENCES children (id, parent_id)
    ON DELETE CASCADE,
  CONSTRAINT alerts_device_child_fk
    FOREIGN KEY (device_id, child_id)
    REFERENCES devices (id, child_id)
    ON DELETE SET NULL (device_id),
  CONSTRAINT alerts_rule_child_fk
    FOREIGN KEY (rule_id, child_id)
    REFERENCES rules (id, child_id)
    ON DELETE SET NULL (rule_id)
);

CREATE UNIQUE INDEX alerts_dedupe_key_idx ON alerts (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX alerts_parent_read_created_idx ON alerts (parent_id, is_read, created_at DESC, id DESC);
CREATE INDEX alerts_parent_child_read_created_idx ON alerts (parent_id, child_id, is_read, created_at DESC, id DESC);
CREATE INDEX alerts_child_created_idx ON alerts (child_id, created_at DESC);
CREATE INDEX alerts_device_id_idx ON alerts (device_id);
CREATE INDEX alerts_rule_id_idx ON alerts (rule_id);

CREATE TABLE audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  child_id BIGINT REFERENCES children(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('parent', 'child', 'device', 'rule')),
  target_id TEXT,
  action TEXT NOT NULL,
  before JSONB,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_parent_created_idx ON audit_logs (parent_id, created_at DESC, id DESC);
CREATE INDEX audit_logs_child_created_idx ON audit_logs (child_id, created_at DESC);
