import { createSession } from '../auth/session.js';
import { withTransaction } from '../db.js';
import { recordAudit } from '../lib/audit.js';
import { generateRandomToken, sha256Hex, timingSafeEqualStrings } from '../lib/crypto.js';
import { normalizeIds } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import { isValidTimeZone } from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import { seedDemoForParentIfNeeded } from './demo-seed.js';

const OAUTH_FLOW_TTL_MINUTES = 10;
const PARENT_COLUMNS =
  'id, google_sub, email, name, avatar_url, timezone, demo_seeded_at, created_at';

export async function startOAuthFlow(db, { googleOAuth }) {
  const state = generateRandomToken(32);
  const nonce = generateRandomToken(24);
  const codeVerifier = generateRandomToken(48);
  const stateHash = sha256Hex(state);

  const authUrl = googleOAuth.buildAuthorizationUrl({
    state,
    nonce,
    codeVerifier,
  });

  await db.query(
    `INSERT INTO oauth_flows (state_hash, nonce, code_verifier, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))`,
    [stateHash, nonce, codeVerifier, OAUTH_FLOW_TTL_MINUTES]
  );

  return { authUrl, stateHash };
}

export async function completeOAuthCallback(
  db,
  { code, state, cookieStateHash, config, googleOAuth }
) {
  const stateHash = sha256Hex(state);

  // Bind callback state to the initiating browser cookie to prevent OAuth Login CSRF
  if (
    typeof cookieStateHash !== 'string' ||
    !cookieStateHash ||
    !timingSafeEqualStrings(cookieStateHash, stateHash)
  ) {
    throw new AppError(
      401,
      'INVALID_OAUTH_STATE',
      'Phiên đăng nhập Google không khớp với trình duyệt khởi tạo.'
    );
  }

  // Atomic single-use pop of OAuth flow state
  const flowRes = await db.query(
    `DELETE FROM oauth_flows
     WHERE state_hash = $1 AND expires_at > now()
     RETURNING nonce, code_verifier`,
    [stateHash]
  );
  const flow = flowRes.rows[0];
  if (!flow) {
    throw new AppError(
      401,
      'INVALID_OAUTH_STATE',
      'Phiên đăng nhập Google không hợp lệ, đã hết hạn hoặc đã được sử dụng.'
    );
  }

  const idToken = await googleOAuth.exchangeCodeForIdToken({
    code,
    codeVerifier: flow.code_verifier,
  });
  const profile = await googleOAuth.verifyIdToken(idToken, {
    expectedNonce: flow.nonce,
  });

  const upsertRes = await db.query(
    `INSERT INTO parents (google_sub, email, name, avatar_url)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_sub) DO UPDATE
     SET email = EXCLUDED.email,
         avatar_url = COALESCE(EXCLUDED.avatar_url, parents.avatar_url),
         updated_at = now()
     RETURNING ${PARENT_COLUMNS}`,
    [profile.googleSub, profile.email, profile.name, profile.avatarUrl]
  );
  const parent = upsertRes.rows[0];

  if (config.demoMode && parent.demo_seeded_at === null) {
    await seedDemoForParentIfNeeded(db, parent.id);
  }

  const session = await createSession(db, parent.id, config);
  return { parent: normalizeIds(parent, ['id']), session };
}

export async function revokeSession(db, sessionId) {
  await db.query(
    'UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
    [sessionId]
  );
}

export async function updateParentProfile(db, { parentId, input }) {
  const trimmedTz = input.timezone !== undefined ? input.timezone.trim() : undefined;
  if (trimmedTz !== undefined && (hasNullByte(input.timezone) || !isValidTimeZone(trimmedTz))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Múi giờ IANA không hợp lệ.', [
      { field: 'timezone', message: 'Múi giờ không hợp lệ' },
    ]);
  }

  const trimmedName = input.name !== undefined ? input.name.trim() : undefined;
  if (trimmedName !== undefined && (!trimmedName || hasNullByte(input.name))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tên hiển thị không hợp lệ.', [
      { field: 'name', message: 'Tên không hợp lệ hoặc chứa ký tự không được phép' },
    ]);
  }

  return withTransaction(db, async (client) => {
    const existingRes = await client.query(
      `SELECT ${PARENT_COLUMNS}
       FROM parents
       WHERE id = $1
       FOR NO KEY UPDATE`,
      [parentId]
    );
    const current = existingRes.rows[0];
    if (!current) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Tài khoản không còn tồn tại.');
    }

    const nextName = trimmedName ?? current.name;
    const nextTimezone = trimmedTz ?? current.timezone;

    const updatedRes = await client.query(
      `UPDATE parents
       SET name = $2,
           timezone = $3,
           updated_at = now()
       WHERE id = $1
       RETURNING ${PARENT_COLUMNS}`,
      [parentId, nextName, nextTimezone]
    );
    const after = updatedRes.rows[0];

    await recordAudit(client, {
      parentId,
      childId: null,
      targetType: 'parent',
      targetId: parentId,
      action: 'parent.updated',
      before: { name: current.name, timezone: current.timezone },
      after: { name: after.name, timezone: after.timezone },
    });

    return normalizeIds(after, ['id']);
  });
}

export async function deleteParentAccount(db, parentId) {
  await db.query('DELETE FROM parents WHERE id = $1', [parentId]);
}
