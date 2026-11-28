"use client";

// DockViewVisibleContext — whether the dock view a component sits in is on
// screen right now.
//
// A dock panel that keeps its views MOUNTED while they are hidden (the
// Creators tab's LeaderboardsDockPanel keeps both boards loaded, and keeps
// itself mounted while the dock is retracted or a ticket covers it) gives
// its views no other way to know when they come back into sight. A view that
// fetches reads this to refresh what it shows when it reappears, and to
// skip work while nobody can see it.
//
// Default TRUE: anything rendered outside such a panel is, as far as this
// context knows, simply visible.

import { createContext, useContext } from "react";

export const DockViewVisibleContext = createContext<boolean>(true);

export function useDockViewVisible(): boolean {
  return useContext(DockViewVisibleContext);
}
