"use client";

// Client-side store for "liquidity pool reposts" — when a user reposts a pool
// from the Liquidity Pools page, we stash a lightweight record here (localStorage
// + a change event) so the For You feed can render it as a PNL-style Q-card with
// an "Add Liquidity" button. Purely client-side / mock for now (no DB), mirroring
// the rest of the launchpad's deterministic preview data.

import { useEffect, useState } from "react";
import type { CueCreator } from "@/lib/cuecards/types";

export interface LiquidityRepost {
  id: string;
  poolId: string;
  ticker: string;
  quote: string;
  emoji: string;
  imageUrl: string | null;
  /** The creator/author whose add-liquidity repost this is — surfaced as a
   *  pfp + @handle row on the card. Optional (older localStorage records and
   *  the SigmaPool source predate it; the card renders the row only when set). */
  creator?: CueCreator;
  feeBps: number;
  tvlUsd: number;
  apr: number;
  volume24hUsd: number;
  /** "repost" (no comment) or "quote" (with a note). */
  kind: "repost" | "quote";
  note?: string;
  createdAt: number;
}

const KEY = "sigma:liquidityReposts:v1";
const EVT = "sigma:liquidityReposts";

function read(): LiquidityRepost[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as LiquidityRepost[]) : [];
  } catch {
    return [];
  }
}

function write(list: LiquidityRepost[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* ignore quota / serialization errors */
  }
  window.dispatchEvent(new Event(EVT));
}

export function addLiquidityRepost(
  entry: Omit<LiquidityRepost, "id" | "createdAt">
): string {
  const list = read();
  const id = `lqr_${entry.poolId}_${Date.now()}_${Math.floor(
    Math.random() * 1e6
  )}`;
  // Newest first.
  write([{ ...entry, id, createdAt: Date.now() }, ...list]);
  return id;
}

export function removeLiquidityRepost(id: string): void {
  write(read().filter((r) => r.id !== id));
}

/** Subscribe to the repost list (re-renders on add/remove, cross-tab too). */
export function useLiquidityReposts(): LiquidityRepost[] {
  const [list, setList] = useState<LiquidityRepost[]>([]);
  useEffect(() => {
    const sync = () => setList(read());
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}
