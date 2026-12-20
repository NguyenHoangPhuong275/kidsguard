import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV_PATH = path.resolve(__dirname, '../../.env');
const UNSIGNED_INT_RE = /^\d+$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

function parseBool(name, value, defaultValue) {
  if (value === undefined || value === '') return defaultValue;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`${name} must be a valid boolean (got "${value}")`);
}

function parseIntInRange(name, value, defaultValue, min, max) {
  if (value === undefined || value === '') return defaultValue;
  const trimmed = String(value).trim();
  if (!UNSIGNED_INT_RE.test(trimmed)) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return num;
}

function parseHttpUrl(name, rawUrl, { requireHttps = false } = {}) {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error(`${name} is required`);
  }
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${name} must use http or https protocol`);
  }
  if (requireHttps && url.protocol !== 'https:' && !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`${name} must use https in production`);
  }
  return url;
}

function parseTrustProxy(rawValue, isProduction) {
  if (rawValue === undefined || String(rawValue).trim() === '') return false;
  const trimmed = String(rawValue).trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0') return false;
  if (lower === 'true' || lower === '1') {
    if (isProduction) {
      throw new Error(
        'TRUST_PROXY=true is forbidden in production; specify trusted proxy subnets (e.g. "loopback, uniquelocal")'
      );
    }
    return true;
  }
  // Comma-separated named subnets or CIDRs/IPs (e.g., "loopback, uniquelocal")
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  return parts.join(', ');
}

function parseGoogleConfig(env, { isProduction, appOrigin }) {
  const googleClientId = (env.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const rawRedirect = (
    env.GOOGLE_REDIRECT_URI || `${appOrigin}/api/auth/google/callback`
  ).trim();

  const redirectUrl = parseHttpUrl('GOOGLE_REDIRECT_URI', rawRedirect, {
    requireHttps: isProduction,
  });

  if (isProduction && (!googleClientId || !googleClientSecret)) {
    throw new Error(
      'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI are required in production'
    );
  }

  return {
    googleClientId,
    googleClientSecret,
    googleRedirectUri: redirectUrl.toString(),
  };
}

export function loadConfig(envInput, options = {}) {
  const { loadDotEnv = envInput === undefined } = options;
  const fileEnv = loadDotEnv ? parseEnvFile(ROOT_ENV_PATH) : {};
  const env = { ...fileEnv, ...(envInput ?? process.env) };

  const nodeEnv = (env.NODE_ENV || 'development').trim();
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    throw new Error('NODE_ENV must be development, test, or production');
  }
  const isProduction = nodeEnv === 'production';

  const port = parseIntInRange('PORT', env.PORT, 3000, 1, 65535);
  const appOriginUrl = parseHttpUrl('APP_ORIGIN', env.APP_ORIGIN || 'http://localhost:5173', {
    requireHttps: isProduction,
  });
  const appOrigin = appOriginUrl.origin;
  const trustProxy = parseTrustProxy(env.TRUST_PROXY, isProduction);
  const demoMode = parseBool('DEMO_MODE', env.DEMO_MODE, !isProduction);

  // Fail-fast: never allow DEMO_MODE in production
  if (isProduction && demoMode) {
    throw new Error('DEMO_MODE=true is forbidden when NODE_ENV=production');
  }

  const databaseUrl = (env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const csrfSecret = (env.CSRF_SECRET || '').trim();
  if (Buffer.byteLength(csrfSecret, 'utf8') < 32) {
    throw new Error('CSRF_SECRET is required and must be at least 32 bytes');
  }

  const sessionTtlDays = parseIntInRange('SESSION_TTL_DAYS', env.SESSION_TTL_DAYS, 7, 1, 90);
  const retentionUsageDays = parseIntInRange(
    'RETENTION_USAGE_DAYS',
    env.RETENTION_USAGE_DAYS,
    180,
    30,
    730
  );

  const google = parseGoogleConfig(env, { isProduction, appOrigin });

  return Object.freeze({
    nodeEnv,
    isProduction,
    port,
    appOrigin,
    trustProxy,
    databaseUrl,
    ...google,
    csrfSecret,
    sessionTtlDays,
    retentionUsageDays,
    demoMode,
  });
}
