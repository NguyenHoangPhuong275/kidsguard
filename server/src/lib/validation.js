const NULL_BYTE_RE = /\0/;

// Supports Android/iOS reverse-DNS IDs (com.google.android.youtube) and
// multi-platform prefixed IDs (web:youtube.com, win:chrome, mac:com.apple.Safari, linux:firefox).
export const PACKAGE_NAME_RE = /^[a-zA-Z0-9._-]+(?::[a-zA-Z0-9._-]+)?$/;

export function hasNullByte(value) {
  return typeof value === 'string' && NULL_BYTE_RE.test(value);
}

export function isValidPackageIdentifier(raw, { maxLength = 200 } = {}) {
  if (typeof raw !== 'string' || !raw || raw.length > maxLength || hasNullByte(raw)) {
    return false;
  }
  return PACKAGE_NAME_RE.test(raw);
}

export function isValidHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw || hasNullByte(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
