"use client";
// The chart's REAL trader clusters for one market, read from our own route
// (src/app/api/perps/trader-clusters), which reads the venue's public data
// once for every viewer. Read-only: nothing here signs, sends or names a
// wallet.
//
// The route never waits on the venue: a server that has just started answers
// `pending` with nothing, so the first asks are a few seconds apart; once it
// has answered, the market is asked again every five minutes (the server's
// copy is ten minutes fresh). A failed ask keeps what was last read. A
// builder venue's market ("dex:NAME") is not asked for: those positions are
// not in the data the route reads.
import { useEffect, useState } from "react";
import type { TraderClustersResponse } from "./traderClusterData";

const PENDING_POLL_MS = 8_000;
const POLL_MS = 5 * 60_000;
/** How many times a pending answer is asked for again before the slow poll. */
const PENDING_TRIES = 8;

export interface TraderClustersRead {
  coin: string;
  answer: TraderClustersResponse;
}

/** `on` false (or no market): nothing is asked and nothing is returned. The
 *  read is for the market it names: a caller checks `coin` before using it. */
export function useTraderClusters(coin: string | null, on: boolean): TraderClustersRead | null {
  const [read, setRead] = useState<TraderClustersRead | null>(null);
  useEffect(() => {
    if (!on || !coin || coin.includes(":")) {
      setRead(null);
      return;
    }
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pendingTries = 0;
    const load = async () => {
      let next = POLL_MS;
      try {
        const res = await fetch(`/api/perps/trader-clusters?coin=${encodeURIComponent(coin)}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`TRADER_CLUSTERS_${res.status}`);
        const answer = (await res.json()) as TraderClustersResponse;
        if (!Array.isArray(answer.clusters)) throw new Error("TRADER_CLUSTERS_SHAPE");
        if (answer.pending) {
          pendingTries += 1;
          if (pendingTries <= PENDING_TRIES) next = PENDING_POLL_MS;
        } else {
          pendingTries = 0;
          setRead({ coin, answer });
        }
      } catch {
        if (ctl.signal.aborted) return;
      }
      if (!ctl.signal.aborted) timer = setTimeout(load, next);
    };
    // The last market's clusters are not this one's.
    setRead(null);
    load();
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [coin, on]);
  return read;
}
