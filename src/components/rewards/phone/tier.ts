"use client";

// The fee a launch's drawers quote: its pool's own, read from the chain; a
// sample launch's, from its row.

import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import type { FeeTier } from "@/lib/launchpad/fees";
import { useLaunchFeeTierState } from "@/lib/launchpad/useLaunchFeeTier";
import { rowTier } from "./launch";

export function useTier(launch: CreatorLaunchVM, demo: boolean): { tier: FeeTier; known: boolean } {
  const read = useLaunchFeeTierState(demo ? null : launch.mint, launch.chain);
  return demo ? { tier: rowTier(launch), known: true } : read;
}
