"use client";

// useInView — a tiny IntersectionObserver hook reporting whether an element has
// entered (or neared) the viewport at least once. STICKY: once true it stays
// true, so a card that scrolls into view keeps whatever it gated mounted (no
// unmount/refetch churn on scroll-out then back).
//
// Used on the Live page to defer below-the-fold token-chart fetches
// (/api/launchpad/[mint]/chart) until a card is near view, instead of every
// token card firing its fetch on hydration. Dependency-free, matching the
// hand-rolled hook style used elsewhere in the app.
import { useEffect, useRef, useState, type RefObject } from "react";

export function useInView<T extends Element>(
  /** Pre-trigger margin so the gated content is ready slightly before it
   *  scrolls into view (feels instant). */
  rootMargin = "200px"
): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // No IntersectionObserver (very old browser) — don't hide gated content
    // behind a missing feature; enable immediately.
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect(); // sticky — one-shot
        }
      },
      { rootMargin }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin]);

  return [ref, inView];
}
