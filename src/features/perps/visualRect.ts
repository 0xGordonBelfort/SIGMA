// AN ELEMENT'S BOX IN THE WINDOW'S OWN PIXELS, IN EVERY BROWSER.
//
// The perps page draws its self-contained blocks with CSS `zoom` and leaves
// its frames and scrollers unzoomed (pageScale.ts). The arrows on the seams
// and the columns' scroll code compare the boxes of both: where a card
// inside a zoomed column is, against the unzoomed column it scrolls in.
// Browsers do not agree on what getBoundingClientRect() says for an element
// inside a zoomed block:
//   • Chrome (128 and later) and Firefox report the box as it is on screen.
//   • Safari, through 17 at the least, reports it in the element's OWN
//     units: the screen box DIVIDED by the zoom the element is drawn at. A
//     card 700px down the window, in a column drawn at 0.97, reads 721.6.
// So a subtraction that is right in Chrome is out in Safari by the zoom's
// share of the distance from the window's top, as soon as the page is drawn
// at anything but 1. Founder, 2026-12-08, of a MacBook 13-inch (Safari 17.6,
// a 1440 × 820 window, so the page at 0.97): the arrows were "sitting in the
// middle of the Holders, MAX AI Signals, and Account bubbles and overlapping
// text instead of centering in the gap between bubbles like they do on the
// Mac Mini". Each sat about 20px under its seam, inside the card below.
//
// visualRect(el) is the box on screen in both. It asks the browser once
// which kind it is (a 10px box inside `zoom: 2` reads 20 or 10) and, for the
// second kind, puts the zoom back. Where the browser already reports the
// screen box it is getBoundingClientRect() and nothing else, so nothing
// changes there.
//
// Use it wherever the boxes of an element inside a zoomed block and one
// outside it meet. Lengths that never leave one element's own units
// (offsetWidth, clientHeight, scrollTop) are the same everywhere and need
// nothing.
//
// The arithmetic is pure (scaleRect, reportsOwnUnits) and
// visualRect.check.ts runs it; the two functions that touch the page are the
// probe and visualRect itself.

export interface VisualRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** A box reported in an element's own units, as the box on screen. Safari
 *  divides the box's place IN THE DOCUMENT by the zoom and then takes the
 *  document's scroll off, so the scroll is put back before the zoom is and
 *  taken off again after (both 0 on the perps page, whose document never
 *  scrolls). */
export function scaleRect(
  r: { left: number; top: number; width: number; height: number },
  zoom: number,
  scrollX = 0,
  scrollY = 0
): VisualRect {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const left = (r.left + scrollX) * z - scrollX;
  const top = (r.top + scrollY) * z - scrollY;
  const width = r.width * z;
  const height = r.height * z;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

/** What the probe's reading means: the width a 10px box inside `zoom: 2`
 *  reported. 20 is the box on screen; 10 is the box in its own units (and
 *  what a browser with no `zoom` at all reports, where there is then no zoom
 *  to put back either). */
export function reportsOwnUnits(probeWidth: number): boolean {
  return Number.isFinite(probeWidth) && probeWidth > 0 && probeWidth < 15;
}

let ownUnits: boolean | null = null;

/** Asked of the browser once. Before there is a page to ask, the answer is
 *  "the screen box" and it is asked again later. */
function browserReportsOwnUnits(): boolean {
  if (ownUnits !== null) return ownUnits;
  if (typeof document === "undefined" || !document.body) return false;
  const outer = document.createElement("div");
  outer.setAttribute("aria-hidden", "true");
  outer.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;zoom:2";
  const inner = document.createElement("div");
  inner.style.cssText = "width:10px;height:10px";
  outer.appendChild(inner);
  document.body.appendChild(outer);
  const width = inner.getBoundingClientRect().width;
  outer.remove();
  ownUnits = reportsOwnUnits(width);
  return ownUnits;
}

/** A computed `zoom` as a factor: "0.97", or "97%" where a browser keeps
 *  the percentage; 1 for anything that is not a zoom ("normal", nothing). */
export function zoomFactor(computed: string | null | undefined): number {
  const text = (computed ?? "").trim();
  const n = parseFloat(text);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return text.endsWith("%") ? n / 100 : n;
}

/** The zoom an element is drawn at: its own and every ancestor's. */
export function zoomOf(el: Element): number {
  let zoom = 1;
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    // By name, and by the property where a browser exposes it only there.
    zoom *= zoomFactor(style.getPropertyValue("zoom") || (style as CSSStyleDeclaration & { zoom?: string }).zoom);
  }
  return zoom;
}

/** The element's box in the window's own pixels. */
export function visualRect(el: Element): VisualRect {
  const r = el.getBoundingClientRect();
  if (!browserReportsOwnUnits()) return r;
  const zoom = zoomOf(el);
  return zoom === 1 ? r : scaleRect(r, zoom, window.scrollX, window.scrollY);
}

/** For checks and for a page that must be asked again (a test that swaps
 *  the browser's behaviour): forget what the probe said. */
export function forgetVisualRectProbe() {
  ownUnits = null;
}
