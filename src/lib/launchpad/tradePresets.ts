"use client";

// Trade presets (P1 / P2 / P3) — the quick-trade profiles a user configures
// in the trade panel's settings wheel. Each preset bundles a buy amount,
// slippage, priority fee, and a Sniper Mode toggle. Persisted client-side
// (localStorage + change event), mirroring priorityFee.ts so the trade
// builders can read the ACTIVE preset synchronously (getActivePreset()) while
// the UI subscribes via useTradePresets(). The aggressive-execution config a
// sniper preset implies is derived in sniperMode.ts.

import { useEffect, useState } from "react";
import { DEFAULT_SLIPPAGE_PCT, clampSlippagePct } from "@/lib/trading/slippage";

export type PresetId = "P1" | "P2" | "P3";

export interface TradePreset {
  id: PresetId;
  /** Default buy amount, DOLLARS (USD-first 2026-08-23). Renamed from
   *  amountSol so a stored SOL figure can never be re-read as dollars —
   *  old blobs fall back to the USD defaults below. Execution converts
   *  USD → SOL at trade time via the live oracle. */
  amountUsd: number;
  /** Slippage tolerance, %. */
  slippagePct: number;
  /** Priority fee budget per tx, SOL. */
  priorityFeeSol: number;
  /** Sniper Mode — aggressive execution (higher fees + multi-builder routing). */
  sniper: boolean;
}

export interface TradePresetsState {
  /** Which preset is currently active (drives quick-trade + execution). */
  active: PresetId;
  /** Instant Buy — quick one-tap preset buying. ON by default. This is the
   *  everyday "buy at the preset amount now" mode, distinct from Sniper Mode
   *  (which is the advanced aggressive-execution flag, off by default). */
  instantBuy: boolean;
  presets: Record<PresetId, TradePreset>;
}

export const PRESET_IDS: PresetId[] = ["P1", "P2", "P3"];

// Sniper Mode is OFF on every preset by default — it's the advanced
// max-speed execution path (Jito tips, higher fees, multi-builder routing),
// opt-in only. Instant Buy is the default-on quick-buy mode.
const DEFAULT: TradePresetsState = {
  active: "P1",
  instantBuy: true,
  presets: {
    P1: { id: "P1", amountUsd: 150, slippagePct: DEFAULT_SLIPPAGE_PCT, priorityFeeSol: 0.003, sniper: false },
    P2: { id: "P2", amountUsd: 300, slippagePct: 15, priorityFeeSol: 0.008, sniper: false },
    P3: { id: "P3", amountUsd: 750, slippagePct: 10, priorityFeeSol: 0.02, sniper: false },
  },
};

const KEY = "sigma:tradePresets:v1";
const EVT = "sigma:tradePresets";

// Module-level cache so non-React callers (tx builders) read synchronously.
let current: TradePresetsState = DEFAULT;

/** A stored preset over its default, with the slippage forced into the range
 *  the platform allows (src/lib/trading/slippage.ts). localStorage is
 *  user-writable and older builds stored any number, so this runs on read. */
function safePreset(base: TradePreset, stored?: Partial<TradePreset>): TradePreset {
  const merged = { ...base, ...stored, id: base.id };
  return { ...merged, slippagePct: clampSlippagePct(merged.slippagePct) };
}

function read(): TradePresetsState {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TradePresetsState>;
      current = {
        active: parsed.active ?? DEFAULT.active,
        instantBuy: parsed.instantBuy ?? DEFAULT.instantBuy,
        presets: {
          P1: safePreset(DEFAULT.presets.P1, parsed.presets?.P1),
          P2: safePreset(DEFAULT.presets.P2, parsed.presets?.P2),
          P3: safePreset(DEFAULT.presets.P3, parsed.presets?.P3),
        },
      };
    }
  } catch {
    /* ignore */
  }
  return current;
}
read(); // hydrate cache on module load (client)

function write(next: TradePresetsState): void {
  current = next;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
  window.dispatchEvent(new Event(EVT));
}

/** Synchronous snapshot for tx builders. */
export function getTradePresets(): TradePresetsState {
  return current;
}

/** The currently-active preset (what a quick-trade / execution uses). */
export function getActivePreset(): TradePreset {
  return current.presets[current.active];
}

/** Set the active preset. */
export function setActivePreset(id: PresetId): void {
  write({ ...current, active: id });
}

/** Toggle / set Instant Buy (the default-on quick-buy mode). */
export function setInstantBuy(on: boolean): void {
  write({ ...current, instantBuy: on });
}

/** Patch one preset's fields and persist. */
export function updatePreset(id: PresetId, patch: Partial<Omit<TradePreset, "id">>): void {
  write({
    ...current,
    presets: { ...current.presets, [id]: safePreset(current.presets[id], patch) },
  });
}

/** Toggle Sniper Mode on a preset (defaults to the active one). */
export function toggleSniper(id: PresetId = current.active): void {
  updatePreset(id, { sniper: !current.presets[id].sniper });
}

/** Subscribe to the presets (re-renders on save, cross-tab too). */
export function useTradePresets(): TradePresetsState {
  // DEFAULT on the first render, NOT `current`. read() runs at module load
  // (line ~79), so on the client `current` already holds the user's stored
  // presets before React hydrates — while the server rendered DEFAULT. Seeding
  // from `current` therefore produced a hydration mismatch on every Terminal
  // toolbar with non-default presets. The effect below syncs the real values
  // immediately after mount, which is the same rule useLocalFavorites follows.
  const [state, setState] = useState<TradePresetsState>(DEFAULT);
  useEffect(() => {
    const sync = () => setState(read());
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return state;
}
