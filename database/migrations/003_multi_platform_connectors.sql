-- KidsGuard Phase 3 Schema: Multi-Platform Device Support & External Connectors
-- Expands devices.platform & audit_logs.target_type CHECK constraints and adds
-- platform_connectors + connector_deliveries with tenant-safe composite FKs.

ALTER TABLE devices
  DROP CONSTRAINT IF EXISTS devices_platform_check,
  ADD CONSTRAINT devices_platform_check
    CHECK (platform IN ('android', 'ios', 'windows', 'macos', 'linux', 'web', 'router', 'mock'));

ALTER TABLE audit_logs
  DROP CONSTRAINT IF EXISTS audit_logs_target_type_check,
  ADD CONSTRAINT audit_logs_target_type_check
    CHECK (target_type IN ('parent', 'child', 'device', 'rule', 'connector'));

CREATE TABLE platform_connectors (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  child_id BIGINT,
  type TEXT NOT NULL CHECK (type IN ('telegram', 'discord', 'webhook', 'nextdns', 'adguard_home')),
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  config JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  secret_encrypted TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error', 'disabled')),
  last_tested_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT platform_connectors_id_parent_unique UNIQUE (id, parent_id),
  CONSTRAINT platform_connectors_child_parent_fk
    FOREIGN KEY (child_id, parent_id)
    REFERENCES children (id, parent_id)
    ON DELETE SET NULL (child_id)
);

CREATE INDEX platform_connectors_parent_created_idx
  ON platform_connectors (parent_id, created_at DESC, id DESC);
CREATE INDEX platform_connectors_parent_type_enabled_idx
  ON platform_connectors (parent_id, type)
  WHERE enabled = true;
CREATE INDEX platform_connectors_child_id_idx
  ON platform_connectors (child_id)
  WHERE child_id IS NOT NULL;

CREATE TABLE connector_deliveries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connector_id BIGINT NOT NULL,
  parent_id BIGINT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outbound_alert', 'inbound_sync', 'test')),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  http_status INT,
  latency_ms INT CHECK (latency_ms >= 0),
  summary TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT connector_deliveries_connector_parent_fk
    FOREIGN KEY (connector_id, parent_id)
    REFERENCES platform_connectors (id, parent_id)
    ON DELETE CASCADE
);

CREATE INDEX connector_deliveries_connector_created_idx
  ON connector_deliveries (connector_id, created_at DESC, id DESC);
CREATE INDEX connector_deliveries_created_at_idx
  ON connector_deliveries (created_at);
