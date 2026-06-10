// MicPlusIcon — a microphone inside a thin ring whose top-right edge breaks
// open, with a "+" sitting in the gap. Used for the "start a Live Space"
// affordance (the drawer header button + the token-page button next to the
// "Live Spaces" pill). Pure currentColor strokes so it inherits the button's
// text color (white) and matches the Live Spaces aesthetic.

export function MicPlusIcon({
  size = 24,
  className,
  strokeWidth = 1.4,
  gapRotate = -50,
}: {
  size?: number;
  className?: string;
  strokeWidth?: number;
  gapRotate?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {/* Thin ring with a break at the top-right. pathLength=100 normalizes
          the circumference so the dash math reads as percentages; the rotate
          parks the 22% gap at ~1–2 o'clock. */}
      <circle
        cx="12"
        cy="12"
        r="9.25"
        pathLength={100}
        strokeDasharray="78 22"
        transform={`rotate(${gapRotate} 12 12)`}
      />
      {/* Plus sitting in the gap (top-right). */}
      <path d="M18.5 3.8v3.4M16.8 5.5h3.4" />
      {/* Microphone, centered + scaled to sit inside the ring. */}
      <rect x="9.9" y="6.4" width="4.2" height="7.1" rx="2.1" />
      <path d="M7.7 11.3a4.3 4.3 0 0 0 8.6 0" />
      <path d="M12 15.6v2.1" />
    </svg>
  );
}
