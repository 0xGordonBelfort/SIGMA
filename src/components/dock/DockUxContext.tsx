"use client";

// DockUxContext — round 33: shell-level Docking Station presentation
// state. The dock column is either EXTENDED (the locked 520×910 shell
// visible) or RETRACTED (the column tweens to width 0 and only the Max
// orb in the header gap band marks its spot). The orb (MaxShellOrb)
// toggles the state on dock pages; DockColumn (AppShell) renders it.
//
// Arrival policy (round 34, item 2 — REPLACES round 33's
// retract-on-navigation rule):
//   • Dock-bearing pages arrive with the dock EXTENDED by default —
//     every arrival, hard load or client-side, so the dock's content
//     (Live Tokens first) is immediately visible.
//   • The orb is the manual toggle, and the user's explicit choice is
//     REMEMBERED for the rest of the browser session: retract once and
//     every subsequent arrival stays retracted until the user
//     re-extends (and vice versa). The choice lives in a module-scope
//     flag, so it survives both the persistent (app)-layout shell
//     (plain state would too) AND the dev previews' per-page AppShell
//     remounts. A hard reload is a fresh JS context — back to the
//     extended default.
//
// The state deliberately lives at the shell level (not in DockColumn)
// so it survives the dock column unmounting/remounting and so the orb —
// which renders elsewhere in the shell — can drive it.

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

interface DockUxValue {
  /** Whether the Docking Station column is extended (visible). */
  dockExtended: boolean;
  /** False when read through the no-provider fallback (standalone preview
   *  shells) — layout that depends on a REAL dock column must gate on
   *  this, or the fallback's `dockExtended: true` fakes an open dock that
   *  isn't there. */
  providerPresent: boolean;
  setDockExtended: (v: boolean) => void;
  /** Page-scoped open state. null = no opinion, fall back to the session
   *  value. A page sets this on mount and clears it on unmount; it is
   *  OUTRANKED the moment the viewer works the orb themselves. Never write
   *  the session value from a page — see the note in the provider. */
  pageDockExtended: boolean | null;
  setPageDockExtended: (v: boolean | null) => void;
  /** Page-scoped OVERLAY request. When true, an extended dock floats OVER
   *  the middle column instead of taking 544px out of the flex row.
   *
   *  Founder 2026-10-11, about /diamonds: "When opened, it extends with a
   *  soft gradient blur over the middle column instead of scrunching the
   *  layout." Routed through this context rather than read from ?tab= in
   *  AppShell on purpose — AppShell is the (app) group's client shell, and
   *  a useSearchParams() there can force a client-render bailout for every
   *  route in the group. */
  pageDockOverlay: boolean;
  setPageDockOverlay: (v: boolean) => void;
  toggleDock: () => void;
  /** Round 35 (item 4): a PAGE-requested dock column — the Terminal's
   *  Creators/Pre-Sales/Predictions tabs mount the dock on /launchpad
   *  (not a DOCK_PAGE_PREFIXES route) by registering here. DockColumn
   *  renders when EITHER the route or the page asks for it; the orb
   *  toggles in both cases. */
  pageDock: boolean;
  setPageDock: (v: boolean) => void;
  /** Round 35 (item 4): page-owned SEMI-EXPANDED dock content (the
   *  in-dock ticket views). While non-null, DockColumn renders this
   *  INSTEAD of the module stack (which stays mounted, CSS-hidden, so
   *  its state survives). Cleared by the owning page on deselect /
   *  unmount. */
  dockOverride: ReactNode | null;
  setDockOverride: (node: ReactNode | null) => void;
  /** Module ids the CURRENT PAGE asks the dock to hide from its stack
   *  (founder 2026-08-24: the Terminal's Predictions tab must not show
   *  the dock's own Predictions module beside itself — the same content
   *  twice). RENDER-time filter only: the user's saved stack is never
   *  edited and no PUT fires; leaving the page restores the module.
   *  Cleared by the owning page on unmount. */
  hiddenDockModules: readonly string[];
  setHiddenDockModules: (ids: readonly string[]) => void;
}

const DockUxCtx = createContext<DockUxValue | null>(null);

// The session's dock preference. Starts extended (the default); only a
// user toggle writes it — and only in the browser, so SSR keeps
// computing the same deterministic initial state for every request
// (hydration then matches: the client's first read is also `true`
// until the user has toggled).
let sessionDockExtended = true;

export function DockUxProvider({ children }: { children: ReactNode }) {
  const [dockExtended, setState] = useState(
    () => typeof window === "undefined" || sessionDockExtended
  );
  const setDockExtended = useCallback((v: boolean) => {
    sessionDockExtended = v;
    setState(v);
  }, []);

  /* ── PAGE-SCOPED OPEN STATE ────────────────────────────────────────
     ⚠️ A PAGE MUST NEVER CALL setDockExtended. That setter writes the
     module-scope `sessionDockExtended` above, so a page that closed the
     dock for itself would leave it shut on /feed and every other dock
     page for the rest of the session. /diamonds needs "closed on the
     Diamonds tab, open on Collections", which is a PAGE preference with a
     lifetime of one route.

     `pageDockExtended` is that: null means "no opinion, use the session
     value", and the EFFECTIVE value is published under the existing name
     `dockExtended` so all consumers read the right answer with no call-site
     edits.

     ⚠️ HOW THE VIEWER OUTRANKS THE PAGE — AND WHY IT IS NULL-CLEARING
     RATHER THAN A FLAG. This was a `userOverrode` ref, and a ref was the
     wrong instrument twice over. Mutating it renders nothing, so the orb's
     FIRST click on a page-closed dock was a dead click: effective was false
     while `dockExtended` was still true, so `setDockExtended(!effective)`
     called setState(true) on a value that was already true, React bailed
     out, and the dock stayed shut. And because the ref only shadowed the
     page opinion rather than clearing it, `setDockExtended(true)` from the
     open-in-dock paths (useDockOrModal, the left-nav handoff) stayed
     outranked by a page that said false — those would have silently stopped
     working on /diamonds.

     So: ANY write to the session value CLEARS the page opinion. The viewer
     working the orb, or anything calling setDockExtended, ends the page's
     say until the next page/tab change re-asserts it. One state machine,
     no shadow flag, and both failure modes go with it. */
  const [pageDockExtended, setPageDockExtendedState] = useState<boolean | null>(
    null
  );
  const setPageDockExtended = useCallback((v: boolean | null) => {
    setPageDockExtendedState(v);
  }, []);
  const effectiveExtended = pageDockExtended ?? dockExtended;
  const [pageDockOverlay, setPageDockOverlay] = useState(false);
  const [pageDock, setPageDock] = useState(false);
  const [dockOverride, setDockOverride] = useState<ReactNode | null>(null);
  const [hiddenDockModules, setHiddenDockModules] = useState<readonly string[]>(
    []
  );

  /* Writing the session value ends the page's opinion — see the note above.
     Both the orb and every setDockExtended caller go through here. */
  const setDockExtendedAndClearPage = useCallback(
    (v: boolean) => {
      setPageDockExtendedState(null);
      setDockExtended(v);
    },
    [setDockExtended]
  );

  const value = useMemo(
    () => ({
      dockExtended: effectiveExtended,
      providerPresent: true,
      setDockExtended: setDockExtendedAndClearPage,
      toggleDock: () => setDockExtendedAndClearPage(!effectiveExtended),
      pageDockExtended,
      setPageDockExtended,
      pageDockOverlay,
      setPageDockOverlay,
      pageDock,
      setPageDock,
      dockOverride,
      setDockOverride,
      hiddenDockModules,
      setHiddenDockModules,
    }),
    /* ⚠️ EVERY VALUE READ IN THE BODY ABOVE MUST BE IN HERE. This array used
       to be [dockExtended, setDockExtended, pageDock, dockOverride,
       hiddenDockModules] — it was never updated when the page-scoped state
       was added, so the memo returned the CACHED object, the Provider got an
       identical value, no consumer re-rendered, and `dockExtended` stayed at
       its first-render `true` forever. That one stale array is why the
       tab-aware dock shipped twice and appeared to do nothing both times. */
    [
      effectiveExtended,
      setDockExtendedAndClearPage,
      pageDockExtended,
      setPageDockExtended,
      pageDockOverlay,
      setPageDockOverlay,
      pageDock,
      dockOverride,
      hiddenDockModules,
    ]
  );
  return <DockUxCtx.Provider value={value}>{children}</DockUxCtx.Provider>;
}

const NO_PROVIDER_FALLBACK: DockUxValue = {
  dockExtended: true,
  providerPresent: false,
  setDockExtended: () => {},
  toggleDock: () => {},
  pageDockExtended: null,
  setPageDockExtended: () => {},
  pageDockOverlay: false,
  setPageDockOverlay: () => {},
  pageDock: false,
  setPageDock: () => {},
  dockOverride: null,
  setDockOverride: () => {},
  hiddenDockModules: [],
  setHiddenDockModules: () => {},
};

/** Safe without a provider (the standalone preview shells mount the orb
 *  but have no dock column): reads as extended with no-op setters. */
export function useDockUx(): DockUxValue {
  return useContext(DockUxCtx) ?? NO_PROVIDER_FALLBACK;
}

/** The breakpoint where the dock column exists. Founder 2026-08-27: the
 *  Docking Station must be reachable on ANY desktop/laptop down to a
 *  13" MacBook Pro (1280 logical) — layout shrinks (nav collapses to
 *  76px, main column narrows) rather than dropping the dock; only
 *  mobile (designed last) goes dockless. Fit math: 76 nav + 544 dock
 *  leaves ≥580px for the main column at this floor.
 *  ⚠️ CSS twins live in AppShell (`min-[1200px]:` on the dock column +
 *  main-column cap) — change them in lockstep with this constant. */
export const DOCK_MIN_WIDTH_PX = 1200;

/** Shared dock-breakpoint gate (≥1200px — see DOCK_MIN_WIDTH_PX).
 *  Used by DockColumn, the orb, and the cue grids' 4/5-per-row budget. */
export function useWideDesktop(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(`(min-width: ${DOCK_MIN_WIDTH_PX}px)`);
    setWide(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return wide;
}

/** Round 42 — the SECOND cue-grid breakpoint: while the dock is OPEN the
 *  Terminal grids run 3 per row below this width and 4 at or above it.
 *  (Dock CLOSED is always 5; that step needs no width gate because the
 *  full-width column can carry 5 everywhere the Terminal renders.)
 *
 *  ── Why 1850, measured ───────────────────────────────────────────────
 *  The board column is everything the left nav (288px) and the dock
 *  (520px + gutters) leave behind. Measured live on
 *  /trenches-preview → Creators with the dock extended, the grid element
 *  is exactly `viewport − 877` wide at every width sampled (563px @1440,
 *  803px @1680, 1043px @1920). The grid carries px-[60px] and a 16px
 *  column gap, so:
 *      4-col track = (viewport − 1045) / 4
 *      3-col track = (viewport − 1029) / 3
 *  Sampled 4-col tracks: 98.75px @1440, 158.75px @1680, 218.75px @1920.
 *  98.75px is the founder's complaint in one number — the cue card's own
 *  LOCKED grammar (CUE_GRID_CLASS) declares a 200px minimum track, so a
 *  1440px screen with the dock open was rendering cards at HALF their
 *  designed floor.
 *
 *  Solving `(viewport − 1045) / 4 ≥ 200` gives viewport ≥ 1845, rounded
 *  up to 1850 (track = 201.25px — the first width where four cards are
 *  still legal-size). Below it three cards are always the wider tile:
 *  137px @1440, 217px @1680, 254px @1792, 273px @1849 — and from ~1584
 *  up they clear 184.6px, which is what the ALREADY-SHIPPED dock-closed
 *  5-col layout yields at 1440 (the dock minimum when this was measured;
 *  the gate is DOCK_MIN_WIDTH_PX = 1200 now), i.e.
 *  the narrowest card width already accepted in production.
 *
 *  ⚠️ This number is duplicated as the literal `min-[1850px]:` inside
 *  CUE_GRID_DOCK_OPEN_CLASS (PageChrome.tsx). It has to be: Tailwind's
 *  JIT scans source text and cannot see a template literal. Change one,
 *  change the other. */
export const DOCK_GRID_4COL_MIN_PX = 1850;

/** Whether the dock-open cue grid is currently showing FOUR columns
 *  rather than three.
 *
 *  The visual step is done in CSS (one class, one media query) so that
 *  dragging a window across the threshold reflows instantly with no
 *  React work. This hook exists ONLY so the grids' `data-cols` test hook
 *  can report the truth — an attribute cannot be set by a media query.
 *  Like useWideDesktop it starts false on the server and on the first
 *  client render, then settles in the mount effect. */
export function useDockGridFourCol(): boolean {
  const [four, setFour] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(`(min-width: ${DOCK_GRID_4COL_MIN_PX}px)`);
    setFour(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setFour(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return four;
}
