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
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface DockUxValue {
  /** Whether the Docking Station column is extended (visible). */
  dockExtended: boolean;
  setDockExtended: (v: boolean) => void;
  toggleDock: () => void;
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

  const value = useMemo(
    () => ({
      dockExtended,
      setDockExtended,
      toggleDock: () => setDockExtended(!dockExtended),
    }),
    [dockExtended, setDockExtended]
  );
  return <DockUxCtx.Provider value={value}>{children}</DockUxCtx.Provider>;
}

const NO_PROVIDER_FALLBACK: DockUxValue = {
  dockExtended: true,
  setDockExtended: () => {},
  toggleDock: () => {},
};

/** Safe without a provider (the standalone preview shells mount the orb
 *  but have no dock column): reads as extended with no-op setters. */
export function useDockUx(): DockUxValue {
  return useContext(DockUxCtx) ?? NO_PROVIDER_FALLBACK;
}
