// The Rewards page's three solid marks, after the founder's reference: the
// envelope (referrals), the bill (creator) and the rocket (boost).
//
// The lines inside them are painted in the ground they stand on, which the
// box around them names as --cut (the page's black when it names none).

const CUT = "var(--cut, #000)";

export function MailMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={(size * 20) / 24} viewBox="0 0 24 20" fill="currentColor" aria-hidden="true">
      <rect width="24" height="20" rx="4" />
      <path d="m4.4 5 7.6 5.6L19.6 5" fill="none" stroke={CUT} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function BillMark({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3.2 0h12.4a3.2 3.2 0 0 1 3.2 3.2v17.6c0 1.6.9 2.8 2.2 3.2H3.2A3.2 3.2 0 0 1 0 20.8V3.2A3.2 3.2 0 0 1 3.2 0Z" />
      <path d="M20.6 9.3h.8A2.6 2.6 0 0 1 24 11.9v8.4a1.7 1.7 0 0 1-3.4 0Z" />
      <g fill="none" stroke={CUT} strokeLinecap="round">
        <path d="M9.6 5.7c-.5-.9-1.4-1.3-2.5-1.3-1.5 0-2.6.7-2.6 1.9 0 2.7 5.3 1.1 5.3 3.8 0 1.2-1.1 1.9-2.7 1.9-1.2 0-2.2-.4-2.7-1.3M7.1 2.7v10.9" strokeWidth="1.5" />
        <path d="M4.9 16.2h8.8M4.9 19.9h4.7" strokeWidth="1.8" />
      </g>
    </svg>
  );
}

export function RocketMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <g transform="rotate(45 12 12)">
        <path d="M12-2.4c3.9 2.8 5.7 6.8 5.7 11.2v5.7H6.3V8.8C6.3 4.4 8.1.4 12-2.4Z" />
        <path d="M7.3 16.3h9.4l-1.5 3.9H8.8Z" />
        <path d="M4.5 9.5.9 13.7v7.4l4.9-3.2a20 20 0 0 1-1.3-8.4ZM19.5 9.5l3.6 4.2v7.4l-4.9-3.2a20 20 0 0 0 1.3-8.4Z" />
        <circle cx="12" cy="7.6" r="2.5" fill={CUT} />
      </g>
    </svg>
  );
}
