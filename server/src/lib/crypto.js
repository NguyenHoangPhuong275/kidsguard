import crypto from 'node:crypto';

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function generateRandomToken(byteLength = 32) {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function createPkceChallenge(codeVerifier) {
  return crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export function deriveCsrfToken(csrfSecret, sessionTokenHash) {
  return crypto
    .createHmac('sha256', csrfSecret)
    .update(String(sessionTokenHash), 'utf8')
    .digest('hex');
}

export function timingSafeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const SECRET_VERSION = 'v1';
const SECRET_AAD = Buffer.from(SECRET_VERSION, 'utf8');
const SECRET_HKDF_SALT = Buffer.from('kidsguard:secret-encryption:salt:v1', 'utf8');
const SECRET_HKDF_INFO = Buffer.from('kidsguard:aes-256-gcm:v1', 'utf8');
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function deriveSecretKey(keyMaterial) {
  let ikm;
  if (typeof keyMaterial === 'string') {
    if (keyMaterial.trim().length === 0) {
      throw new Error('Encryption key material must be a non-empty string or Buffer');
    }
    ikm = Buffer.from(keyMaterial, 'utf8');
  } else if (Buffer.isBuffer(keyMaterial) || keyMaterial instanceof Uint8Array) {
    if (keyMaterial.byteLength === 0) {
      throw new Error('Encryption key material must be a non-empty string or Buffer');
    }
    ikm = Buffer.from(keyMaterial.buffer, keyMaterial.byteOffset, keyMaterial.byteLength);
  } else {
    throw new Error('Encryption key material must be a non-empty string or Buffer');
  }

  return Buffer.from(
    crypto.hkdfSync('sha256', ikm, SECRET_HKDF_SALT, SECRET_HKDF_INFO, 32)
  );
}

function decodeStrictBase64(segment, { allowEmpty = false, expectedBytes = null } = {}) {
  if (typeof segment !== 'string') {
    throw new Error('Invalid encrypted secret format');
  }
  if (segment.length === 0) {
    if (!allowEmpty) {
      throw new Error('Invalid encrypted secret format');
    }
    return Buffer.alloc(0);
  }
  if (!STRICT_BASE64_RE.test(segment)) {
    throw new Error('Invalid encrypted secret format');
  }
  const buf = Buffer.from(segment, 'base64');
  if (buf.toString('base64') !== segment) {
    throw new Error('Invalid encrypted secret format');
  }
  if (expectedBytes !== null && buf.length !== expectedBytes) {
    throw new Error('Invalid encrypted secret format');
  }
  return buf;
}

export function encryptSecret(plaintext, keyMaterial) {
  if (typeof plaintext !== 'string') {
    throw new Error('Secret plaintext must be a string');
  }
  const key = deriveSecretKey(keyMaterial);
  const iv = crypto.randomBytes(AES_GCM_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  cipher.setAAD(SECRET_AAD);

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${SECRET_VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext, keyMaterial) {
  if (typeof ciphertext !== 'string' || ciphertext.length === 0) {
    throw new Error('Invalid encrypted secret format');
  }
  const key = deriveSecretKey(keyMaterial);
  const parts = ciphertext.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid encrypted secret format');
  }

  const [version, ivB64, tagB64, dataB64] = parts;
  if (version !== SECRET_VERSION) {
    throw new Error('Unsupported encrypted secret version');
  }

  const iv = decodeStrictBase64(ivB64, { expectedBytes: AES_GCM_IV_BYTES });
  const tag = decodeStrictBase64(tagB64, { expectedBytes: AES_GCM_TAG_BYTES });
  const data = decodeStrictBase64(dataB64, { allowEmpty: true });

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
      authTagLength: AES_GCM_TAG_BYTES,
    });
    decipher.setAAD(SECRET_AAD);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error('Failed to decrypt secret: authentication failed or ciphertext tampered');
  }
}

export function maskSecret(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  if (trimmed.length <= 15) return `••••${trimmed.slice(-4)}`;
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
