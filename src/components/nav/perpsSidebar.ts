// The left rail's Perps mode (founder 2026-11-21): while the Terminal's Perps
// tab is mounted IN THE SHELL, the rail shows the perps market list in place
// of the Sigma nav, and its top-right button cycles
//   markets → (Navigation) → nav → (collapse) → collapsed → (expand) → markets.
// The market list itself stays in PerpsTab (one instance, its own state) and
// is portalled into the element the rail hands over here (`target`).
// Nothing here is persisted: the rail's own collapse choice (LeftSidebar's
// NAV_CHOICE_KEY) is left untouched, so leaving Perps puts the rail back
// exactly as it was, and every mount of the tab starts on the market list.
export type PerpsRailView = "markets" | "nav" | "collapsed";

export type PerpsSidebarState = {
  /** True while a shell-mounted Perps tab is on screen. */
  active: boolean;
  view: PerpsRailView;
  /** The rail's market-list slot, while it is rendered. */
  target: HTMLElement | null;
  /** A rail (LeftSidebar) is mounted to take the list. Without one (a page
   *  that mounts the Terminal with no shell) the tab keeps its own column. */
  railMounted: boolean;
  /** The market search, shared by the rail's own field and the app's top
   *  bar while Perps is on screen: typing in either filters the one list. */
  query: string;
  /** Bumped by Enter (top bar or the list's own field). */
  submitted: number;
  /** The last `submitted` the list has acted on (or dropped). While it is
   *  behind, an Enter is pending: a list that mounts later (the rail was on
   *  Navigation or collapsed, or still loading) acts on it then. New search
   *  text or a market picked by hand drops it. */
  handled: number;
};

const INITIAL: PerpsSidebarState = {
  active: false,
  view: "markets",
  target: null,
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
  if (mounts === 1) set({ active: true, view: "markets", query: "", handled: state.submitted });
  return () => {
    mounts -= 1;
    if (mounts === 0) set({ active: false, view: "markets", query: "", handled: state.submitted });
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

/** Ref callback for the rail's market-list slot. */
export function setPerpsSidebarTarget(el: HTMLElement | null) {
  if (state.target !== el) set({ target: el });
}

/** The market search's text. A search from the top bar brings the rail back
 *  to the market list (from Navigation or collapsed), where the results are.
 *  An Enter still pending (the list waiting for its markets) belongs to the
 *  text it was pressed on, so new text drops it. */
export function setPerpsQuery(query: string) {
  if (state.query === query) return;
  const drop = state.submitted > state.handled ? { handled: state.submitted } : {};
  set(query.trim() && state.view !== "markets" ? { query, view: "markets", ...drop } : { query, ...drop });
}

/** A market picked by hand: any Enter still pending is dropped, so it cannot
 *  open something else a moment later. */
export function dropPerpsSubmit() {
  if (state.handled < state.submitted) set({ handled: state.submitted });
}

/** Enter in the top bar: the list opens its best match for the query. */
export function submitPerpsQuery() {
  set({ submitted: state.submitted + 1, ...(state.view !== "markets" ? { view: "markets" as const } : {}) });
}

/** The list has acted on every Enter up to `submitted`. */
export function markPerpsQueryHandled(submitted: number) {
  if (state.handled < submitted) set({ handled: submitted });
}
