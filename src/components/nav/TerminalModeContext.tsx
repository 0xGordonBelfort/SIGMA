"use client";

// Terminal "mode" — lets a page flip the whole shell's accent theme. The
// Liquidity Pools view sets `liquidityMode` true, which tags the AppShell
// root with a `liquidity-theme` class; globals.css then re-skins every green
// accent (left nav, bottom bar, Create button, etc.) to blue while that
// class is present. Everything reverts to green when it's cleared.

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface TerminalModeValue {
  liquidityMode: boolean;
  setLiquidityMode: (v: boolean) => void;
}

const Ctx = createContext<TerminalModeValue>({
  liquidityMode: false,
  setLiquidityMode: () => {},
});

export function TerminalModeProvider({ children }: { children: ReactNode }) {
  const [liquidityMode, setLiquidityModeState] = useState(false);
  const setLiquidityMode = useCallback((v: boolean) => {
    setLiquidityModeState(v);
  }, []);
  const value = useMemo(
    () => ({ liquidityMode, setLiquidityMode }),
    [liquidityMode, setLiquidityMode]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTerminalMode() {
  return useContext(Ctx);
}
