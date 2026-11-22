"use client";
// The Perps tab's outer pane in the Terminal (LaunchpadPageLayout's perps
// branch). FROM `lg` UP IT IS EXACTLY THE VIEWPORT LEFT UNDER THE SHELL'S
// CHROME (founder, 2026-11-22: "nothing on the Perps page should require
// scrolling to discover" — the chart's timeframe row and the Signals header
// visible on load, no page scroll). It used to be `100vh − 2.5rem`, which left
// the page 60px taller than the window (the shell's top bar was never counted)
// and put the three column bottoms, the timeframe row and the Signals header
// under the window's edge.
// WHAT IS MEASURED, not copied (one layout effect, kept current by a
// ResizeObserver on <body> and the window's resize):
//   – where this pane starts in the document: the shell's sticky top bar
//     (TopBarContext, 60px today), <main>'s `lg:pt-4`, and anything a page
//     banner adds above it;
//   – what <main> keeps under it (`lg:pb-6`, its padding and border);
//   – the shell's FIXED bottom status bar (TerminalBottomBar,
//     `[data-terminalbar]`, h-6), which overlays the window's bottom edge.
// The pane is the window less its top and less the larger of the last two:
// the document then ends at the window's bottom (scrollHeight == innerHeight)
// and the pane ends at or above the status bar, never under it.
// The result is `--perps-fit-h` on this element. Until the first measurement
// (it runs before the first paint, so in practice never) the class falls back
// to 100vh − 100px: 60 (top bar) + 16 (main's pt-4) + 24 (main's pb-6, which
// is also the status bar's h-6).
// Under `lg` none of this is read: the stacked layout keeps its own height.
import { useLayoutEffect, useRef, type ReactNode } from "react";

export function PerpsFitPane({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const main = el.closest("main");
    let last = "";
    const fit = () => {
      const bar = document.querySelector<HTMLElement>("[data-terminalbar]");
      const barCs = bar ? getComputedStyle(bar) : null;
      const barH = bar && barCs && barCs.display !== "none" && barCs.position === "fixed" ? bar.getBoundingClientRect().height : 0;
      let below = 0;
      if (main) {
        const cs = getComputedStyle(main);
        below = (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      }
      // The pane's place in the document, whatever the page is scrolled to.
      const top = el.getBoundingClientRect().top + window.scrollY;
      const view = document.documentElement.clientHeight;
      const h = `${Math.max(0, Math.floor(view - top - Math.max(below, barH)))}px`;
      if (h === last) return;
      last = h;
      el.style.setProperty("--perps-fit-h", h);
    };
    fit();
    // <body> changes size when anything above the pane does (a banner) and
    // when the pane's own height is set: the second is a no-op (same value).
    const observer = new ResizeObserver(fit);
    observer.observe(document.body);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);
  return (
    <div
      ref={ref}
      data-perps-fit
      className="flex h-[calc(100dvh-5.5rem)] flex-col lg:h-[var(--perps-fit-h,calc(100vh-100px))]"
    >
      {children}
    </div>
  );
}
