"use client";

// Small pieces the tour toast, the slides and the finish card share: the ×,
// the progress dots and two media-query hooks.
import { useCallback, useId, useSyncExternalStore } from "react";
import { TOUR_SLIDE_COUNT } from "./tour-shared";

/** The canvas ×: a 20px icon, drawn in white, for a 44×44 hit box. */
export function CloseIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block" }}
    >
      <path
        d="M6 6l12 12M18 6L6 18"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Morfi's progress (gen.py tour_dots): done dots white, the current one a
 *  22×6 pill, the rest dim. 166×6 for thirteen (154×6 when there were
 *  twelve, before Connected Apps joined after MAXX AI on 2026-12-21). */
export function TourDots({
  index,
  total = TOUR_SLIDE_COUNT,
  label,
}: {
  index: number;
  total?: number;
  label?: string;
}) {
  const parts: React.ReactNode[] = [];
  let x = 0;
  for (let k = 0; k < total; k++) {
    if (k === index) {
      parts.push(<rect key={k} x={x} y={0} width={22} height={6} rx={3} fill="#ffffff" />);
      x += 28;
    } else {
      parts.push(
        <circle key={k} cx={x + 3} cy={3} r={3} fill={k < index ? "#ffffff" : "#3f3f46"} />
      );
      x += 12;
    }
  }
  const w = x - 6;
  return (
    <svg
      width={w}
      height={6}
      viewBox={`0 0 ${w} 6`}
      role="img"
      aria-label={label ?? `Step ${index + 1} of ${total}`}
      style={{ display: "block", flex: "none" }}
    >
      {parts}
    </svg>
  );
}

/** A media query, live. False on the server and until hydration. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    [query]
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false
  );
}

/** prefers-reduced-motion, live: a change mid-tour swaps the vault clip for
 *  its still and settles the counter at once. */
export function useReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}

/** A per-instance id that is safe inside url(#…) references. */
export function useSvgId(prefix: string): string {
  return prefix + useId().replace(/[^a-zA-Z0-9_-]/g, "");
}
