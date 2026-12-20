import crypto from 'node:crypto';
import { createPkceChallenge, timingSafeEqualStrings } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { isValidHttpUrl } from '../lib/validation.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';
const ALLOWED_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const UPSTREAM_TIMEOUT_MS = 10_000;
const CLOCK_SKEW_LEEWAY_SEC = 300;
const MAX_JWKS_CACHE_SEC = 3600;
const MIN_JWKS_REFRESH_COOLDOWN_MS = 30_000;

function decodeBase64UrlJson(segment) {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json);
}

function parseJwtParts(idToken) {
  if (typeof idToken !== 'string') {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'ID token không hợp lệ.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Định dạng JWT của Google không hợp lệ.');
  }

  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Không giải mã được Google ID token.');
  }

  if (
    !header ||
    typeof header !== 'object' ||
    Array.isArray(header) ||
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    !header.kid.trim()
  ) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Header hoặc thuật toán ký Google ID token không hợp lệ.');
  }

  return {
    header,
    payload,
    signingInput: Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii'),
    signature: Buffer.from(parts[2], 'base64url'),
  };
}

function compileRsaSigningKeys(keys) {
  const compiled = new Map();
  for (const k of keys) {
    if (
      !k ||
      typeof k !== 'object' ||
      typeof k.kid !== 'string' ||
      !k.kid.trim() ||
      k.kty !== 'RSA' ||
      (k.use && k.use !== 'sig') ||
      (k.alg && k.alg !== 'RS256')
    ) {
      continue;
    }
    try {
      compiled.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
    } catch {
      // Skip malformed JWKs without poisoning valid keys in the same set
    }
  }
  return compiled;
}

function verifyRs256Signature(publicKey, signingInput, signature) {
  try {
    return crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  } catch {
    return false;
  }
}

async function drainResponseBody(res) {
  await res?.body?.cancel?.().catch(() => {});
}

export function validateIdTokenClaims(
  payload,
  { clientId, expectedNonce, nowSeconds = Math.floor(Date.now() / 1000) }
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'ID token payload không hợp lệ.');
  }
  if (!ALLOWED_ISSUERS.has(payload.iss)) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Issuer của Google ID token không hợp lệ.');
  }
  if (typeof clientId !== 'string' || !clientId.trim() || payload.aud !== clientId) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Audience của Google ID token không khớp.');
  }
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Google ID token đã hết hạn.');
  }
  if (!Number.isFinite(payload.iat) || payload.iat > nowSeconds + CLOCK_SKEW_LEEWAY_SEC) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Thời gian phát hành Google ID token không hợp lệ.');
  }
  if (
    payload.nbf !== undefined &&
    (!Number.isFinite(payload.nbf) || payload.nbf > nowSeconds + CLOCK_SKEW_LEEWAY_SEC)
  ) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Google ID token chưa đến thời điểm hiệu lực.');
  }
  if (
    typeof expectedNonce !== 'string' ||
    !expectedNonce ||
    typeof payload.nonce !== 'string' ||
    !timingSafeEqualStrings(payload.nonce, expectedNonce)
  ) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Nonce của Google ID token không khớp.');
  }
  if (payload.email_verified !== true) {
    throw new AppError(401, 'EMAIL_NOT_VERIFIED', 'Tài khoản Google chưa xác minh email.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Thiếu định danh Google sub.');
  }
  if (typeof payload.email !== 'string' || !payload.email.trim()) {
    throw new AppError(401, 'INVALID_ID_TOKEN', 'Thiếu email từ Google ID token.');
  }

  const rawPicture = typeof payload.picture === 'string' ? payload.picture.trim() : '';
  const avatarUrl =
    rawPicture && rawPicture.length <= 500 && isValidHttpUrl(rawPicture) ? rawPicture : null;

  return {
    googleSub: payload.sub.trim(),
    email: payload.email.trim(),
    name:
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : payload.email.trim().split('@')[0],
    avatarUrl,
  };
}

export function createGoogleOAuthClient(
  config,
  {
    fetchImpl = fetch,
    authEndpoint = GOOGLE_AUTH_ENDPOINT,
    tokenEndpoint = GOOGLE_TOKEN_ENDPOINT,
    jwksEndpoint = GOOGLE_JWKS_ENDPOINT,
    timeoutMs = UPSTREAM_TIMEOUT_MS,
  } = {}
) {
  let cachedJwks = null;
  let jwksExpiresAtMs = 0;
  let lastForceRefreshMs = 0;
  let jwksInFlight = null;

  async function fetchUpstream(url, init, errorCode, errorMessage) {
    try {
      return await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AppError(502, errorCode, errorMessage);
    }
  }

  async function parseUpstreamJson(res, errorCode, errorMessage) {
    try {
      return await res.json();
    } catch {
      throw new AppError(502, errorCode, errorMessage);
    }
  }

  async function getJwks(forceRefresh = false) {
    const nowMs = Date.now();
    if (!forceRefresh && cachedJwks && nowMs < jwksExpiresAtMs) {
      return cachedJwks;
    }
    if (forceRefresh && cachedJwks && nowMs - lastForceRefreshMs < MIN_JWKS_REFRESH_COOLDOWN_MS) {
      return cachedJwks;
    }
    if (jwksInFlight) {
      return jwksInFlight;
    }

    jwksInFlight = (async () => {
      const res = await fetchUpstream(
        jwksEndpoint,
        { method: 'GET' },
        'GOOGLE_JWKS_ERROR',
        'Không kết nối được máy chủ khóa xác thực của Google.'
      );
      if (!res.ok) {
        await drainResponseBody(res);
        throw new AppError(502, 'GOOGLE_JWKS_ERROR', 'Không tải được khóa xác thực từ Google.');
      }
      const body = await parseUpstreamJson(
        res,
        'GOOGLE_JWKS_ERROR',
        'Dữ liệu JWKS từ Google không hợp lệ.'
      );
      if (!body || !Array.isArray(body.keys)) {
        throw new AppError(502, 'GOOGLE_JWKS_ERROR', 'Định dạng JWKS của Google không hợp lệ.');
      }
      const compiled = compileRsaSigningKeys(body.keys);
      if (compiled.size === 0) {
        throw new AppError(
          502,
          'GOOGLE_JWKS_ERROR',
          'Không có khóa xác thực RSA hợp lệ từ Google.'
        );
      }
      const cacheControl = res.headers?.get?.('cache-control') || '';
      const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
      const maxAgeSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), MAX_JWKS_CACHE_SEC) : 300;
      const fetchedAtMs = Date.now();
      cachedJwks = compiled;
      jwksExpiresAtMs = fetchedAtMs + maxAgeSec * 1000;
      if (forceRefresh) lastForceRefreshMs = fetchedAtMs;
      return cachedJwks;
    })();

    try {
      return await jwksInFlight;
    } finally {
      jwksInFlight = null;
    }
  }

  function ensureConfigured() {
    if (!config.googleClientId || !config.googleClientSecret || !config.googleRedirectUri) {
      throw new AppError(
        503,
        'OAUTH_NOT_CONFIGURED',
        'Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.'
      );
    }
  }

  function buildAuthorizationUrl({ state, nonce, codeVerifier }) {
    ensureConfigured();
    const url = new URL(authEndpoint);
    url.searchParams.set('client_id', config.googleClientId);
    url.searchParams.set('redirect_uri', config.googleRedirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', createPkceChallenge(codeVerifier));
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
  }

  async function exchangeCodeForIdToken({ code, codeVerifier }) {
    ensureConfigured();
    const params = new URLSearchParams({
      code,
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: config.googleRedirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    });

    const res = await fetchUpstream(
      tokenEndpoint,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      },
      'OAUTH_UPSTREAM_ERROR',
      'Không kết nối được máy chủ token của Google.'
    );

    if (res.status >= 500) {
      await drainResponseBody(res);
      throw new AppError(502, 'OAUTH_UPSTREAM_ERROR', 'Máy chủ OAuth của Google gặp sự cố tạm thời.');
    }
    if (!res.ok) {
      await drainResponseBody(res);
      throw new AppError(401, 'OAUTH_EXCHANGE_FAILED', 'Đổi mã đăng nhập Google thất bại.');
    }

    const tokenBody = await parseUpstreamJson(
      res,
      'OAUTH_UPSTREAM_ERROR',
      'Phản hồi token từ Google không hợp lệ.'
    );
    if (!tokenBody || typeof tokenBody.id_token !== 'string') {
      throw new AppError(401, 'OAUTH_EXCHANGE_FAILED', 'Google không trả về id_token hợp lệ.');
    }
    // Intentionally discard access_token and refresh_token per MVP.md
    return tokenBody.id_token;
  }

  async function verifyIdToken(idToken, { expectedNonce, nowSeconds } = {}) {
    const { header, payload, signingInput, signature } = parseJwtParts(idToken);

    let keys = await getJwks(false);
    let publicKey = keys.get(header.kid);
    if (!publicKey) {
      keys = await getJwks(true);
      publicKey = keys.get(header.kid);
    }
    if (!publicKey) {
      throw new AppError(401, 'INVALID_ID_TOKEN', 'Không tìm thấy khóa ký phù hợp của Google.');
    }

    if (!verifyRs256Signature(publicKey, signingInput, signature)) {
      throw new AppError(401, 'INVALID_ID_TOKEN', 'Chữ ký Google ID token không hợp lệ.');
    }

    return validateIdTokenClaims(payload, {
      clientId: config.googleClientId,
      expectedNonce,
      nowSeconds,
    });
  }

  return {
    buildAuthorizationUrl,
    exchangeCodeForIdToken,
    verifyIdToken,
  };
}
