"use client";

// The levels a reader has set for a token on the target chart: a buy's
// target, a perp's exit, and where they would buy back after a sale.
//
// Founder, 2026-12-23: "A user should be able to add the auto sell and target
// feature without adding a thesis as well. So maybe when we [see the] create
// thesis button we see a take profits / target button there as well. So there
// would be two ways to get to that set target and take auto profits chart."
//
// A level set with no thesis has to live somewhere, or setting it would do
// nothing. It is kept HERE, for this browser, by token: the token page's
// chart then draws it, and Create Thesis opens with it already filled in. A
// thesis posted with a target still carries its own copy to the server, as
// before.
//
// ONE OF EACH KIND IS KEPT, so a level to sell at and a level to buy back at
// stand together (founder, asked why a re-entry was on the main chart: "Re
// entry should read as a target buy and exit should read as target sell.
// Both of [these] can be displayed for the person trading in a greyed out
// font"). The chart's names for them are targetPick.chartLevelName's.
//
// ⚠️ This is the browser's own storage, not the account's: the levels do not
// follow the reader to another device, and nothing reads them but this app's
// own screens (which is also why only the person trading sees them). When the
// limit orders are built (features/automation's rules, which have no venue
// yet) a level and its "Auto sell" belong on the server, as a rule of the
// account. Told to him.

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
const NONE: readonly TokenTarget[] = [];

function sound(v: unknown, kind: TargetKind): TokenTarget | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<TokenTarget>;
  if (typeof o.priceUsd !== "number" || !Number.isFinite(o.priceUsd) || !(o.priceUsd > 0)) return null;
  return { priceUsd: o.priceUsd, kind, autoSell: o.autoSell === true };
}

/** The levels kept for a token, one of a kind at the most. (The first shape
 *  kept here was a single level with its kind inside it: still read.) */
function read(id: string): readonly TokenTarget[] {
  if (!id) return NONE;
  try {
    const raw = window.localStorage.getItem(KEY + id);
    if (!raw) return NONE;
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return NONE;
    if (typeof v.priceUsd === "number") {
      const kind = KINDS.find((k) => k === v.kind);
      const one = kind ? sound(v, kind) : null;
      return one ? [one] : NONE;
    }
    const out: TokenTarget[] = [];
    for (const kind of KINDS) {
      const one = sound(v[kind], kind);
      if (one) out.push(one);
    }
    return out.length ? out : NONE;
  } catch {
    // Storage blocked, or not JSON: there is simply no level kept.
    return NONE;
  }
}

function write(id: string, targets: readonly TokenTarget[]) {
  try {
    if (targets.length === 0) window.localStorage.removeItem(KEY + id);
    else {
      const book: Partial<Record<TargetKind, { priceUsd: number; autoSell: boolean }>> = {};
      for (const t of targets) book[t.kind] = { priceUsd: t.priceUsd, autoSell: t.autoSell };
      window.localStorage.setItem(KEY + id, JSON.stringify(book));
    }
  } catch {
    // Storage blocked: the levels live for this view only.
  }
}

/** The levels kept for one token (by the page's own name for it), and how to
 *  keep another or forget one. Empty until the browser's storage is read, and
 *  when there are none. */
export function useTokenTargets(id: string): {
  targets: readonly TokenTarget[];
  /** Keep a level: it takes the place of the one of its kind. */
  save: (target: TokenTarget) => void;
  /** Forget the level of one kind. */
  clear: (kind: TargetKind) => void;
} {
  const [targets, setTargets] = useState<readonly TokenTarget[]>(NONE);

  useEffect(() => {
    const sync = () => setTargets(read(id));
    sync();
    window.addEventListener(SYNC, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC, sync);
      window.removeEventListener("storage", sync);
    };
  }, [id]);

  const put = useCallback(
    (next: readonly TokenTarget[]) => {
      write(id, next);
      setTargets(next.length ? next : NONE);
      window.dispatchEvent(new Event(SYNC));
    },
    [id]
  );
  const save = useCallback(
    (target: TokenTarget) => {
      if (!id || !Number.isFinite(target.priceUsd) || !(target.priceUsd > 0)) return;
      put([...read(id).filter((t) => t.kind !== target.kind), target]);
    },
    [id, put]
  );
  const clear = useCallback(
    (kind: TargetKind) => {
      if (!id) return;
      put(read(id).filter((t) => t.kind !== kind));
    },
    [id, put]
  );

  return { targets, save, clear };
}
