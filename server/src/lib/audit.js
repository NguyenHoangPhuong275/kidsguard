const SENSITIVE_KEY_PATTERN =
  /(token|cookie|secret|password|hash|authorization|encrypted|code[-_]?verifier|nonce|csrf|session|credential|api[-_]?key|private[-_]?key|encryption[-_]?key)/i;

export const REDACTED_MARKER = Object.freeze({ redacted: true });

export function sanitizeAuditPayload(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return String(value);
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return '[REDACTED]';
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditPayload(item));
  }
  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = sanitizeAuditPayload(v);
      }
    }
    return clean;
  }
  return value;
}

export async function recordAudit(
  dbClient,
  { parentId, childId = null, targetType, targetId = null, action, before = null, after = null }
) {
  const cleanBefore = before === null ? null : sanitizeAuditPayload(before);
  const cleanAfter = after === null ? null : sanitizeAuditPayload(after);

  await dbClient.query(
    `INSERT INTO audit_logs (parent_id, child_id, target_type, target_id, action, before, after)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      parentId,
      childId,
      targetType,
      targetId === null || targetId === undefined ? null : String(targetId),
      action,
      cleanBefore === null ? null : JSON.stringify(cleanBefore),
      cleanAfter === null ? null : JSON.stringify(cleanAfter),
    ]
  );
}

/**
 * Redacts child PII in audit_logs inside the deletion transaction BEFORE the
 * child row is deleted (and before ON DELETE SET NULL clears audit_logs.child_id).
 */
export async function redactChildrenAuditLogs(dbClient, parentId, childIds) {
  if (!Array.isArray(childIds) || childIds.length === 0) return;
  const markerJson = JSON.stringify(REDACTED_MARKER);
  await dbClient.query(
    `UPDATE audit_logs
     SET before = CASE WHEN before IS NOT NULL THEN $3::jsonb ELSE NULL END,
         after  = CASE WHEN after  IS NOT NULL THEN $3::jsonb ELSE NULL END
     WHERE parent_id = $1 AND child_id = ANY($2::bigint[])`,
    [parentId, childIds, markerJson]
  );
}

export async function redactChildAuditLogs(dbClient, parentId, childId) {
  return redactChildrenAuditLogs(dbClient, parentId, [childId]);
}
