// Two marks the icon set has no drawing of: the Gold Standard's three bars and
// Bagwork's money bag. Drawn with the set's own line, so they stand beside its
// icons as one of them.

import type { SVGProps } from "react";

const LINE = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const satisfies SVGProps<SVGSVGElement>;

export function GoldBars({ size = 20, strokeWidth = 1.9 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg {...LINE} width={size} height={size} strokeWidth={strokeWidth}>
      <path d="M8.2 11.2l1.5-6h4.6l1.5 6z" />
      <path d="M2.2 18.8l1.5-6h4.6l1.5 6z" />
      <path d="M14.2 18.8l1.5-6h4.6l1.5 6z" />
    </svg>
  );
}

export function MoneyBag({ size = 20, strokeWidth = 1.9 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg {...LINE} width={size} height={size} strokeWidth={strokeWidth}>
      <path d="M9 7L7.5 3.3c1.5 0.9 3 0.9 4.5 0c1.5 0.9 3 0.9 4.5 0L15 7" />
      <path d="M9 7h6c3.1 2.3 5.2 6 5.2 9.3c0 2.9-1.9 4.4-4.7 4.4h-7c-2.8 0-4.7-1.5-4.7-4.4C3.8 13 5.9 9.3 9 7z" />
      <path d="M14 12.2c-0.5-0.6-1.2-0.9-2-0.9c-1.2 0-2 0.6-2 1.5c0 2.1 4.1 1 4.1 3.1c0 0.9-0.9 1.5-2.1 1.5c-0.9 0-1.6-0.3-2.1-0.9" />
    </svg>
  );
}
