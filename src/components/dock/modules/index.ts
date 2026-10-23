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

// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THE IDS IN THIS FILE ARE SACRED. A RENAME IS A SILENT DATA LOSS.
// ─────────────────────────────────────────────────────────────────────────────
// GET /api/me/dock re-filters a stored layout through isDockModuleId
// (`stored.filter(isDockModuleId)`) and DROPS any id it does not recognise,
// with no error and no notice. So changing an existing DockModuleId string
// does not migrate that view — it deletes it out of every user's saved
// UserDockConfig.
//
// Therefore:
//   • Renaming a view = changing its `title` and KEEPING its `id`.
//   • A genuinely new view gets a NEW id, which is additive and safe (the
//     PUT's `z.enum(DOCK_MODULE_IDS)` and the GET's filter both widen with
//     the union).
//   • Never delete an id either: a saved layout pointing at a removed id is
//     dropped the same silent way.
//
// Ids live here and in DOCK_MODULE_IDS (dock/constants.ts), held in
// compile-time lockstep by that file's `satisfies readonly DockModuleId[]`.
// Add to both.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import type { ComponentType, ReactNode } from "react";
import { createElement } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeftRight,
  ArrowUpRight,
  Boxes,
  Coins,
  Film,
  Flame,
  LayoutGrid,
  Mic,
  Radio,
  Target,
  Terminal,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { LiveTokensModule } from "./LiveTokensModule";
import { TrendingModule } from "./TrendingModule";
import { LiveSpacesModule } from "./LiveSpacesModule";
// Round 36 (founder 2026-10-09): the docking station's own pass. Live Tokens
// moved to the middle column's CARD grammar and the terminal-rectangle view it
// used to be now has its own entry; Leaderboards, 404s and Top Gainers are new.
// See each file's header, and the id note above for why Terminal is a new id
// rather than a rename of `live-tokens`.
import { TerminalModule } from "./TerminalModule";
import { LeaderboardsModule } from "./LeaderboardsModule";
import { Hybrid404sModule } from "./Hybrid404sModule";
import { TopGainersModule } from "./TopGainersModule";

// ── Clips is LAZY ───────────────────────────────────────────────────────
// This registry is imported by DockStation, which AppShell mounts on every
// dock page, so every module listed here lands in the app-wide bundle. Clips
// is the expensive one and the least used: it drags ClipReel/ClipViewerModal
// (90.1 KB / 7 modules) plus ClipsReelModal (15.6 KB), and it is NOT in
// DEFAULT_DOCK_MODULES (dock/constants.ts) — nobody sees it until they pick it
// from the view menu or dock a clip. Every OTHER module is either a default
// somewhere or cheap, so they stay static.
//
// Of the four views added 2026-10-09, three are cheap (two fetches and an
// empty state). TerminalModule is NOT cheap — it carries the Solana stack
// through its Fast Buy flow — but it is the same graph `live-tokens` already
// pulled into this bundle before the split, so nothing grew; if the dock's
// bundle is ever trimmed, that module is the first candidate for dynamic().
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
  // ── EXISTING IDS — NEVER CHANGE OR REMOVE ONE (see the note at the top) ──
  | "live-tokens"
  | "trending"
  | "live-spaces"
  | "clips"
  | "tokens"
  | "presales"
  | "predictions"
  | "swaps"
  | "collections"
  // ── ADDED 2026-10-09 (additive, so no saved layout is affected) ──
  | "terminal"
  | "leaderboards"
  | "hybrid-404s"
  | "top-gainers";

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
  // ── THE SIX THE FOUNDER NAMED, IN THE ORDER THEY WERE NAMED (2026-10-09) ──
  // Live Tokens, Terminal, Leaderboards, Collections, 404s, Top Gainers. The
  // picker renders this array in order, so the order IS the menu. Everything
  // below them is a pre-existing view, kept because deleting its id would
  // silently drop it from any layout that saved it.
  //
  // LIVE TOKENS keeps its id and its name; what changed is its ROW — the
  // middle column's card grammar instead of the terminal rectangles, which
  // moved to `terminal`. Plateless (like Collections and Swaps) because the
  // card rows are a flat surface and read as framed twice inside the plate.
  { id: "live-tokens", title: "Live Tokens", icon: createElement(Radio, { size: 12 }), Component: LiveTokensModule, plate: false },
  // TERMINAL — the terminal-rectangle view, with its own New / Rising /
  // Graduated selector in the strip's top right. KEEPS THE PLATE: its rows are
  // self-framed bubbles, exactly as they rendered under `live-tokens` before
  // the split, so this is the unchanged treatment rather than a new choice.
  { id: "terminal", title: "Terminal", icon: createElement(Terminal, { size: 12 }), Component: TerminalModule },
  { id: "leaderboards", title: "Leaderboards", icon: createElement(Trophy, { size: 12 }), Component: LeaderboardsModule, plate: false },
  { id: "collections", title: "Collections", icon: createElement(LayoutGrid, { size: 12 }), Component: CollectionsModule, plate: false },
  { id: "hybrid-404s", title: "404s", icon: createElement(Boxes, { size: 12 }), Component: Hybrid404sModule, plate: false },
  { id: "top-gainers", title: "Top Gainers", icon: createElement(ArrowUpRight, { size: 12 }), Component: TopGainersModule, plate: false },
  // ── PRE-EXISTING VIEWS ──
  { id: "trending", title: "Trending", icon: createElement(Flame, { size: 12 }), Component: TrendingModule },
  { id: "live-spaces", title: "Live Spaces", icon: createElement(Mic, { size: 12 }), Component: LiveSpacesModule },
  // The TikTok reel, docked — renders inside the dock column rather
  // than opening the centered modal (see modules/ClipsModule.tsx).
  { id: "clips", title: "Clips", icon: createElement(Film, { size: 12 }), Component: ClipsModule },
  // Round 29 (ws6): the locked design's cue-card modules.
  { id: "tokens", title: "Creator Tokens", icon: createElement(Coins, { size: 12 }), Component: TokensModule },
  ...(PRESALES_SURFACED
    ? [{ id: "presales" as const, title: "Pre-Sales", icon: createElement(TrendingUp, { size: 12 }), Component: PresalesModule }]
    : []),
  { id: "predictions", title: "Thesis Markets", icon: createElement(Target, { size: 12 }), Component: PredictionsModule },
  { id: "swaps", title: "Swaps", icon: createElement(ArrowLeftRight, { size: 12 }), Component: SwapsModule, plate: false },
];
