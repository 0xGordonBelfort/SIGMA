// The left rail's Perps mode (founder 2026-11-21): while the Terminal's Perps
// tab is mounted IN THE SHELL, the rail is the page's LEFT COLUMN in place of
// the Sigma nav, and its top-right button cycles
//   perps → (Navigation) → nav → (collapse) → collapsed → (expand) → perps.
// WHAT THE COLUMN HOLDS (the perps mockup's Rounds 2 to 9, built 2026-12-06;
// it held the market list from 2026-11-21): the order book, which takes the
// height that is spare; the rail's own Create button and rank bar; the
// Confidence card; and the Max AI Signals card, whose body opens downward
// under the column's bottom edge. The market search and list are in the
// tab's right-hand column now. Everything but Create and the rank bar stays
// in PerpsTab (one instance each, its own state) and is portalled into the
// elements the rail hands over here: `bookTarget` above Create and
// `footTarget` under the rank bar, with `frameTarget` (the box around the
// column's scroller, which does not scroll) for the arrow on the seam.
// Nothing here is persisted: the rail's own collapse choice (LeftSidebar's
// NAV_CHOICE_KEY) is left untouched, so leaving Perps puts the rail back
// exactly as it was, and every mount of the tab starts on the perps column.
export type PerpsRailView = "perps" | "nav" | "collapsed";

export type PerpsSidebarState = {
  /** True while a shell-mounted Perps tab is on screen. */
  active: boolean;
  view: PerpsRailView;
  /** The rail's slot for the order book, while it is rendered. */
  bookTarget: HTMLElement | null;
  /** Its slot for the Confidence card and the Max AI Signals card. */
  footTarget: HTMLElement | null;
  /** The box around the column's scroller: what does not scroll. */
  frameTarget: HTMLElement | null;
  /** How far above the window's bottom edge the page's baseline is (the
   *  bottom of the tab's three columns), in px, as the tab measures it; null
   *  until it has. The rail's column ends there, so its last card is level
   *  with the tab strip and the Account card. */
  baseline: number | null;
  /** A rail (LeftSidebar) is mounted to take the column. Without one (a page
   *  that mounts the Terminal with no shell) the tab draws its own. */
  railMounted: boolean;
  /** The market search, shared by the list's own field and the app's top
   *  bar while Perps is on screen: typing in either filters the one list. */
  query: string;
  /** Bumped by Enter (top bar or the list's own field). */
  submitted: number;
  /** The last `submitted` the list has acted on (or dropped). While it is
   *  behind, an Enter is pending: a list that mounts later (still loading)
   *  acts on it then. New search text or a market picked by hand drops it. */
  handled: number;
};

const INITIAL: PerpsSidebarState = {
  active: false,
  view: "perps",
  bookTarget: null,
  footTarget: null,
  frameTarget: null,
  baseline: null,
  railMounted: false,
  query: "",
  submitted: 0,
  handled: 0,
};
let state: PerpsSidebarState = INITIAL;
let mounts = 0;
let rails = 0;
const listeners = new Set<() => void>();

function set(next: Partial<PerpsSidebarState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export function subscribePerpsSidebar(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export const getPerpsSidebar = () => state;
export const getPerpsSidebarServer = () => INITIAL;

/** Called by PerpsTab (shell mount only) from an effect; returns the cleanup. */
export function registerPerpsShell(): () => void {
  mounts += 1;
  if (mounts === 1) set({ active: true, view: "perps", query: "", handled: state.submitted });
  return () => {
    mounts -= 1;
    if (mounts === 0) set({ active: false, view: "perps", query: "", baseline: null, handled: state.submitted });
  };
}

/** Called by LeftSidebar from an effect; returns the cleanup. */
export function registerPerpsRail(): () => void {
  rails += 1;
  if (rails === 1) set({ railMounted: true });
  return () => {
    rails -= 1;
    if (rails === 0) set({ railMounted: false });
  };
}

export function setPerpsRailView(view: PerpsRailView) {
  if (state.view !== view) set({ view });
}

/** Ref callbacks for the rail's three hand-over elements. */
export function setPerpsBookTarget(el: HTMLElement | null) {
  if (state.bookTarget !== el) set({ bookTarget: el });
}
export function setPerpsFootTarget(el: HTMLElement | null) {
  if (state.footTarget !== el) set({ footTarget: el });
}
export function setPerpsFrameTarget(el: HTMLElement | null) {
  if (state.frameTarget !== el) set({ frameTarget: el });
}

/** The tab's measurement of where its columns end (see `baseline`). */
export function setPerpsBaseline(px: number | null) {
  if (state.baseline !== px) set({ baseline: px });
}

/** The market search's text. The list is in the tab's right-hand column,
 *  whatever the rail shows, so a search from the top bar changes nothing in
 *  the rail. An Enter still pending (the list waiting for its markets)
 *  belongs to the text it was pressed on, so new text drops it. */
export function setPerpsQuery(query: string) {
  if (state.query === query) return;
  const drop = state.submitted > state.handled ? { handled: state.submitted } : {};
  set({ query, ...drop });
}

/** A market picked by hand: any Enter still pending is dropped, so it cannot
 *  open something else a moment later. */
export function dropPerpsSubmit() {
  if (state.handled < state.submitted) set({ handled: state.submitted });
}

/** Enter in the top bar: the list opens its best match for the query. */
export function submitPerpsQuery() {
  set({ submitted: state.submitted + 1 });
}

/** The list has acted on every Enter up to `submitted`. */
export function markPerpsQueryHandled(submitted: number) {
  if (state.handled < submitted) set({ handled: submitted });
}
