// Dock module registry — the shared contract between the dock modules
// (this directory) and the dock infrastructure (DockStation + the
// /api/me/dock config). The infra side imports exactly
// `{ DOCK_MODULES }` and `type { DockModuleId }` from here.
//
// Each module is a self-contained client component: it fetches its
// own data, owns its loading/empty/error states, and renders content
// sized for a 520px-wide dock column. The dock chrome (panel plate,
// title bar, add/remove controls) is owned by DockStation — modules
// render content only.

import type { ComponentType } from "react";
import { LiveTokensModule } from "./LiveTokensModule";
import { TrendingModule } from "./TrendingModule";
import { LiveSpacesModule } from "./LiveSpacesModule";

export type DockModuleId = "live-tokens" | "trending" | "live-spaces";

export interface DockModuleDef {
  id: DockModuleId;
  title: string;
  /** Client component with no required props, rendering content sized
   *  for a 520px-wide dock column. */
  Component: ComponentType;
}

export const DOCK_MODULES: DockModuleDef[] = [
  { id: "live-tokens", title: "Live Tokens", Component: LiveTokensModule },
  { id: "trending", title: "Trending", Component: TrendingModule },
  { id: "live-spaces", title: "Live Spaces", Component: LiveSpacesModule },
];
