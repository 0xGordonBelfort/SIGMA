"use client";

// DockUxContext — round 33: shell-level Docking Station presentation
// state. The dock column is either EXTENDED (the locked 520×910 shell
// visible, as it has always rendered) or RETRACTED (the column tweens to
// width 0 and only the Max orb floating in the header gap band marks its
// spot). The orb (MaxShellOrb) toggles the state on dock pages;
// DockColumn (AppShell) renders it.
//
// Arrival policy (round 33, items 4 + 5):
//   • The FIRST shell mount of a browser session — a hard page load —
//     arrives EXTENDED, so the dock shows exactly as before this round.
//   • Every later arrival starts RETRACTED:
//       – under the persistent (app)-layout AppShell, client-side
//         navigations keep the provider mounted, so the pathname effect
//         below retracts on every route change after the first;
//       – the dev previews mount AppShell per-page, so navigating
//         between them REMOUNTS the provider — the module-scope
//         first-mount flag catches that (a remount inside a live JS
//         session can only follow a client-side navigation).
//   A hard RELOAD is a fresh JS context, so it lands extended again.
//
// The state deliberately lives at the shell level (not in DockColumn)
// so it survives the dock column unmounting/remounting and so the orb —
// which renders elsewhere in the shell — can drive it.

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

interface DockUxValue {
  /** Whether the Docking Station column is extended (visible). */
  dockExtended: boolean;
  setDockExtended: (v: boolean) => void;
  toggleDock: () => void;
}

const DockUxCtx = createContext<DockUxValue | null>(null);

// Browser-session flag — flips true once any DockUxProvider has run its
// mount effect. Only ever written in the browser: the server must keep
// computing the same initial state (extended) for every request, and
// hydration then matches because the client's first mount also reads
// the flag as false.
let shellHasMounted = false;

export function DockUxProvider({ children }: { children: ReactNode }) {
  const [dockExtended, setDockExtended] = useState(
    () => typeof window === "undefined" || !shellHasMounted
  );
  useEffect(() => {
    shellHasMounted = true;
  }, []);

  // Persistent-shell case: the (app) layout keeps ONE AppShell across
  // client-side navigations, so the provider never remounts — retract
  // whenever the pathname CHANGES from the one we last saw. Compared
  // (not a boolean "first run" ref guard) because StrictMode's dev
  // effect replay re-runs this effect with refs intact — a plain guard
  // trips on the replay and retracts the dock on the initial load.
  const pathname = usePathname();
  const prevPath = useRef(pathname);
  useEffect(() => {
    if (prevPath.current === pathname) return;
    prevPath.current = pathname;
    setDockExtended(false);
  }, [pathname]);

  const value = useMemo(
    () => ({
      dockExtended,
      setDockExtended,
      toggleDock: () => setDockExtended((v) => !v),
    }),
    [dockExtended]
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
