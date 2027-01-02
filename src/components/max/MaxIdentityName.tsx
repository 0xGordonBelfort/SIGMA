// Canonical styled label for Max's identity across the app.
//
// Renders the brand name as "Max AI" — "Max" in the surrounding
// element's text color (typically white on dark surfaces) and "AI"
// in Sigma-green so the suffix reads as the AI marker without
// needing a separate Beta / SIGMA pill next to it. Use this anywhere
// Max's name appears in chrome: the co-host tile, the future live-
// chat handle row, the participant list, anywhere else.
//
// Visual spec:
//   • Both halves share the same weight/size — only color differs.
//   • A thin space sits between "Max" and "AI" (real space character),
//     so word selection / copy still produces the natural string
//     "Max AI" instead of "MaxAI".
//   • The green half carries a soft text-shadow to match the rest
//     of Max's Sigma-green chrome (matrix-feel halo on text).
//
// No layout opinion — the caller decides font-size, font-weight, and
// line-height via the wrapping element's classes. We only override
// color on the "AI" run.

import { cn } from "@/lib/utils";

interface MaxIdentityNameProps {
  /** Optional class on the outer wrapper — typically used to control
   *  font-size / font-weight (e.g. `text-[12px] font-extrabold`). */
  className?: string;
  /** When true, render with a slightly stronger green glow on the
   *  "AI" suffix — used on hero placements (cohost tile, live-room
   *  participant list header) where the brand should pop. */
  glow?: boolean;
}

export function MaxIdentityName({
  className,
  glow = false,
}: MaxIdentityNameProps) {
  return (
    <span
      className={cn("inline-flex items-baseline whitespace-nowrap", className)}
      // Visual label is all-caps "MAXX AI" (two X's: founder, 2027-01-01) — every surface (chat row,
      // cohost tile, future participant list) gets the same uppercase
      // treatment so Max's identity reads with a single consistent
      // typographic voice. Aria-label stays sentence-case "Maxx AI"
      // for natural screen-reader pronunciation.
      aria-label="Maxx AI"
    >
      <span>MAXX</span>
      <span aria-hidden>&nbsp;</span>
      <span
        className="text-green-300"
        style={{
          textShadow: glow
            ? "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)"
            : "0 0 4px rgba(74, 222, 128, 0.6)",
        }}
      >
        AI
      </span>
    </span>
  );
}
