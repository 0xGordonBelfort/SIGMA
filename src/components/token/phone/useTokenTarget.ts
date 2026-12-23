"use client";

// The level a reader has set for a token on the target chart: a buy's
// target, a perp's exit, or where they would buy back after a sale.
//
// Founder, 2026-12-23: "A user should be able to add the auto sell and target
// feature without adding a thesis as well. So maybe when we [see the] create
// thesis button we see a take profits / target button there as well. So there
// would be two ways to get to that set target and take auto profits chart."
//
// A target set with no thesis has to live somewhere, or setting it would do
// nothing. It is kept HERE, for this browser, by token: the token page's
// chart then draws it (a dashed line with its name), and Create Thesis opens
// with it already filled in. A thesis posted with a target still carries its
// own copy to the server, as before.
//
// ⚠️ This is the browser's own storage, not the account's: the level does not
// follow the reader to another device, and nothing reads it but this app's
// own screens. When the limit orders are built (features/automation's rules,
// which have no venue yet) the level and its "Auto sell" belong on the
// server, as a rule of the account. Told to him.

import { useCallback, useEffect, useState } from "react";

export type TargetKind = "target" | "exit" | "re-entry";

export interface TokenTarget {
  /** The level, as a price in dollars. */
  priceUsd: number;
  kind: TargetKind;
  /** "Auto sell" was on when it was set (nothing acts on it yet). */
  autoSell: boolean;
}

const KEY = "sigma:token:target:";
const SYNC = "sigma:token-target-change";
const KINDS: readonly TargetKind[] = ["target", "exit", "re-entry"];

function read(id: string): TokenTarget | null {
  if (!id) return null;
  try {
    const raw = window.localStorage.getItem(KEY + id);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<TokenTarget> | null;
    if (!v || typeof v.priceUsd !== "number" || !Number.isFinite(v.priceUsd) || !(v.priceUsd > 0)) return null;
    if (!KINDS.includes(v.kind as TargetKind)) return null;
    return { priceUsd: v.priceUsd, kind: v.kind as TargetKind, autoSell: v.autoSell === true };
  } catch {
    // Storage blocked, or not JSON: there is simply no level kept.
    return null;
  }
}

/** The level kept for one token (by the page's own name for it), and how to
 *  keep another or forget it. Null until the browser's storage is read, and
 *  when there is none. */
export function useTokenTarget(id: string): {
  target: TokenTarget | null;
  save: (target: TokenTarget) => void;
  clear: () => void;
} {
  const [target, setTarget] = useState<TokenTarget | null>(null);

  useEffect(() => {
    const sync = () => setTarget(read(id));
    sync();
    window.addEventListener(SYNC, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC, sync);
      window.removeEventListener("storage", sync);
    };
  }, [id]);

  const save = useCallback(
    (next: TokenTarget) => {
      if (!id || !Number.isFinite(next.priceUsd) || !(next.priceUsd > 0)) return;
      try {
        window.localStorage.setItem(KEY + id, JSON.stringify({ priceUsd: next.priceUsd, kind: next.kind, autoSell: next.autoSell }));
      } catch {
        // Storage blocked: the level lives for this view only.
      }
      setTarget(next);
      window.dispatchEvent(new Event(SYNC));
    },
    [id]
  );
  const clear = useCallback(() => {
    if (!id) return;
    try {
      window.localStorage.removeItem(KEY + id);
    } catch {
      // Storage blocked: nothing was kept.
    }
    setTarget(null);
    window.dispatchEvent(new Event(SYNC));
  }, [id]);

  return { target, save, clear };
}
