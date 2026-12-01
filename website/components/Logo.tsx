export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#cefa72" />
      <g stroke="#101010" strokeWidth="2.2" strokeLinecap="round" fill="none">
        <circle cx="11.5" cy="11.5" r="3" />
        <circle cx="11.5" cy="20.5" r="3" />
        <path d="M14 13.6 L22.5 22 M14 18.4 L22.5 10" />
      </g>
    </svg>
  );
}
