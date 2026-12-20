import { buildDemoSeedDataset } from '../connectors/mock.js';
import { withTransaction } from '../db.js';
import { recordAudit, redactChildrenAuditLogs } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { formatDateInTimeZone } from '../lib/timezone.js';
import { evaluateRulesForDate, insertAlertsBatch } from './rule-evaluator.js';

async function insertDemoUsageBatch(client, { childId, deviceId, usageRows }) {
  if (!usageRows.length) return;
  await client.query(
    `INSERT INTO app_usage_daily (
       child_id, device_id, date, package_name, app_name,
       foreground_seconds, launch_count, source, reported_at
     )
     SELECT $1, $2, d, pkg, app, sec, lc, 'mock', now()
     FROM unnest($3::date[], $4::text[], $5::text[], $6::bigint[], $7::int[])
       AS t(d, pkg, app, sec, lc)
     ON CONFLICT (child_id, device_id, date, package_name, source) DO NOTHING`,
    [
      childId,
      deviceId,
      usageRows.map((u) => u.date),
      usageRows.map((u) => u.package_name),
      usageRows.map((u) => u.app_name),
      usageRows.map((u) => u.foreground_seconds),
      usageRows.map((u) => u.launch_count),
    ]
  );
}

async function insertDemoRulesBatch(client, { childId, parentId, rules }) {
  if (!rules.length) return [];
  const res = await client.query(
    `INSERT INTO rules (child_id, type, target_package, config, enabled, updated_by)
     SELECT $1, t, pkg, cfg, en, $2
     FROM unnest($3::text[], $4::text[], $5::jsonb[], $6::boolean[])
       AS r(t, pkg, cfg, en)
     RETURNING id, child_id, type, target_package, config, enabled`,
    [
      childId,
      parentId,
      rules.map((r) => r.type),
      rules.map((r) => r.target_package),
      rules.map((r) => JSON.stringify(r.config)),
      rules.map((r) => r.enabled),
    ]
  );
  return res.rows;
}

async function seedDemoChild(client, { parent, item, todayDateStr }) {
  const childRes = await client.query(
    `INSERT INTO children (
       parent_id, display_name, google_email, birth_year, timezone,
       primary_source, primary_source_locked, is_demo, status
     )
     VALUES ($1, $2, $3, $4, $5, 'mock', false, true, 'active')
     ON CONFLICT (parent_id, display_name) WHERE is_demo = true DO NOTHING
     RETURNING id, parent_id, display_name`,
    [parent.id, item.display_name, item.google_email, item.birth_year, parent.timezone]
  );
  const child = childRes.rows[0];
  if (!child) return { created: false, alerts: [] };

  const deviceRes = await client.query(
    `INSERT INTO devices (
       child_id, name, platform, os_version, agent_version,
       battery_level, is_charging, is_demo, status, last_seen_at
     )
     VALUES ($1, $2, 'mock', 'Android 14 (Demo)', 'mock-1.0', 82, false, true, 'active', now())
     RETURNING id`,
    [child.id, item.device_name]
  );
  const deviceId = deviceRes.rows[0].id;

  await insertDemoUsageBatch(client, {
    childId: child.id,
    deviceId,
    usageRows: item.usageRows,
  });
  const insertedRules = await insertDemoRulesBatch(client, {
    childId: child.id,
    parentId: parent.id,
    rules: item.rules,
  });

  const todayUsageRows = [];
  for (const u of item.usageRows) {
    if (u.date === todayDateStr) {
      todayUsageRows.push({
        device_id: deviceId,
        package_name: u.package_name,
        app_name: u.app_name,
        foreground_seconds: u.foreground_seconds,
      });
    }
  }

  const alerts = evaluateRulesForDate({
    child,
    rules: insertedRules,
    usageRows: todayUsageRows,
    date: todayDateStr,
  });

  return { created: true, alerts };
}

export async function seedDemoForParentIfNeeded(pool, parentId, { force = false } = {}) {
  return withTransaction(pool, async (client) => {
    const parentRes = await client.query(
      `SELECT id, timezone, demo_seeded_at
       FROM parents
       WHERE id = $1
       FOR NO KEY UPDATE`,
      [parentId]
    );
    const parent = parentRes.rows[0];
    if (!parent) {
      throw new AppError(404, 'PARENT_NOT_FOUND', 'Không tìm thấy tài khoản phụ huynh.');
    }
    if (!force && parent.demo_seeded_at !== null) {
      return { seeded: false, childrenCreated: 0 };
    }

    const todayDateStr = formatDateInTimeZone(new Date(), parent.timezone);
    const dataset = buildDemoSeedDataset(todayDateStr, 14);
    let childrenCreated = 0;
    const allAlerts = [];

    for (const item of dataset) {
      const result = await seedDemoChild(client, { parent, item, todayDateStr });
      if (result.created) {
        childrenCreated += 1;
        allAlerts.push(...result.alerts);
      }
    }

    await insertAlertsBatch(client, allAlerts);

    await client.query(
      `UPDATE parents
       SET demo_seeded_at = COALESCE(demo_seeded_at, now()),
           updated_at = now()
       WHERE id = $1`,
      [parent.id]
    );

    return { seeded: true, childrenCreated };
  });
}

export async function deleteDemoDataForParent(pool, { parentId }) {
  return withTransaction(pool, async (client) => {
    // Lock parent row (non-key) to serialize strictly against concurrent seedDemoForParentIfNeeded without blocking FOR KEY SHARE FKs
    const parentRes = await client.query(
      'SELECT id FROM parents WHERE id = $1 FOR NO KEY UPDATE',
      [parentId]
    );
    if (!parentRes.rows[0]) {
      throw new AppError(404, 'PARENT_NOT_FOUND', 'Không tìm thấy tài khoản phụ huynh.');
    }

    const demoChildrenRes = await client.query(
      `SELECT id FROM children WHERE parent_id = $1 AND is_demo = true FOR UPDATE`,
      [parentId]
    );
    const deletedIds = demoChildrenRes.rows.map((r) => String(r.id));

    if (deletedIds.length > 0) {
      await redactChildrenAuditLogs(client, parentId, deletedIds);
      await client.query(
        'DELETE FROM children WHERE parent_id = $1 AND id = ANY($2::bigint[])',
        [parentId, deletedIds]
      );
    }

    await recordAudit(client, {
      parentId,
      childId: null,
      targetType: 'parent',
      targetId: parentId,
      action: 'parent.demo_data_deleted',
      before: { demo_children_count: deletedIds.length },
      after: { demo_children_count: 0 },
    });

    return { deleted_children_count: deletedIds.length };
  });
}
