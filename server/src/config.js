import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasNullByte } from './lib/validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV_PATH = path.resolve(__dirname, '../../.env');
const UNSIGNED_INT_RE = /^\d+$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const NAMED_PROXY_SUBNETS = new Set(['loopback', 'linklocal', 'uniquelocal']);
const IPV4_MAPPED_PREFIX_GROUPS = [0, 0, 0, 0, 0, 0xffff, 0, 0];
const EXAMPLE_SECRET_PLACEHOLDER = 'replace-with-at-least-32-random-bytes-hex-or-base64';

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
  if (hasNullByte(rawUrl)) {
    throw new Error(`${name} must not contain NUL bytes`);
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

function parseIpv6ToGroups(ip) {
  let addr = ip.toLowerCase();
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.includes('.')) {
    const v4Part = addr.slice(lastColon + 1);
    const octets = v4Part.split('.').map((o) => Number.parseInt(o, 10));
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) {
    return null;
  }

  const rawGroups = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (rawGroups.length !== 8) return null;
  const groups = new Array(8);
  for (let i = 0; i < 8; i += 1) {
    const val = Number.parseInt(rawGroups[i], 16);
    if (!Number.isInteger(val) || val < 0 || val > 0xffff) return null;
    groups[i] = val;
  }
  return groups;
}

function isWildcardCidr(ipPart, ipVersion, prefix) {
  if (prefix === 0) return true;
  if (ipVersion === 6 && prefix <= 96) {
    const groups = parseIpv6ToGroups(ipPart);
    if (!groups) return true;
    for (let bit = 0; bit < prefix; bit += 1) {
      const groupIdx = bit >> 4;
      const shift = 15 - (bit & 15);
      const a = (groups[groupIdx] >> shift) & 1;
      const b = (IPV4_MAPPED_PREFIX_GROUPS[groupIdx] >> shift) & 1;
      if (a !== b) return false;
    }
    return true;
  }
  return false;
}

function validateTrustProxyToken(token) {
  const lower = token.toLowerCase();
  if (NAMED_PROXY_SUBNETS.has(lower)) {
    return lower;
  }
  if (token.includes('/')) {
    const segments = token.split('/');
    if (segments.length !== 2) {
      throw new Error(`TRUST_PROXY contains invalid CIDR "${token}"`);
    }
    const [ipPart, prefixPart] = segments;
    const ipVersion = net.isIP(ipPart);
    if (ipVersion === 0 || !UNSIGNED_INT_RE.test(prefixPart)) {
      throw new Error(`TRUST_PROXY contains invalid CIDR "${token}"`);
    }
    const prefix = Number.parseInt(prefixPart, 10);
    const maxPrefix = ipVersion === 4 ? 32 : 128;
    if (prefix < 0 || prefix > maxPrefix) {
      throw new Error(`TRUST_PROXY contains out-of-range CIDR prefix "${token}"`);
    }
    if (isWildcardCidr(ipPart, ipVersion, prefix)) {
      throw new Error(
        `TRUST_PROXY wildcard CIDR "${token}" is forbidden; specify trusted proxy subnets (e.g. "loopback, uniquelocal")`
      );
    }
    return token;
  }
  if (net.isIP(token) !== 0) {
    return token;
  }
  throw new Error(
    `TRUST_PROXY contains invalid token "${token}"; use loopback, linklocal, uniquelocal, or valid IP/CIDR`
  );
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
  if (UNSIGNED_INT_RE.test(trimmed)) {
    if (isProduction) {
      throw new Error(
        'TRUST_PROXY numeric hop counts are forbidden in production; specify trusted proxy subnets (e.g. "loopback, uniquelocal")'
      );
    }
    const hops = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(hops) || hops < 1) {
      throw new Error(`TRUST_PROXY hop count must be a positive integer (got "${trimmed}")`);
    }
    return hops;
  }
  // Comma-separated named subnets or CIDRs/IPs (e.g., "loopback, uniquelocal")
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  return parts.map(validateTrustProxyToken).join(', ');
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

  if (isProduction && redirectUrl.origin !== appOrigin) {
    throw new Error(
      `GOOGLE_REDIRECT_URI origin (${redirectUrl.origin}) must match APP_ORIGIN (${appOrigin}) in production`
    );
  }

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
  if (hasNullByte(databaseUrl)) {
    throw new Error('DATABASE_URL must not contain NUL bytes');
  }

  const csrfSecret = (env.CSRF_SECRET || '').trim();
  if (hasNullByte(csrfSecret) || Buffer.byteLength(csrfSecret, 'utf8') < 32) {
    throw new Error('CSRF_SECRET is required and must be at least 32 bytes');
  }
  if (isProduction && csrfSecret === EXAMPLE_SECRET_PLACEHOLDER) {
    throw new Error('CSRF_SECRET must not use the .env.example placeholder in production');
  }

  const rawConnectorKey = (env.CONNECTOR_ENCRYPTION_KEY || '').trim();
  if (rawConnectorKey) {
    if (hasNullByte(rawConnectorKey) || Buffer.byteLength(rawConnectorKey, 'utf8') < 32) {
      throw new Error('CONNECTOR_ENCRYPTION_KEY must be at least 32 bytes when set');
    }
    if (isProduction && rawConnectorKey === EXAMPLE_SECRET_PLACEHOLDER) {
      throw new Error(
        'CONNECTOR_ENCRYPTION_KEY must not use the .env.example placeholder in production'
      );
    }
  }
  const connectorEncryptionKey = rawConnectorKey || csrfSecret;
  const allowPrivateConnectors = parseBool(
    'ALLOW_PRIVATE_CONNECTORS',
    env.ALLOW_PRIVATE_CONNECTORS,
    false
  );
  const connectorSyncIntervalMinutes = parseIntInRange(
    'CONNECTOR_SYNC_INTERVAL_MINUTES',
    env.CONNECTOR_SYNC_INTERVAL_MINUTES,
    60,
    5,
    1440
  );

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
    connectorEncryptionKey,
    allowPrivateConnectors,
    connectorSyncIntervalMinutes,
    sessionTtlDays,
    retentionUsageDays,
    demoMode,
  });
}
