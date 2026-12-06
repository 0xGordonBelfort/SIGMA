"use client";
// The theses posted about a perps market (GET /api/perps/theses), read once a
// minute. Two readers: the chart's thesis bubbles (ThesisBubblesLayer.tsx)
// and the Thesis tab under the chart (ActivityTabs.tsx). Each reader that is
// on reads for itself; the answer is the same list either way.
// This file must never post or change a thesis.
import { useEffect, useState } from "react";
import type { PerpThesis } from "./thesisBubbles";

const POLL_MS = 60_000;
const NO_THESES: PerpThesis[] = [];

const isThesis = (v: unknown): v is PerpThesis => {
  if (typeof v !== "object" || v === null) return false;
  const t = v as Partial<PerpThesis>;
  return (
    typeof t.id === "string" &&
    (t.kind === "market" || t.kind === "callout") &&
    typeof t.at === "string" &&
    typeof t.handle === "string" &&
    typeof t.market === "object" &&
    t.market !== null &&
    typeof t.market.slug === "string" &&
    typeof t.market.question === "string"
  );
};

/** The theses for `coin` (null: read nothing), refreshed once a minute; the
 *  last good list is kept through a failed refresh. `loaded` is false until
 *  the first answer for this coin, so a reader can tell "none" from "not
 *  read yet". */
export function useThesesRead(coin: string | null): { items: PerpThesis[]; loaded: boolean } {
  const [held, setHeld] = useState<{ coin: string; items: PerpThesis[] } | null>(null);
  useEffect(() => {
    if (!coin) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const res = await fetch(`/api/perps/theses?coin=${encodeURIComponent(coin)}`, { signal: ctl.signal, cache: "no-store" });
        if (res.ok) {
          const body: unknown = await res.json();
          const items = (body as { items?: unknown }).items;
          if (!ctl.signal.aborted && Array.isArray(items)) setHeld({ coin, items: items.filter(isThesis) });
        }
      } catch {
        /* kept: the last good list stays until the next refresh */
      }
      if (!ctl.signal.aborted) timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [coin]);
  const mine = held && held.coin === coin ? held : null;
  return { items: mine ? mine.items : NO_THESES, loaded: mine !== null };
}

/** The list alone. */
export function useTheses(coin: string | null): PerpThesis[] {
  return useThesesRead(coin).items;
}
