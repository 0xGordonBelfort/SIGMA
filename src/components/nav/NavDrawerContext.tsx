"use client";

// Tiny context exposing the mobile drawer trigger to children of
// AppShell. Lets components like FeedTabs render their own Sigma
// button (when they want to claim the top row for themselves) and
// still open the global drawer that AppShell owns.

import { createContext, useContext } from "react";

export interface NavDrawerCtx {
  openDrawer: () => void;
}

const Ctx = createContext<NavDrawerCtx | null>(null);

export function NavDrawerProvider({
  value,
  children,
}: {
  value: NavDrawerCtx;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNavDrawer() {
  return useContext(Ctx);
}
