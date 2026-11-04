// The DEX board's four views and their icons (docs/sigma-filters-design-2026-11-04.md
// §3.6). Copied from DexScreener's private VIEW_ICON map so the Display tab,
// the Filter button's active-view glyph and the board itself draw the SAME
// icon for a view — the views kept the icons they had as tabs (founder
// 2026-11-03). DexScreener can import this map instead of keeping its copy.

import { Activity, Sparkles, Star, TrendingUp, type LucideIcon } from "lucide-react";
import type { DexView } from "@/components/launchpad/dexScreenerData";

export const VIEW_ICON: Record<DexView, LucideIcon> = {
  newpairs: Sparkles,
  gainers: TrendingUp,
  movers: Activity,
  watchlist: Star,
};
