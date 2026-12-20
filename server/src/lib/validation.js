const NULL_BYTE_RE = /\0/;

export function hasNullByte(value) {
  return typeof value === 'string' && NULL_BYTE_RE.test(value);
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
