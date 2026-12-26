// The profile's own small graphics, filled as the reference's are.

export function HoldMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M6.5 0a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm.75 3.1a.75.75 0 0 0-1.5 0v3.7c0 .25.13.49.34.63l2.35 1.55a.75.75 0 0 0 .82-1.26L7.25 6.4V3.1Z"
      />
    </svg>
  );
}

export function TradesMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
      <circle cx="6.5" cy="6.5" r="6.5" fill="currentColor" />
      <path d="M3.4 5h5.5M7.4 3.3 9.1 5 7.4 6.7M9.6 8.3H4.1M5.6 6.9 4.1 8.3l1.5 1.5" fill="none" stroke="#000" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function JoinedMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="currentColor" aria-hidden="true">
      <path d="M3.4 0c.4 0 .7.3.7.7v.8h4.8V.7a.7.7 0 1 1 1.4 0v.8h.5c1.2 0 2.2 1 2.2 2.2v.8H0v-.8c0-1.2 1-2.2 2.2-2.2h.5V.7c0-.4.3-.7.7-.7ZM0 5.8h13v5c0 1.2-1 2.2-2.2 2.2H2.2A2.2 2.2 0 0 1 0 10.8v-5Z" />
    </svg>
  );
}

export function PlaneMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M12.9.9 2.2 3.9C.2 4.5.1 7.3 2 8l4 1.4 3.6-3.7c.5-.5 1.3.2.8.8L6.9 10l1.4 4c.7 1.9 3.5 1.8 4.1-.2l3-10.4c.4-1.5-1-2.9-2.5-2.5Z" />
    </svg>
  );
}

/** Followed: a person, and a check. */
export function FollowedMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
      <circle cx="7.3" cy="4.4" r="3.5" />
      <path d="M5 9.4h4.6A4.4 4.4 0 0 1 14 13.8v.8a2.5 2.5 0 0 1-2.5 2.5H3.1A2.5 2.5 0 0 1 .6 14.6v-.8A4.4 4.4 0 0 1 5 9.4Z" />
      <path d="m12.7 7.2 1.5 1.6 2.9-3.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The bell: an outline, and filled and ringing once it is on. */
export function BellMark({ on }: { on: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {on ? (
        <>
          <path d="M10 .9A6 6 0 0 0 4 6.9v2.6c0 1.9-.6 3.5-1.6 5-.4.6 0 1.4.8 1.4h13.6c.8 0 1.2-.8.8-1.4-1-1.5-1.6-3.1-1.6-5V6.9A6 6 0 0 0 10 .9Z" fill="currentColor" stroke="none" />
          <path d="M7.9 17.2h4.2a2.2 2.1 0 0 1-4.2 0Z" fill="currentColor" stroke="none" />
          <path d="M3.2 1.5A8.8 8.8 0 0 0 1 6M16.8 1.5A8.8 8.8 0 0 1 19 6" strokeWidth="1.6" />
        </>
      ) : (
        <>
          <path d="M10 2.3a5.2 5.2 0 0 0-5.2 5.2v2c0 1.9-.6 3.4-1.5 4.7-.2.3 0 .7.4.7h12.6c.4 0 .6-.4.4-.7-.9-1.3-1.5-2.8-1.5-4.7v-2A5.2 5.2 0 0 0 10 2.3Z" strokeWidth="1.9" />
          <path d="M8.3 18a2.3 2.3 0 0 0 3.4 0" strokeWidth="1.9" />
        </>
      )}
    </svg>
  );
}

export function XMark({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.24 2.25h3.31l-7.23 8.26L22.83 21.75h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23Zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64Z" />
    </svg>
  );
}

/** Reach: three bars. */
export function BarsMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="0.5" y="8" width="4" height="7.5" rx="1.4" />
      <rect x="6" y="0.5" width="4" height="15" rx="1.4" />
      <rect x="11.5" y="4.5" width="4" height="11" rx="1.4" />
    </svg>
  );
}

/** Money coming in: an arrow down, on a disc. */
export function InMark() {
  return (
    <svg width="21" height="21" viewBox="0 0 21 21" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="10.5" fill="#fff" />
      <path d="M10.5 5.6v9M6.9 11.2l3.6 3.6 3.6-3.6" fill="none" stroke="#0b0d0b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CoinbaseMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <rect width="22" height="22" rx="5.5" fill="#0052ff" />
      <path d="M15.05 9.3a4.4 4.4 0 1 0 0 3.4" fill="none" stroke="#fff" strokeWidth="2.9" />
    </svg>
  );
}
