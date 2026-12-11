import React from 'react';

export function Logo({ className = 'h-9 w-9' }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="Co-Ventech logo"
      xmlns="http://www.w3.org/2000/svg"
    >
      <polygon points="10,16 32,5 32,29 10,40" fill="#7f1d1d" />
      <polygon points="32,5 56,18 56,31 32,18" fill="#dc2626" />
      <polygon points="10,40 32,29 56,42 32,59" fill="#b91c1c" />
      <polygon points="32,18 56,31 32,44" fill="#ffffff" />
    </svg>
  );
}
