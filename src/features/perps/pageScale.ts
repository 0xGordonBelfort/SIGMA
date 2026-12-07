"use client";
// THE PERPS PAGE'S ONE SCALE FACTOR (founder, 2026-12-06: "Dynamic scaling
// across the whole perps page. Everything — columns, metrics, chart, order
// book, ticket, bottom tabs, price strip — scales proportionally as the
// viewport grows or shrinks … This holds from the current desktop size all
// the way down, but stop before mobile — mobile gets a completely different
// layout designed separately later.").
//
// The app-wide rule (2026-10-08): the SAME design at a smaller size, never a
// re-flow. The page is designed at a 1440px window; from there up it is drawn
// as designed (the chart, the order book and the market list take the extra
// room, as they always did). Under 1440 everything is drawn at
// k = window width / 1440, down to 1024px, under which the tab is not mounted
// at all (LaunchpadPageLayout's PERPS_BLOCK_QUERY).
//
// HOW IT IS APPLIED. The factor is one CSS variable on the document's root,
// `--perps-k`, set while the tab is mounted (PerpsTab) and removed when it is
// not, so nothing else in the app ever sees it:
//   • the three self-contained blocks are ZOOMED by it, each at its own
//     root: the left column's stack (LeftSidebar's perps column, whose rail
//     is that much narrower), the right-hand column's stack (and its grid
//     track), and the tab strip and its panel (ActivityTabs). CSS zoom scales
//     the layout box too, so nothing spills;
//   • the header strip's row takes it too, with its own fit (PerpsTab's
//     useStripFit);
//   • the four-price strip at the foot of the page scales its two clusters,
//     and starts where the narrower rail ends (TerminalBottomBar).
// THE CHART IS NOT ZOOMED, and neither is any scroller or frame. The chart
// library reads the pointer in the window's own pixels (clientX less its
// box's left edge), so under a zoomed ancestor the crosshair would run away
// from the pointer; and the page's scroll and seam code compares measured
// boxes with scroll offsets, which only agree in an unzoomed scroller. So the
// columns' scrollers and the chart keep true pixels: the chart simply takes
// the room the narrower columns leave, and its own type and its toolbar row
// are drawn at the same factor through their own options (ChartStage's
// `scale`, MaxChart's `fontScale`, FundingView's `scale`).
//
// This file must never: read anything but the window's width, or decide
// what is zoomed (the consumers above do).
import { useSyncExternalStore } from "react";

/** The window width the page is designed at. */
export const PERPS_DESIGN_W = 1440;
/** Under this the tab is not mounted (phones and tablets are blocked), so
 *  nothing is scaled: the stacked arrangement behind the development door
 *  keeps its own sizes. */
export const PERPS_MIN_W = 1024;
/** The CSS variable the zoomed blocks read. Absent means 1. */
export const PERPS_SCALE_VAR = "--perps-k";
/** The classes of a block that is drawn at the page's factor, from `lg`. */
export const PERPS_ZOOM = "lg:[zoom:var(--perps-k,1)]";

/** The factor for a window `width` px wide: 1 at the design width and over
 *  (and under the breakpoint), the width over the design width between. To
 *  three places, so a one-pixel drag is not a new value on every frame. */
export function perpsScaleFor(width: number): number {
  if (!Number.isFinite(width) || width >= PERPS_DESIGN_W || width < PERPS_MIN_W) return 1;
  return Math.round((width / PERPS_DESIGN_W) * 1000) / 1000;
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
// The window's own width, scrollbars included: what the page's breakpoints
// (media queries) go by. The document's client width is that less a
// scrollbar, and at 1024px it would read under the breakpoint while the
// `lg` layout is on.
const read = () => perpsScaleFor(window.innerWidth);
const onServer = () => 1;

/** The page's factor for this window, kept current as it is resized. */
export function usePerpsScale(): number {
  return useSyncExternalStore(subscribe, read, onServer);
}
