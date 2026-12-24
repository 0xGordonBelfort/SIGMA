"use client";

// One holder's recorded trades in a token, for the drawer their row opens
// (HolderDrawer.tsx): GET /api/launchpad/[mint]/holders/[owner].
//
// Read once as the drawer opens. `fills` is null until the answer is in, and
// stays null when the route could not read the ledger (it says so in
// `error`): the drawer then draws no list, never an empty one that would read
// as "this wallet never traded". A wallet with no trade here answers with an
// empty list, which is a fact.

import { useEffect, useState } from "react";
import type { HolderFill } from "./holderPosition";

export interface HolderFills {
  fills: HolderFill[] | null;
  loading: boolean;
}

const IDLE: HolderFills = { fills: null, loading: false };

function fillOf(raw: unknown): HolderFill | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== "string" || (f.side !== "buy" && f.side !== "sell")) return null;
  if (typeof f.tokens !== "number" || !Number.isFinite(f.tokens) || f.tokens <= 0) return null;
  if (typeof f.at !== "number" || !Number.isFinite(f.at)) return null;
  const ratio = typeof f.ratio === "number" && Number.isFinite(f.ratio) && f.ratio > 0 ? f.ratio : null;
  return { id: f.id, side: f.side, tokens: f.tokens, ratio, at: f.at };
}

/** `owner` null: nothing to read (no drawer open, or a sample holder). */
export function useHolderFills(mint: string, owner: string | null): HolderFills {
  const [state, setState] = useState<HolderFills>(IDLE);
  useEffect(() => {
    if (!mint || !owner) {
      setState(IDLE);
      return;
    }
    let live = true;
    setState({ fills: null, loading: true });
    (async () => {
      let fills: HolderFill[] | null = null;
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}/holders/${encodeURIComponent(owner)}`);
        if (res.ok) {
          const body = (await res.json()) as { fills?: unknown; error?: unknown };
          if (!body.error && Array.isArray(body.fills)) {
            fills = body.fills.map(fillOf).filter((f): f is HolderFill => f !== null);
          }
        }
      } catch {
        // No answer: no list.
      }
      if (live) setState({ fills, loading: false });
    })();
    return () => {
      live = false;
    };
  }, [mint, owner]);
  return state;
}
