"use client";

// Lets a page take over AppShell's right-sidebar slot with its own
// custom content (e.g. the prediction-markets page's dynamic trade
// + stats rail). Default-null context value means "no override —
// render the standard RightSidebar."
//
// Usage from a page client component:
//
//   const { setRightRail } = useRightRailOverride();
//   useEffect(() => {
//     setRightRail(<MyCustomRail … />);
//     return () => setRightRail(null);
//   }, [setRightRail, /* dependencies that affect the rail's render */]);
//
// AppShell reads the override and falls back to <RightSidebar /> when
// null. Cleaner than per-route conditionals in AppShell — adding new
// override consumers requires zero changes to AppShell itself.

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface RightRailOverrideContextValue {
  /** Current override JSX. AppShell reads this; consumers should not. */
  rightRail: ReactNode | null;
  /** Setter — pass null to clear. */
  setRightRail: (node: ReactNode | null) => void;
  /** Whether the main column should expand to fill the available width
   *  (dropping the X/Twitter-density max-w cap) and the floating compose
   *  FAB should hide. Set true by full-width surfaces like the Create
   *  New Coin flow, which is state-driven (not a route) so AppShell can't
   *  detect it by pathname. */
  wideMode: boolean;
  setWideMode: (v: boolean) => void;
  /** Round 29 (ws3): override rails are HIDDEN by default — a slim edge
   *  toggle in RightRailSlot slides them out/in (~300ms). Pages read this
   *  to adapt their layout (the Terminal cue grids drop 5→4 per row while
   *  the rail is out so cards keep their size). */
  railOpen: boolean;
  setRailOpen: (v: boolean) => void;
}

const Ctx = createContext<RightRailOverrideContextValue>({
  rightRail: null,
  setRightRail: () => {},
  wideMode: false,
  setWideMode: () => {},
  railOpen: false,
  setRailOpen: () => {},
});

export function RightRailOverrideProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [rightRail, setRightRailState] = useState<ReactNode | null>(null);
  const [wideMode, setWideModeState] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const setRightRail = useCallback((node: ReactNode | null) => {
    setRightRailState(node);
  }, []);
  const setWideMode = useCallback((v: boolean) => {
    setWideModeState(v);
  }, []);
  // Memoize so AppShell consumers don't re-render on every parent tick.
  // The setters are already useCallback-stable; values flip only when a
  // page explicitly overrides.
  const value = useMemo(
    () => ({ rightRail, setRightRail, wideMode, setWideMode, railOpen, setRailOpen }),
    [rightRail, setRightRail, wideMode, setWideMode, railOpen]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRightRailOverride() {
  return useContext(Ctx);
}
