import { useId } from 'react';
import '../../styles/components/brand-mark.css';

export function BrandMark({ size = 32, className = '' }) {
  const gradId = useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={`kds-brand-mark ${className}`.trim()}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#4F46E5" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="10" fill={`url(#${gradId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="34.5"
        height="34.5"
        rx="9.25"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="1.5"
      />
      <path
        d="M18 6.5 27.5 10.2V17.4C27.5 23.1 23.5 27.8 18 29.7C12.5 27.8 8.5 23.1 8.5 17.4V10.2L18 6.5Z"
        fill="rgba(255,255,255,0.14)"
      />
      <rect x="12.25" y="10.5" width="3" height="15" rx="1.25" fill="#FFFFFF" />
      <path
        d="M23.75 10.5A7.25 7.25 0 0 1 16.5 17.75H15.25V15H16.5A4.5 4.5 0 0 0 21 10.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M15.25 18.25H16.5A7.25 7.25 0 0 1 23.75 25.5H21A4.5 4.5 0 0 0 16.5 21H15.25Z"
        fill="#FFFFFF"
      />
      <circle cx="23.5" cy="18" r="1.8" fill="#6EE7B7" />
    </svg>
  );
}
