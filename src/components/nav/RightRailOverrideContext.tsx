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
}

const Ctx = createContext<RightRailOverrideContextValue>({
  rightRail: null,
  setRightRail: () => {},
});

export function RightRailOverrideProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [rightRail, setRightRailState] = useState<ReactNode | null>(null);
  const setRightRail = useCallback((node: ReactNode | null) => {
    setRightRailState(node);
  }, []);
  // Memoize so AppShell consumers don't re-render on every parent tick.
  // The setter is already useCallback-stable; rightRail flips only when
  // a page explicitly overrides.
  const value = useMemo(
    () => ({ rightRail, setRightRail }),
    [rightRail, setRightRail]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRightRailOverride() {
  return useContext(Ctx);
}
