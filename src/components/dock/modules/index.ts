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

import type { ComponentType, ReactNode } from "react";
import { createElement } from "react";
import { Coins, Film, Flame, Mic, Radio, Target, TrendingUp } from "lucide-react";
import { LiveTokensModule } from "./LiveTokensModule";
import { TrendingModule } from "./TrendingModule";
import { LiveSpacesModule } from "./LiveSpacesModule";
import { ClipsModule } from "./ClipsModule";
// Round 29 (ws6): the locked dock design's missing modules — cue-card
// grids for creator tokens, pre-sales and prediction markets.
import { TokensModule } from "./TokensModule";
import { PresalesModule } from "./PresalesModule";
import { PredictionsModule } from "./PredictionsModule";

export type DockModuleId =
  | "live-tokens"
  | "trending"
  | "live-spaces"
  | "clips"
  | "tokens"
  | "presales"
  | "predictions";

export interface DockModuleDef {
  id: DockModuleId;
  title: string;
  /** Small lucide glyph for the panel header's icon tile (round 29). */
  icon?: ReactNode;
  /** Client component with no required props, rendering content sized
   *  for a 520px-wide dock column. */
  Component: ComponentType;
}

export const DOCK_MODULES: DockModuleDef[] = [
  { id: "live-tokens", title: "Live Tokens", icon: createElement(Radio, { size: 12 }), Component: LiveTokensModule },
  { id: "trending", title: "Trending", icon: createElement(Flame, { size: 12 }), Component: TrendingModule },
  { id: "live-spaces", title: "Live Spaces", icon: createElement(Mic, { size: 12 }), Component: LiveSpacesModule },
  // The TikTok reel, docked — renders inside the dock column rather
  // than opening the centered modal (see modules/ClipsModule.tsx).
  { id: "clips", title: "Clips", icon: createElement(Film, { size: 12 }), Component: ClipsModule },
  // Round 29 (ws6): the locked design's cue-card modules.
  { id: "tokens", title: "Creator Tokens", icon: createElement(Coins, { size: 12 }), Component: TokensModule },
  { id: "presales", title: "Pre-Sales", icon: createElement(TrendingUp, { size: 12 }), Component: PresalesModule },
  { id: "predictions", title: "Predictions", icon: createElement(Target, { size: 12 }), Component: PredictionsModule },
];
