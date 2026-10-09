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
import dynamic from "next/dynamic";
import { ArrowLeftRight, Coins, Film, Flame, LayoutGrid, Mic, Radio, Target, TrendingUp } from "lucide-react";
import { LiveTokensModule } from "./LiveTokensModule";
import { TrendingModule } from "./TrendingModule";
import { LiveSpacesModule } from "./LiveSpacesModule";

// ── Clips is LAZY ───────────────────────────────────────────────────────
// This registry is imported by DockStation, which AppShell mounts on every
// dock page, so every module listed here lands in the app-wide bundle. Clips
// is the expensive one and the least used: it drags ClipReel/ClipViewerModal
// (90.1 KB / 7 modules) plus ClipsReelModal (15.6 KB), and it is NOT in
// DEFAULT_DOCK_MODULES (constants.ts:77) — nobody sees it until they add it
// from the Customize library or dock a clip. The other six modules are
// defaults or cheap, so they stay static.
//
// DockStation.tsx has its own dynamic() against this same path for the
// full-bleed takeover branch; webpack resolves both to one shared chunk.
export const ClipsModule = dynamic(
  () => import("./ClipsModule").then((m) => m.ClipsModule),
  { ssr: false, loading: () => null }
);
// Round 29 (ws6): the locked dock design's missing modules — cue-card
// grids for creator tokens, pre-sales and prediction markets.
import { TokensModule } from "./TokensModule";
import { PresalesModule } from "./PresalesModule";
import { PredictionsModule } from "./PredictionsModule";
// The default dock on profiles AND on For You (constants.ts's
// SWAPS_DEFAULT_DOCK): the swaps of the account whose profile you are on, or
// your own on the feed. Static like the rest — it is a default somewhere, so
// it is never the module nobody loads.
import { SwapsModule } from "./SwapsModule";
// The marketplace's dock view — collections by floor.
import { CollectionsModule } from "./CollectionsModule";

export type DockModuleId =
  | "live-tokens"
  | "trending"
  | "live-spaces"
  | "clips"
  | "tokens"
  | "presales"
  | "predictions"
  | "swaps"
  | "collections";

export interface DockModuleDef {
  id: DockModuleId;
  title: string;
  /** Small lucide glyph for the panel header's icon tile (round 29). */
  icon?: ReactNode;
  /** Client component with no required props, rendering content sized
   *  for a 520px-wide dock column. */
  Component: ComponentType;
  /** False ⇒ the dock renders this view WITHOUT the panel plate (no border,
   *  no rounded box, no backdrop) and bleeds it to the column's inner
   *  edges. For views whose content is already a flat surface and reads as
   *  framed twice inside the plate — the swaps tape (founder 2026-10-06).
   *  Omitted/true keeps the plate. */
  plate?: boolean;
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
  { id: "predictions", title: "Thesis Markets", icon: createElement(Target, { size: 12 }), Component: PredictionsModule },
  { id: "swaps", title: "Swaps", icon: createElement(ArrowLeftRight, { size: 12 }), Component: SwapsModule, plate: false },
  { id: "collections", title: "Collections", icon: createElement(LayoutGrid, { size: 12 }), Component: CollectionsModule, plate: false },
];
