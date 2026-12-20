import {
  deriveCsrfToken,
  generateRandomToken,
  sha256Hex,
  timingSafeEqualStrings,
} from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';

export const SESSION_COOKIE_NAME = 'kds_session';
export const OAUTH_STATE_COOKIE_NAME = 'kds_oauth_state';

const SECONDS_PER_DAY = 24 * 60 * 60;
const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const LAST_SEEN_THROTTLE_MINUTES = 5;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isSecureCookie(config) {
  return config.isProduction || config.appOrigin.startsWith('https://');
}

function buildCookieOptions(config, path, maxAge) {
  const opts = {
    httpOnly: true,
    sameSite: 'lax',
    path,
    secure: isSecureCookie(config),
  };
  if (maxAge !== undefined) {
    opts.maxAge = maxAge;
  }
  return opts;
}

export function setSessionCookie(reply, rawToken, config) {
  reply.setCookie(
    SESSION_COOKIE_NAME,
    rawToken,
    buildCookieOptions(config, '/', config.sessionTtlDays * SECONDS_PER_DAY)
  );
}

export function clearSessionCookie(reply, config) {
  reply.clearCookie(SESSION_COOKIE_NAME, buildCookieOptions(config, '/'));
}

export function setOAuthStateCookie(reply, stateHash, config) {
  reply.setCookie(
    OAUTH_STATE_COOKIE_NAME,
    stateHash,
    buildCookieOptions(config, '/api/auth/google/callback', OAUTH_STATE_TTL_SECONDS)
  );
}

export function clearOAuthStateCookie(reply, config) {
  reply.clearCookie(OAUTH_STATE_COOKIE_NAME, buildCookieOptions(config, '/api/auth/google/callback'));
}

export async function createSession(dbClient, parentId, config) {
  const rawToken = generateRandomToken(32); // 256-bit CSPRNG
  const tokenHash = sha256Hex(rawToken);

  // Compute expires_at using PostgreSQL clock so creation and expiry checks stay consistent
  const res = await dbClient.query(
    `INSERT INTO sessions (token_hash, parent_id, expires_at, last_seen_at)
     VALUES ($1, $2, now() + make_interval(days => $3::int), now())
     RETURNING id, expires_at`,
    [tokenHash, parentId, config.sessionTtlDays]
  );

  return {
    id: String(res.rows[0].id),
    rawToken,
    tokenHash,
    expiresAt: res.rows[0].expires_at,
  };
}

function extractRequestOrigin(headers) {
  if (typeof headers.origin === 'string' && headers.origin.trim()) {
    try {
      return new URL(headers.origin.trim()).origin;
    } catch {
      return null;
    }
  }
  if (typeof headers.referer === 'string' && headers.referer.trim()) {
    try {
      return new URL(headers.referer.trim()).origin;
    } catch {
      return null;
    }
  }
  return null;
}

async function loadActiveSession(db, tokenHash) {
  const result = await db.query(
    `WITH sess AS (
       SELECT s.id AS session_id,
              s.token_hash,
              s.expires_at,
              (s.last_seen_at IS NULL
                OR s.last_seen_at <= now() - make_interval(mins => $2::int)) AS needs_last_seen_update,
              p.id AS parent_id,
              p.google_sub,
              p.email,
              p.name,
              p.avatar_url,
              p.timezone,
              p.demo_seeded_at,
              p.created_at
       FROM sessions s
       JOIN parents p ON p.id = s.parent_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
     ),
     touched AS (
       UPDATE sessions
       SET last_seen_at = now()
       WHERE id = (SELECT session_id FROM sess WHERE needs_last_seen_update)
         AND (
           last_seen_at IS NULL
           OR last_seen_at <= now() - make_interval(mins => $2::int)
         )
     )
     SELECT session_id, token_hash, expires_at, parent_id, google_sub,
            email, name, avatar_url, timezone, demo_seeded_at, created_at
     FROM sess`,
    [tokenHash, LAST_SEEN_THROTTLE_MINUTES]
  );
  return result.rows[0] || null;
}

export function createAuthGuards({ db, config }) {
  async function requireAuth(request) {
    const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken || typeof rawToken !== 'string') {
      throw new AppError(401, 'UNAUTHENTICATED', 'Vui lòng đăng nhập để tiếp tục.');
    }

    const tokenHash = sha256Hex(rawToken);
    const row = await loadActiveSession(db, tokenHash);
    if (!row) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
    }

    request.auth = {
      sessionId: String(row.session_id),
      tokenHash: row.token_hash,
      csrfToken: deriveCsrfToken(config.csrfSecret, row.token_hash),
      parent: {
        id: String(row.parent_id),
        google_sub: row.google_sub,
        email: row.email,
        name: row.name,
        avatar_url: row.avatar_url,
        timezone: row.timezone,
        demo_seeded_at: row.demo_seeded_at,
        created_at: row.created_at,
      },
    };
  }

  async function requireCsrf(request) {
    if (!MUTATING_METHODS.has(request.method)) return;

    const reqOrigin = extractRequestOrigin(request.headers);
    if (!reqOrigin || reqOrigin !== config.appOrigin) {
      throw new AppError(403, 'FORBIDDEN_ORIGIN', 'Origin/Referer không hợp lệ.');
    }

    const headerToken = request.headers['x-csrf-token'];
    const expected = request.auth?.csrfToken;
    if (
      typeof headerToken !== 'string' ||
      !expected ||
      !timingSafeEqualStrings(headerToken, expected)
    ) {
      throw new AppError(403, 'INVALID_CSRF_TOKEN', 'CSRF token không hợp lệ hoặc bị thiếu.');
    }
  }

  async function requireAuthenticatedMutation(request) {
    await requireAuth(request);
    await requireCsrf(request);
  }

  return {
    requireAuth,
    requireAuthenticatedMutation,
  };
}
