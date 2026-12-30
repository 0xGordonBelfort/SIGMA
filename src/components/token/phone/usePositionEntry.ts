"use client";

// The signed-in account's recorded position in one asset, for the phone token
// page: GET /api/positions/entry (lib/portfolio/positionEntry.ts has the
// case). Null until it answers, when nobody is signed in, and for a demo token.
//
// `sig` names a trade the page has just made. The records are a few seconds
// behind a fill, so while the answer does not include it the page asks again
// a few times; phoneTradeMath.entryAfterTrade counts the trade itself until
// the records do.

import { useEffect, useState } from "react";
import type { RecordedEntry } from "./phoneTradeMath";

const RETRY_MS = 4_000;
const RETRIES = 4;

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function usePositionEntry(o: {
  chain: string | null;
  address: string;
  /** It is traded for dollars, as a coin that did not launch here is. */
  outside?: boolean;
  enabled: boolean;
  sig: string | null;
}): RecordedEntry | null {
  const [entry, setEntry] = useState<RecordedEntry | null>(null);
  const { chain, address, outside = false, enabled, sig } = o;
  useEffect(() => {
    if (!enabled || !chain || !address) {
      setEntry(null);
      return;
    }
    let live = true;
    let timer: number | null = null;
    let tries = 0;
    const read = async () => {
      tries += 1;
      try {
        const query = new URLSearchParams({ chain, address });
        if (outside) query.set("outside", "1");
        if (sig) query.set("sig", sig);
        const res = await fetch(`/api/positions/entry?${query.toString()}`, { cache: "no-store" });
        if (!live || !res.ok) return;
        const body = (await res.json()) as { entry?: Partial<Record<keyof RecordedEntry, unknown>> | null };
        if (!live || !body.entry) return;
        const next: RecordedEntry = {
          tokens: finite(body.entry.tokens) ?? 0,
          avgRatio: finite(body.entry.avgRatio),
          avgEntryUsd: finite(body.entry.avgEntryUsd),
          included: body.entry.included === true,
        };
        setEntry(next);
        // The trade just made is not on record yet: look again shortly.
        if (sig && !next.included && tries <= RETRIES) timer = window.setTimeout(() => void read(), RETRY_MS);
      } catch {
        // No answer: the page keeps what it had.
      }
    };
    void read();
    return () => {
      live = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [chain, address, outside, enabled, sig]);
  return entry;
}
