"use client";
// Feeds the card its volume indicator for one perp market: the venue's own
// 24-hour notional against the average of the market's last 30 complete
// daily candles. Read-only; a failed request leaves the comparison empty
// rather than guessed.
import { useEffect, useMemo, useState } from "react";
import type { VolumeRead } from "@/features/max-ai/core/analysisTypes";
import { readVolume } from "@/features/max-ai/core/volumeRead";
import { fetchCandles, type PerpMarket } from "./hl/client";

const DAYS = 30;
const DAY_S = 86_400;
/** Daily candles change once a day; an hourly refresh is plenty. */
const REFRESH_MS = 60 * 60_000;

export function useVolumeRead(market: PerpMarket | null): {
  read: VolumeRead | null;
  state: "loading" | "ready" | "unavailable";
} {
  const coin = market?.coin ?? null;
  // `daily: null` = the request for that coin failed.
  const [hist, setHist] = useState<{ coin: string; daily: number[] | null } | null>(null);
  useEffect(() => {
    if (coin === null) return;
    const ctl = new AbortController();
    const load = () =>
      fetchCandles(coin, "1d", DAYS + 1, ctl.signal)
        .then((bars) => {
          const nowS = Date.now() / 1000;
          // Complete days only, as notional: base volume × that day's typical price.
          const daily = bars
            .filter((b) => b.time + DAY_S <= nowS)
            .slice(-DAYS)
            .map((b) => b.volume * ((b.high + b.low + b.close) / 3));
          if (!ctl.signal.aborted) setHist({ coin, daily });
        })
        .catch(() => {
          if (!ctl.signal.aborted) setHist((h) => (h && h.coin === coin && h.daily ? h : { coin, daily: null }));
        });
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      ctl.abort();
      clearInterval(id);
    };
  }, [coin]);

  const daily = hist !== null && hist.coin === coin ? hist.daily : undefined;
  // Rounded so a poll that moves the figure by a few dollars does not rebuild the read.
  const vol = market ? Math.round(market.volume24h) : null;
  const read = useMemo(
    () => (vol == null ? null : readVolume({ volume24hUsd: vol, dailyUsd: daily ?? [] })),
    [vol, daily]
  );
  return {
    read,
    state: !market || daily === undefined ? "loading" : read ? "ready" : "unavailable",
  };
}
