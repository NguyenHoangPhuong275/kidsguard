import '../../styles/components/avatar.css';

const KNOWN_APP_TONES = [
  ['youtube', 4],
  ['tiktok', 1],
  ['musically', 1],
  ['duolingo', 2],
  ['minecraft', 2],
  ['roblox', 0],
  ['khanacademy', 5],
  ['freefire', 3],
  ['chrome', 3],
];

function getAvatarToneIndex(seed = '') {
  const lower = String(seed || '').toLowerCase();
  for (const [needle, idx] of KNOWN_APP_TONES) {
    if (lower.includes(needle)) return idx;
  }
  let hash = 0;
  for (let i = 0; i < lower.length; i += 1) {
    hash = (hash * 31 + lower.charCodeAt(i)) >>> 0;
  }
  return hash % 6;
}

export function getMonogram(label = '') {
  const cleaned = String(label || '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim();
  if (!cleaned) return 'KG';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function Avatar({ name = '', seed, size = 'md', className = '' }) {
  const tone = getAvatarToneIndex(seed ?? name);
  const monogram = getMonogram(name);

  return (
    <span
      className={`kds-avatar kds-avatar--${size} kds-avatar--t${tone} ${className}`.trim()}
      aria-hidden="true"
    >
      {monogram}
    </span>
  );
}
