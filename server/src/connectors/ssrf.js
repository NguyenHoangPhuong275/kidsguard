import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { AppError } from '../lib/errors.js';
import { hasNullByte } from '../lib/validation.js';

export const DEFAULT_CONNECTOR_TIMEOUT_MS = 8_000;
const MAX_URL_LENGTH = 2048;
const MAX_RESPONSE_BYTES = 256 * 1024;

const ALWAYS_BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const PRIVATE_ONLY_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
]);

function stripBrackets(hostname) {
  if (typeof hostname !== 'string') return '';
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (lower.startsWith('[') && lower.endsWith(']')) {
    return lower.slice(1, -1);
  }
  return lower;
}

function parseIpv4Octets(ip) {
  if (net.isIP(ip) !== 4) return null;
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return parts;
}

function parseIpv6Groups(rawIp) {
  if (typeof rawIp !== 'string') return null;
  const noZone = rawIp.split('%')[0].toLowerCase();
  if (net.isIP(noZone) !== 6) return null;

  let addr = noZone;
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.includes('.')) {
    const v4Part = addr.slice(lastColon + 1);
    const octets = parseIpv4Octets(v4Part);
    if (!octets) return null;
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

function groupsToIpv4(hiGroup, loGroup) {
  return `${(hiGroup >> 8) & 0xff}.${hiGroup & 0xff}.${(loGroup >> 8) & 0xff}.${loGroup & 0xff}`;
}

function extractEmbeddedIpv4(groups) {
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return groupsToIpv4(groups[6], groups[7]);
  }
  // ::ffff:0:0:0/96 (IPv4-translated RFC 2765)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0xffff &&
    groups[5] === 0
  ) {
    return groupsToIpv4(groups[6], groups[7]);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    return groupsToIpv4(groups[6], groups[7]);
  }
  // 64:ff9b:1::/48 (RFC 8215 local-use NAT64 with /96 embedded IPv4)
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0x0001 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    return groupsToIpv4(groups[6], groups[7]);
  }
  // 2001:0000::/32 (Teredo RFC 4380 — client IPv4 XORed with 0xffff in groups 6-7)
  if (groups[0] === 0x2001 && groups[1] === 0x0000) {
    return groupsToIpv4(groups[6] ^ 0xffff, groups[7] ^ 0xffff);
  }
  // 2002::/16 (6to4)
  if (groups[0] === 0x2002) {
    return groupsToIpv4(groups[1], groups[2]);
  }
  // ::/96 deprecated IPv4-compatible (excluding :: and ::1)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    (groups[6] !== 0 || groups[7] > 1)
  ) {
    return groupsToIpv4(groups[6], groups[7]);
  }
  return null;
}

export function isMetadataOrLinkLocalIp(rawIp) {
  const bare = stripBrackets(rawIp).split('%')[0];
  const v4 = parseIpv4Octets(bare);
  if (v4) {
    const [a, b] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
    if (a >= 224) return true; // multicast / reserved / broadcast
    return false;
  }

  const g = parseIpv6Groups(bare);
  if (g) {
    const embedded = extractEmbeddedIpv4(g);
    if (embedded) return isMetadataOrLinkLocalIp(embedded);
    // :: unspecified
    if (g.every((n) => n === 0)) return true;
    // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    // ff00::/8 multicast
    if ((g[0] & 0xff00) === 0xff00) return true;
    // AWS IPv6 IMDS fd00:ec2::254
    if (
      g[0] === 0xfd00 &&
      g[1] === 0x0ec2 &&
      g[2] === 0 &&
      g[3] === 0 &&
      g[4] === 0 &&
      g[5] === 0 &&
      g[6] === 0 &&
      g[7] === 0x0254
    ) {
      return true;
    }
    return false;
  }

  return true;
}

export function isPrivateOrReservedIp(rawIp) {
  const bare = stripBrackets(rawIp).split('%')[0];
  const v4 = parseIpv4Octets(bare);
  if (v4) {
    const [a, b, c] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
    if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
    return false;
  }

  const g = parseIpv6Groups(bare);
  if (g) {
    const embedded = extractEmbeddedIpv4(g);
    if (embedded) return isPrivateOrReservedIp(embedded);
    // :: unspecified
    if (g.every((n) => n === 0)) return true;
    // ::1 loopback
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1) {
      return true;
    }
    // fc00::/7 ULA
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 deprecated site-local
    if ((g[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 multicast
    if ((g[0] & 0xff00) === 0xff00) return true;
    // 2001:db8::/32 documentation
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    // 64:ff9b:1::/48 local-use NAT64 (RFC 8215)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;
    // 100::/64 discard-only (RFC 6666)
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    // 2001:0000::/32 Teredo, 2001:2::/48 benchmarking, 2001:10::/28 & 2001:20::/28 ORCHID
    if (g[0] === 0x2001) {
      if (g[1] === 0x0000) return true;
      if (g[1] === 0x0002 && g[2] === 0) return true;
      if ((g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020) return true;
    }
    return false;
  }

  return true;
}

export function isLoopbackIp(rawIp) {
  const bare = stripBrackets(rawIp).split('%')[0];
  const v4 = parseIpv4Octets(bare);
  if (v4) {
    return v4[0] === 127; // 127.0.0.0/8
  }

  const g = parseIpv6Groups(bare);
  if (g) {
    const embedded = extractEmbeddedIpv4(g);
    if (embedded) return isLoopbackIp(embedded);
    return (
      g[0] === 0 &&
      g[1] === 0 &&
      g[2] === 0 &&
      g[3] === 0 &&
      g[4] === 0 &&
      g[5] === 0 &&
      g[6] === 0 &&
      g[7] === 1
    );
  }

  return false;
}

function isBlockedIp(ip, { allowPrivateNetwork = false, allowLoopback = false } = {}) {
  if (isMetadataOrLinkLocalIp(ip)) return true;
  if (isLoopbackIp(ip)) return !allowLoopback;
  return allowPrivateNetwork ? false : isPrivateOrReservedIp(ip);
}

export function validateConnectorUrlSync(
  rawUrl,
  {
    requireHttps = false,
    allowPrivateNetwork = false,
    allowLoopback = false,
    allowedHosts = null,
    allowedPathPrefix = null,
    field = 'url',
  } = {}
) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || hasNullByte(rawUrl)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Địa chỉ URL không hợp lệ.', [
      { field, message: 'URL không hợp lệ.' },
    ]);
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Địa chỉ URL vượt quá độ dài cho phép.', [
      { field, message: `URL tối đa ${MAX_URL_LENGTH} ký tự.` },
    ]);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Địa chỉ URL không đúng định dạng.', [
      { field, message: 'URL phải đúng chuẩn http:// hoặc https://.' },
    ]);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(400, 'SSRF_BLOCKED', 'Chỉ hỗ trợ giao thức http hoặc https.', [
      { field, message: 'Chỉ hỗ trợ giao thức http hoặc https.' },
    ]);
  }

  if (requireHttps && parsed.protocol !== 'https:') {
    throw new AppError(400, 'SSRF_BLOCKED', 'Môi trường production bắt buộc sử dụng HTTPS.', [
      { field, message: 'URL bắt buộc sử dụng https://.' },
    ]);
  }

  if (parsed.username || parsed.password) {
    throw new AppError(
      400,
      'SSRF_BLOCKED',
      'Không được chèn tên đăng nhập hoặc mật khẩu trực tiếp trong URL.',
      [{ field, message: 'URL không được chứa thông tin đăng nhập nhúng.' }]
    );
  }

  const bareHost = stripBrackets(parsed.hostname);
  if (!bareHost || hasNullByte(bareHost)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tên miền trong URL không hợp lệ.', [
      { field, message: 'Tên miền không hợp lệ.' },
    ]);
  }

  if (ALWAYS_BLOCKED_HOSTNAMES.has(bareHost)) {
    throw new AppError(400, 'SSRF_BLOCKED', 'Địa chỉ đích bị chặn bởi chính sách bảo mật.', [
      { field, message: 'Địa chỉ đích không được phép truy cập.' },
    ]);
  }

  if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
    const normalizedAllowed = allowedHosts.map((h) => stripBrackets(h));
    if (!normalizedAllowed.includes(bareHost)) {
      throw new AppError(400, 'SSRF_BLOCKED', 'Tên miền không nằm trong danh sách được phép.', [
        { field, message: `Tên miền phải là ${normalizedAllowed.join(' hoặc ')}.` },
      ]);
    }
  }

  if (allowedPathPrefix && !parsed.pathname.startsWith(allowedPathPrefix)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Đường dẫn URL không hợp lệ.', [
      { field, message: `Đường dẫn phải bắt đầu bằng ${allowedPathPrefix}.` },
    ]);
  }

  if (!allowLoopback) {
    if (
      PRIVATE_ONLY_HOSTNAMES.has(bareHost) ||
      bareHost.endsWith('.localhost') ||
      bareHost.endsWith('.localhost.localdomain')
    ) {
      throw new AppError(
        400,
        'SSRF_BLOCKED',
        'Không được kết nối tới địa chỉ loopback (localhost).',
        [{ field, message: 'Địa chỉ loopback không được phép truy cập.' }]
      );
    }
  }

  if (!allowPrivateNetwork) {
    if (bareHost.endsWith('.local') || bareHost.endsWith('.internal')) {
      throw new AppError(
        400,
        'SSRF_BLOCKED',
        'Không được kết nối tới địa chỉ nội bộ hoặc loopback.',
        [{ field, message: 'Địa chỉ nội bộ không được phép cho loại kết nối này.' }]
      );
    }
  }

  const ipVersion = net.isIP(bareHost.split('%')[0]);
  if (ipVersion !== 0) {
    if (isBlockedIp(bareHost, { allowPrivateNetwork, allowLoopback })) {
      throw new AppError(
        400,
        'SSRF_BLOCKED',
        'Địa chỉ IP đích thuộc dải nội bộ hoặc bị chặn bởi chính sách bảo mật.',
        [{ field, message: 'Địa chỉ IP đích không được phép truy cập.' }]
      );
    }
  }

  return parsed;
}

async function resolveAndAssertSafeUrl(
  rawUrl,
  {
    requireHttps = false,
    allowPrivateNetwork = false,
    allowLoopback = false,
    allowedHosts = null,
    allowedPathPrefix = null,
    field = 'url',
    lookupImpl = dns.lookup,
  } = {}
) {
  const parsed = validateConnectorUrlSync(rawUrl, {
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
    allowedHosts,
    allowedPathPrefix,
    field,
  });

  const bareHost = stripBrackets(parsed.hostname);
  const bareIp = bareHost.split('%')[0];
  const literalIpVersion = net.isIP(bareIp);
  if (literalIpVersion !== 0) {
    return {
      parsed,
      addresses: [{ address: bareIp, family: literalIpVersion }],
    };
  }

  let resolved;
  try {
    resolved = await lookupImpl(bareHost, { all: true, verbatim: true });
  } catch {
    throw new AppError(
      400,
      'SSRF_BLOCKED',
      'Không thể phân giải tên miền đích hoặc tên miền không tồn tại.',
      [{ field, message: 'Không thể phân giải DNS cho tên miền này.' }]
    );
  }

  const records = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
  if (records.length === 0) {
    throw new AppError(400, 'SSRF_BLOCKED', 'Tên miền đích không trả về địa chỉ IP hợp lệ.', [
      { field, message: 'Không tìm thấy bản ghi DNS hợp lệ.' },
    ]);
  }

  const addresses = [];
  for (const record of records) {
    const rawAddr = typeof record === 'string' ? record : record?.address;
    const bareAddr = typeof rawAddr === 'string' ? stripBrackets(rawAddr).split('%')[0] : '';
    const family = net.isIP(bareAddr);
    if (
      !bareAddr ||
      family === 0 ||
      isBlockedIp(bareAddr, { allowPrivateNetwork, allowLoopback })
    ) {
      throw new AppError(
        400,
        'SSRF_BLOCKED',
        'Tên miền đích phân giải tới địa chỉ IP nội bộ hoặc bị chặn.',
        [{ field, message: 'Địa chỉ đích phân giải tới mạng nội bộ không được phép.' }]
      );
    }
    addresses.push({ address: bareAddr, family });
  }

  return { parsed, addresses };
}

export async function assertSafeUrl(rawUrl, options = {}) {
  const { parsed } = await resolveAndAssertSafeUrl(rawUrl, options);
  return parsed;
}

export function sanitizeErrorMessage(rawMessage, secrets = []) {
  let msg = typeof rawMessage === 'string' ? rawMessage : String(rawMessage || 'Lỗi kết nối.');
  for (const sec of secrets) {
    if (typeof sec === 'string' && sec.length >= 4) {
      msg = msg.split(sec).join('[REDACTED]');
      try {
        const encoded = encodeURIComponent(sec);
        if (encoded !== sec && encoded.length >= 4) {
          msg = msg.split(encoded).join('[REDACTED]');
        }
      } catch {}
    }
  }
  // Redact common secret URL/header patterns even if not listed explicitly
  msg = msg
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[REDACTED]@')
    .replace(/\/bot\d+:[A-Za-z0-9_-]+/gi, '/bot[REDACTED]')
    .replace(/\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+/gi, '/webhooks/[REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/[\r\n\0]+/g, ' ')
    .trim();

  if (msg.length > 300) {
    msg = `${msg.slice(0, 297)}...`;
  }
  return msg || 'Lỗi kết nối tới dịch vụ ngoài.';
}

export async function readBoundedText(response, maxBytes = MAX_RESPONSE_BYTES) {
  if (!response) return '';
  if (typeof response.text === 'function' && !response.body) {
    const text = await response.text();
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = typeof response.text === 'function' ? await response.text() : '';
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

function normalizeRequestHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders) return out;
  if (typeof rawHeaders.forEach === 'function') {
    rawHeaders.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(rawHeaders)) {
    for (const pair of rawHeaders) {
      if (Array.isArray(pair) && pair.length >= 2) {
        out[String(pair[0])] = String(pair[1]);
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return out;
}

function hasHeaderIgnoreCase(headers, lowerName) {
  return Object.keys(headers).some((k) => k.toLowerCase() === lowerName);
}

function createPinnedLookup(pinnedAddresses) {
  return (_hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'object' && options !== null ? options : {};
    const requestedFamily = opts.family === 4 || opts.family === 6 ? opts.family : 0;
    const matching = requestedFamily
      ? pinnedAddresses.filter((r) => r.family === requestedFamily)
      : pinnedAddresses;
    if (matching.length === 0) {
      const err = new Error('Không tìm thấy địa chỉ IP đã xác thực phù hợp.');
      err.code = 'ENOTFOUND';
      process.nextTick(() => cb(err));
      return;
    }
    if (opts.all) {
      process.nextTick(() =>
        cb(
          null,
          matching.map((r) => ({ address: r.address, family: r.family }))
        )
      );
      return;
    }
    process.nextTick(() => cb(null, matching[0].address, matching[0].family));
  };
}

function pinnedNodeHttpFetch(parsed, pinnedAddresses, fetchInit, signal, maxBytes = MAX_RESPONSE_BYTES) {
  const isHttps = parsed.protocol === 'https:';
  const transport = isHttps ? https : http;
  const unbracketedHost = stripBrackets(parsed.hostname);
  const headers = normalizeRequestHeaders(fetchInit.headers);

  let bodyBuffer = null;
  if (fetchInit.body !== undefined && fetchInit.body !== null) {
    if (Buffer.isBuffer(fetchInit.body)) {
      bodyBuffer = fetchInit.body;
    } else if (fetchInit.body instanceof Uint8Array) {
      bodyBuffer = Buffer.from(
        fetchInit.body.buffer,
        fetchInit.body.byteOffset,
        fetchInit.body.byteLength
      );
    } else {
      bodyBuffer = Buffer.from(String(fetchInit.body), 'utf8');
    }
  }

  if (!hasHeaderIgnoreCase(headers, 'host')) {
    headers.Host = parsed.host;
  }
  if (!hasHeaderIgnoreCase(headers, 'accept-encoding')) {
    headers['Accept-Encoding'] = 'identity';
  }
  if (bodyBuffer !== null && !hasHeaderIgnoreCase(headers, 'content-length')) {
    headers['Content-Length'] = String(bodyBuffer.byteLength);
  }

  const reqOptions = {
    protocol: parsed.protocol,
    hostname: unbracketedHost,
    port: parsed.port ? Number.parseInt(parsed.port, 10) : isHttps ? 443 : 80,
    path: `${parsed.pathname}${parsed.search}`,
    method: String(fetchInit.method || 'GET').toUpperCase(),
    headers,
    lookup: createPinnedLookup(pinnedAddresses),
    agent: false,
    signal,
  };

  if (isHttps) {
    reqOptions.rejectUnauthorized = true;
    if (net.isIP(unbracketedHost.split('%')[0]) === 0) {
      reqOptions.servername = unbracketedHost;
    }
  }

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    let settled = false;
    let activeResponse = null;
    let activeStream = null;
    let req = null;

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const resolveOnce = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const rejectOnce = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      if (activeStream && activeStream !== activeResponse) {
        activeStream.destroy();
      }
      activeResponse?.destroy();
      req?.destroy();
      rejectOnce(abortErr);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req = transport.request(reqOptions, (res) => {
      activeResponse = res;
      const statusCode = res.statusCode ?? 0;

      if (statusCode >= 300 && statusCode < 400) {
        res.destroy();
        resolveOnce({ status: statusCode, isRedirect: true, bodyText: '' });
        return;
      }

      let stream = res;
      const contentEncoding = String(res.headers['content-encoding'] || '')
        .trim()
        .toLowerCase();
      if (contentEncoding === 'gzip' || contentEncoding === 'x-gzip') {
        const decoder = zlib.createGunzip();
        res.pipe(decoder);
        stream = decoder;
      } else if (contentEncoding === 'deflate') {
        const decoder = zlib.createInflate();
        res.pipe(decoder);
        stream = decoder;
      } else if (contentEncoding === 'br') {
        const decoder = zlib.createBrotliDecompress();
        res.pipe(decoder);
        stream = decoder;
      }
      activeStream = stream;

      const chunks = [];
      let totalBytes = 0;
      let truncated = false;

      stream.on('data', (chunk) => {
        if (settled || truncated) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = maxBytes - totalBytes;
        if (buf.byteLength > remaining) {
          if (remaining > 0) {
            chunks.push(buf.subarray(0, remaining));
            totalBytes += remaining;
          }
          truncated = true;
          if (stream !== res) stream.destroy();
          res.destroy();
          resolveOnce({
            status: statusCode,
            isRedirect: false,
            bodyText: Buffer.concat(chunks, totalBytes).toString('utf8'),
          });
          return;
        }
        chunks.push(buf);
        totalBytes += buf.byteLength;
      });

      stream.on('end', () => {
        resolveOnce({
          status: statusCode,
          isRedirect: false,
          bodyText: Buffer.concat(chunks, totalBytes).toString('utf8'),
        });
      });

      stream.on('error', (err) => {
        if (truncated) return;
        if (signal?.aborted) {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          rejectOnce(abortErr);
          return;
        }
        rejectOnce(err);
      });

      if (stream !== res) {
        res.on('error', (err) => {
          if (truncated) return;
          stream.destroy();
          rejectOnce(err);
        });
      }

      res.on('aborted', () => {
        if (truncated || settled) return;
        rejectOnce(new Error('Kết nối tới dịch vụ ngoài bị ngắt giữa chừng.'));
      });
    });

    req.on('error', (err) => {
      if (settled) return;
      if (signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        rejectOnce(abortErr);
        return;
      }
      rejectOnce(err);
    });

    if (bodyBuffer !== null) {
      req.end(bodyBuffer);
    } else {
      req.end();
    }
  });
}

export async function safeFetch(
  rawUrl,
  fetchInit = {},
  {
    requireHttps = false,
    allowPrivateNetwork = false,
    allowLoopback = false,
    allowedHosts = null,
    allowedPathPrefix = null,
    field = 'url',
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    signal = null,
    fetchImpl = globalThis.fetch,
    lookupImpl = dns.lookup,
    secretsToRedact = [],
  } = {}
) {
  const externalSignal = signal || fetchInit?.signal || null;
  const effectiveTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_CONNECTOR_TIMEOUT_MS;

  if (externalSignal?.aborted) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      bodyText: '',
      aborted: true,
      errorMessage: 'Yêu cầu kết nối đã bị hủy do hết thời gian chờ.',
    };
  }

  const { parsed, addresses } = await resolveAndAssertSafeUrl(rawUrl, {
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
    allowedHosts,
    allowedPathPrefix,
    field,
    lookupImpl,
  });

  if (externalSignal?.aborted) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      bodyText: '',
      aborted: true,
      errorMessage: 'Yêu cầu kết nối đã bị hủy do hết thời gian chờ.',
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeout);
  timer.unref?.();

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const startedAt = Date.now();
  try {
    // When using the default transport, connect directly to the validated DNS IP(s)
    // via node:http/https custom lookup to eliminate TOCTOU DNS rebinding completely.
    if (fetchImpl === globalThis.fetch) {
      const pinnedRes = await pinnedNodeHttpFetch(
        parsed,
        addresses,
        fetchInit,
        controller.signal,
        MAX_RESPONSE_BYTES
      );
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (pinnedRes.isRedirect) {
        return {
          ok: false,
          httpStatus: pinnedRes.status,
          latencyMs,
          bodyText: '',
          errorMessage: `Máy chủ đích phản hồi chuyển hướng (HTTP ${pinnedRes.status}) bị chặn để chống SSRF.`,
        };
      }
      const isOk = pinnedRes.status >= 200 && pinnedRes.status < 300;
      return {
        ok: isOk,
        httpStatus: pinnedRes.status,
        latencyMs,
        bodyText: pinnedRes.bodyText,
        errorMessage: isOk
          ? null
          : sanitizeErrorMessage(
              `Dịch vụ ngoài trả về HTTP ${pinnedRes.status}.`,
              secretsToRedact
            ),
      };
    }

    const response = await fetchImpl(parsed.toString(), {
      ...fetchInit,
      redirect: 'manual',
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        bodyText: '',
        errorMessage: `Máy chủ đích phản hồi chuyển hướng (HTTP ${response.status}) bị chặn để chống SSRF.`,
      };
    }

    const bodyText = await readBoundedText(response);
    return {
      ok: response.ok,
      httpStatus: response.status,
      latencyMs,
      bodyText,
      errorMessage: response.ok
        ? null
        : sanitizeErrorMessage(`Dịch vụ ngoài trả về HTTP ${response.status}.`, secretsToRedact),
    };
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const isAbort =
      err?.name === 'AbortError' || err?.code === 'ABORT_ERR' || controller.signal.aborted;
    if (isAbort) {
      if (externalSignal?.aborted && !timedOut) {
        return {
          ok: false,
          httpStatus: null,
          latencyMs,
          bodyText: '',
          aborted: true,
          errorMessage: 'Yêu cầu kết nối đã bị hủy do hết thời gian chờ.',
        };
      }
      return {
        ok: false,
        httpStatus: null,
        latencyMs,
        bodyText: '',
        aborted: true,
        errorMessage: `Hết thời gian chờ kết nối (${Math.max(1, Math.round(effectiveTimeout / 1000))} giây).`,
      };
    }
    return {
      ok: false,
      httpStatus: null,
      latencyMs,
      bodyText: '',
      errorMessage: sanitizeErrorMessage(
        err?.message || 'Không thể kết nối tới dịch vụ ngoài.',
        secretsToRedact
      ),
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
