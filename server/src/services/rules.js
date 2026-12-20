import { withTransaction } from '../db.js';
import { recordAudit } from '../lib/audit.js';
import { normalizeIds, requireOwnedChild } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import { formatDateInTimeZone } from '../lib/timezone.js';
import { validateAndNormalizeRulePayload } from '../schemas/rules.js';
import {
  evaluateAndPersistAlertsForChildDate,
  isEvaluableRuleType,
} from './rule-evaluator.js';

const RULE_COLUMNS =
  'id, child_id, type, target_package, config, enabled, updated_by, created_at, updated_at';

function formatRuleRow(row) {
  return normalizeIds(row, ['id', 'child_id', 'updated_by']);
}

function toRuleAuditSnapshot(row) {
  return {
    id: String(row.id),
    child_id: String(row.child_id),
    type: row.type,
    target_package: row.target_package,
    config: row.config,
    enabled: row.enabled,
  };
}

export async function listRules(pool, { parentId, childId }) {
  if (childId) {
    const res = await pool.query(
      `SELECT r.id, r.child_id, c.display_name AS child_name, c.is_demo AS child_is_demo,
              r.type, r.target_package, r.config, r.enabled, r.updated_by,
              r.created_at, r.updated_at
       FROM children c
       LEFT JOIN rules r ON r.child_id = c.id
       WHERE c.parent_id = $1 AND c.id = $2
       ORDER BY r.created_at ASC, r.id ASC`,
      [parentId, childId]
    );
    if (res.rows.length === 0) {
      throw new AppError(404, 'CHILD_NOT_FOUND', 'Không tìm thấy hồ sơ trẻ.');
    }
    if (res.rows[0].id === null) {
      return [];
    }
    return res.rows.map(formatRuleRow);
  }

  const res = await pool.query(
    `SELECT r.id, r.child_id, c.display_name AS child_name, c.is_demo AS child_is_demo,
            r.type, r.target_package, r.config, r.enabled, r.updated_by,
            r.created_at, r.updated_at
     FROM rules r
     JOIN children c ON c.id = r.child_id
     WHERE c.parent_id = $1
     ORDER BY c.is_demo ASC, r.child_id ASC, r.created_at ASC, r.id ASC`,
    [parentId]
  );

  return res.rows.map(formatRuleRow);
}

export async function createRule(pool, { parentId, parentTimezone, input }) {
  const normalized = validateAndNormalizeRulePayload({
    type: input.type,
    target_package: input.target_package,
    config: input.config,
  });
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : true;

  return withTransaction(pool, async (client) => {
    const child = await requireOwnedChild(client, {
      parentId,
      childId: input.child_id,
      preset: 'summary',
    });

    const res = await client.query(
      `INSERT INTO rules (child_id, type, target_package, config, enabled, updated_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       RETURNING ${RULE_COLUMNS}`,
      [
        child.id,
        input.type,
        normalized.target_package,
        JSON.stringify(normalized.config),
        enabled,
        parentId,
      ]
    );

    const rule = res.rows[0];
    await recordAudit(client, {
      parentId,
      childId: child.id,
      targetType: 'rule',
      targetId: rule.id,
      action: 'rule.created',
      before: null,
      after: toRuleAuditSnapshot(rule),
    });

    if (rule.enabled && isEvaluableRuleType(rule.type)) {
      const today = formatDateInTimeZone(new Date(), child.timezone || parentTimezone);
      await evaluateAndPersistAlertsForChildDate(client, {
        parentId,
        childId: child.id,
        date: today,
        source: child.primary_source,
        child,
        rules: [rule],
        targetPackage: rule.target_package,
      });
    }

    return formatRuleRow(rule);
  });
}

export async function updateRule(pool, { parentId, parentTimezone, ruleId, input }) {
  return withTransaction(pool, async (client) => {
    const existingRes = await client.query(
      `SELECT r.id, r.child_id, r.type, r.target_package, r.config, r.enabled,
              r.updated_by, r.created_at, r.updated_at,
              c.display_name AS child_display_name, c.status AS child_status,
              c.timezone AS child_timezone, c.primary_source AS child_primary_source
       FROM rules r
       JOIN children c ON c.id = r.child_id
       WHERE r.id = $1 AND c.parent_id = $2
       FOR UPDATE OF r`,
      [ruleId, parentId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'RULE_NOT_FOUND', 'Không tìm thấy quy tắc.');
    }

    const nextEnabled = input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled;
    let updatedRes;

    if (input.config !== undefined) {
      const merged = validateAndNormalizeRulePayload({
        type: existing.type,
        target_package: existing.target_package,
        config: input.config,
      });
      updatedRes = await client.query(
        `UPDATE rules
         SET config = $2::jsonb,
             enabled = $3,
             updated_by = $4,
             updated_at = now()
         WHERE id = $1
         RETURNING ${RULE_COLUMNS}`,
        [existing.id, JSON.stringify(merged.config), nextEnabled, parentId]
      );
    } else {
      updatedRes = await client.query(
        `UPDATE rules
         SET enabled = $2,
             updated_by = $3,
             updated_at = now()
         WHERE id = $1
         RETURNING ${RULE_COLUMNS}`,
        [existing.id, nextEnabled, parentId]
      );
    }
    const after = updatedRes.rows[0];

    await recordAudit(client, {
      parentId,
      childId: after.child_id,
      targetType: 'rule',
      targetId: after.id,
      action: 'rule.updated',
      before: toRuleAuditSnapshot(existing),
      after: toRuleAuditSnapshot(after),
    });

    if (after.enabled && isEvaluableRuleType(after.type)) {
      const today = formatDateInTimeZone(new Date(), existing.child_timezone || parentTimezone);
      await evaluateAndPersistAlertsForChildDate(client, {
        parentId,
        childId: after.child_id,
        date: today,
        source: existing.child_primary_source,
        child: {
          id: after.child_id,
          parent_id: parentId,
          display_name: existing.child_display_name,
          primary_source: existing.child_primary_source,
          status: existing.child_status,
        },
        rules: [after],
        targetPackage: after.target_package,
      });
    }

    return formatRuleRow(after);
  });
}

export async function deleteRule(pool, { parentId, ruleId }) {
  return withTransaction(pool, async (client) => {
    const deletedRes = await client.query(
      `DELETE FROM rules r
       USING children c
       WHERE r.id = $1 AND c.id = r.child_id AND c.parent_id = $2
       RETURNING r.id, r.child_id, r.type, r.target_package, r.config, r.enabled`,
      [ruleId, parentId]
    );
    const deleted = deletedRes.rows[0];
    if (!deleted) {
      throw new AppError(404, 'RULE_NOT_FOUND', 'Không tìm thấy quy tắc.');
    }

    await recordAudit(client, {
      parentId,
      childId: deleted.child_id,
      targetType: 'rule',
      targetId: deleted.id,
      action: 'rule.deleted',
      before: toRuleAuditSnapshot(deleted),
      after: null,
    });
  });
}
