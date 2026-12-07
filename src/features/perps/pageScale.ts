"use client";
// THE PERPS PAGE'S ONE SCALE FACTOR (founder, 2026-12-06: "Dynamic scaling
// across the whole perps page. Everything — columns, metrics, chart, order
// book, ticket, bottom tabs, price strip — scales proportionally as the
// viewport grows or shrinks … This holds from the current desktop size all
// the way down, but stop before mobile — mobile gets a completely different
// layout designed separately later."; and 2026-12-07: "Proportional scaling
// across the entire terminal, not just the ticket. Chart, order book,
// metrics strip, side bands, tabs, bottom bar — every element keeps its
// exact position and spacing ratio at any window size. Use a single scale
// factor tied to viewport width so nothing reflows or stacks. The mockup is
// the reference at full size; smaller screens are just that same layout
// shrunk uniformly.").
//
// The app-wide rule (2026-10-08): the SAME design at a smaller size, never a
// re-flow. The page is designed at a 1440px window; from there up it is
// drawn as designed (the chart, the order book and the market list take the
// extra room, as they always did). On a narrower window THE WHOLE TERMINAL
// is drawn at ONE factor, the window's width over 1440, down to 1024px,
// under which the tab is not mounted at all (LaunchpadPageLayout's
// PERPS_BLOCK_QUERY). A 1152 × 720 window is the 1440 × 900 page at 0.8,
// box for box.
//
// THE ONE EXCEPTION, kept on purpose: a window too SHORT for its width. The
// page's columns need 624px of their own (the ticket, the Account header
// and the market search over four rows of the list) under 221px of bars and
// rows, so a window whose height is under 845 times width / 1440 could not
// hold the page at the width's factor: the market list would lose its rows
// and the ticket its foot (founder, 2026-12-07: "everything shrinks together
// as one unit, columns keep their ratios, nothing overlaps or wraps"). There
// the factor is the height's instead, height / 845, and the chart takes the
// width that leaves. A window of the design's shape, or taller, never meets
// it.
// UNTIL 2026-12-07 the shell's bars (the top bar, the tab row, the bottom
// bar) and the page's own paddings were NOT drawn at the factor, so they
// took a larger share of a smaller window, the height rule above bound on
// almost every window (a 1024 × 640 one was drawn at 0.671, not 0.711) and
// nothing under them sat where it does at full size.
//
// HOW IT IS APPLIED. The factor is one CSS variable on the document's root,
// `--perps-k`, set while the tab is mounted (PerpsTab) and removed when it is
// not, so nothing else in the app ever sees it (with it goes the attribute
// `data-perps-scaled`, for the few rules that are a breakpoint's and must
// hold still while the page is drawn smaller):
//   • the self-contained blocks are ZOOMED by it, each at its own root: the
//     shell's top bar (SigmaTopBar) and tab row (LaunchpadPageLayout), the
//     left column's stack (LeftSidebar's perps column, whose rail is that
//     much narrower), the right-hand column's stack (and its grid track),
//     the tab strip and its panel (ActivityTabs), and the bottom bar's two
//     clusters (TerminalBottomBar). CSS zoom scales the layout box too, so
//     nothing spills;
//   • what is a frame, a scroller or a gap is not zoomed; its lengths are
//     the design's TIMES the variable: the shell's main paddings
//     (AppShell), the bottom bar's height, and in PerpsTab the page's
//     padding and gaps, the strip's height, the chart card's padding and the
//     arrows on the seams;
//   • the header strip's row takes it too, with its own fit (PerpsTab's
//     useStripFit).
// THE CHART IS NOT ZOOMED, and neither is any scroller or frame. The chart
// library reads the pointer in the window's own pixels (clientX less its
// box's left edge), so under a zoomed ancestor the crosshair would run away
// from the pointer; and the page's scroll and seam code compares measured
// boxes with scroll offsets, which only agree in an unzoomed scroller. So the
// columns' scrollers and the chart keep true pixels: the chart takes the
// room the columns leave, which is its design share once everything round it
// is drawn at the factor, and what is drawn IN it follows the factor through
// its own options: its type, its toolbar row and the metrics strip under it
// (ChartStage's `scale`, MaxChart's `fontScale`, FundingView's `scale`), the
// candles' gap, the side bands, the trader tags and the cards over them.
//
// This file must never: measure anything but the window (what the shell
// takes beyond the known bars is handed to it), or decide what is zoomed
// (the consumers above do).
import { useSyncExternalStore } from "react";

/** The window width the page is designed at. */
export const PERPS_DESIGN_W = 1440;
/** Under this the tab is not mounted (phones and tablets are blocked), so
 *  nothing is scaled: the stacked arrangement behind the development door
 *  keeps its own sizes. */
export const PERPS_MIN_W = 1024;
/** The CSS variable the zoomed blocks read. Absent means 1. */
export const PERPS_SCALE_VAR = "--perps-k";
/** The root's attribute while the page is drawn smaller: for the rules that
 *  are a breakpoint's (a label that gives way under 1280px, say) and must
 *  hold still while the terminal is the design's own, shrunk. */
export const PERPS_SCALED_ATTR = "data-perps-scaled";
/** The classes of a block that is drawn at the page's factor, from `lg`. */
export const PERPS_ZOOM = "lg:[zoom:var(--perps-k,1)]";

/** The height the page's columns need: the 619px they have at the smallest
 *  window the design holds at as designed (1440 × 840), where the ticket,
 *  the Account header and the market search over four rows of the list fit
 *  exactly, and 5px over. The factor is rounded and the zoomed cards land on
 *  whole pixels, and with nothing to spare the list came up 2px short of its
 *  fourth row at some windows. */
export const PERPS_PANE_MIN_H = 624;
/** What the window gives up above and below the columns at full size, all
 *  of it drawn at the factor: the shell's top bar (60), its main area's top
 *  padding (16), the tab row (56), the page's own top padding, strip and gap
 *  (4 + 33 + 12), and under the columns the page's padding (16) and the
 *  shell's bottom bar (24). */
export const PERPS_CHROME_H = 221;
/** The smallest the page is ever drawn (the app-wide rule's floor). */
export const PERPS_SCALE_MIN = 0.5;

/** The factor for a window `width` by `height` px: 1 at the design width and
 *  over (and under the breakpoint), and otherwise the width over the design
 *  width, unless the window is too short to hold the page at that (see the
 *  file's head), where it is the height over what the page needs at full
 *  size. `extra`: height the shell takes that is NOT drawn at the factor (a
 *  banner over the page), which the page cannot have. A height that is not
 *  known yet counts as enough. To three places, so a one-pixel drag is not a
 *  new value on every frame. */
export function perpsScaleFor(width: number, height?: number | null, extra = 0): number {
  if (!Number.isFinite(width) || width < PERPS_MIN_W) return 1;
  const byWidth = width >= PERPS_DESIGN_W ? 1 : width / PERPS_DESIGN_W;
  const tall = typeof height === "number" && Number.isFinite(height) && height > 0 ? height : null;
  const taken = Number.isFinite(extra) && extra > 0 ? extra : 0;
  const byHeight = tall === null ? 1 : Math.min(1, Math.max(0, tall - taken) / (PERPS_CHROME_H + PERPS_PANE_MIN_H));
  return Math.max(PERPS_SCALE_MIN, Math.round(Math.min(byWidth, byHeight) * 1000) / 1000);
}

/** What the shell takes that is not drawn at the factor, from one
 *  measurement: the window's height less the columns' and less the known
 *  bars at the factor in use. Nothing as the page is built, so anything
 *  under 6px is rounding and counts as nothing, and the rest is taken in
 *  steps of 4px, so a pixel of rounding cannot move the factor back and
 *  forth. */
export function perpsShellExtra(windowHeight: number, paneHeight: number, factor: number): number {
  const spare = windowHeight - paneHeight - PERPS_CHROME_H * factor;
  return Number.isFinite(spare) && spare >= 6 ? Math.round(spare / 4) * 4 : 0;
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
// The window's own size, scrollbars included: what the page's breakpoints
// (media queries) go by. The document's client width is that less a
// scrollbar, and at 1024px it would read under the breakpoint while the
// `lg` layout is on. One string, so the store's snapshot is a primitive.
const readSize = () => `${window.innerWidth}x${window.innerHeight}`;
const sizeOnServer = () => `${PERPS_DESIGN_W}x0`;

/** The page's factor for this window, kept current as it is resized.
 *  `extra` is perpsShellExtra's measurement (0 until measured). */
export function usePerpsScale(extra = 0): number {
  const [width, height] = useSyncExternalStore(subscribe, readSize, sizeOnServer).split("x").map(Number);
  return perpsScaleFor(width, height > 0 ? height : null, extra);
}
