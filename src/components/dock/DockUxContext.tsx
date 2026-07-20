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
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface DockUxValue {
  /** Whether the Docking Station column is extended (visible). */
  dockExtended: boolean;
  setDockExtended: (v: boolean) => void;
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
  const [pageDock, setPageDock] = useState(false);
  const [dockOverride, setDockOverride] = useState<ReactNode | null>(null);

  const value = useMemo(
    () => ({
      dockExtended,
      setDockExtended,
      toggleDock: () => setDockExtended(!dockExtended),
      pageDock,
      setPageDock,
      dockOverride,
      setDockOverride,
    }),
    [dockExtended, setDockExtended, pageDock, dockOverride]
  );
  return <DockUxCtx.Provider value={value}>{children}</DockUxCtx.Provider>;
}

const NO_PROVIDER_FALLBACK: DockUxValue = {
  dockExtended: true,
  setDockExtended: () => {},
  toggleDock: () => {},
  pageDock: false,
  setPageDock: () => {},
  dockOverride: null,
  setDockOverride: () => {},
};

/** Safe without a provider (the standalone preview shells mount the orb
 *  but have no dock column): reads as extended with no-op setters. */
export function useDockUx(): DockUxValue {
  return useContext(DockUxCtx) ?? NO_PROVIDER_FALLBACK;
}

/** Shared ≥1440px gate — the breakpoint where the dock column exists.
 *  Used by DockColumn, the orb, and the cue grids' 4/5-per-row budget. */
export function useWideDesktop(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1440px)");
    setWide(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return wide;
}
