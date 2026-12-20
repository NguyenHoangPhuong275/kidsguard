export function BrandMark({ size = 32, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className || undefined}
      style={{ flexShrink: 0 }}
    >
      <rect width="36" height="36" rx="8" fill="#1C1B18" />
      <rect x="9.25" y="8" width="3.25" height="20" rx="0.5" fill="#F6F5F0" />
      <path d="M26.75 8A9.25 9.25 0 0 1 17.5 17.25H14V14H17.5A6 6 0 0 0 23.5 8Z" fill="#F6F5F0" />
      <path d="M14 18.75H17.5A9.25 9.25 0 0 1 26.75 28H23.5A6 6 0 0 0 17.5 22H14Z" fill="#F6F5F0" />
      <circle cx="25" cy="18" r="1.75" fill="#7AAEDB" />
    </svg>
  );
}
