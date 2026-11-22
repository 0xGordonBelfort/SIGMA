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
};

const INITIAL: PerpsSidebarState = {
  active: false,
  view: "markets",
  target: null,
  railMounted: false,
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
  if (mounts === 1) set({ active: true, view: "markets" });
  return () => {
    mounts -= 1;
    if (mounts === 0) set({ active: false, view: "markets" });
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
