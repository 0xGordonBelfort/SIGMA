"use client";

// A perps market's own Activity and About, in the token page's tabs.
//
//   Activity   every trade on the market as it happens, from the venue's own
//              feed: the wallet that took the price, which way, how long ago,
//              what it came to and at what price. One order that filled at
//              several prices is one row.
//   About      the market's figures. A perp has no contract, no holders'
//              ledger and no maker to describe it, so it has its stats alone.

import { useEffect, useMemo, useRef, useState } from "react";
import { tv2ShortAddr } from "@/components/launchpad/tradeViewV2/tokenContext";
import { Line } from "@/components/token/phone/AboutTab";
import { TapeList, type TapeRow } from "@/components/token/phone/ActivityTab";
import { usdCompact3 } from "@/components/token/phone/phoneTokenMath";
import type { TradeFilter } from "@/components/token/phone/tabMath";
import { EmptyList, WaitingRows } from "@/components/token/phone/TabParts";
import x from "@/components/token/phone/tokenTabs.module.css";
import { fundingPct } from "../funding";
import { ticksOf, type Tick } from "./perpTicks";
import { subscribe } from "../hl/ws";

/** The most rows kept, and how often what came in is put on screen: a busy
 *  market trades many times a second, and a list has to hold still to be read. */
const MOST = 60;
const EVERY_MS = 2_000;
/** A market nobody has traded for this long says so. */
const QUIET_MS = 8_000;

export function PerpActivity({ coin, filter, now }: { coin: string; filter: TradeFilter; now: number }) {
  const [ticks, setTicks] = useState<readonly Tick[] | null>(null);
  const waiting = useRef<Tick[]>([]);
  useEffect(() => {
    setTicks(null);
    waiting.current = [];
    let first = true;
    const put = () => {
      const fresh = waiting.current;
      if (fresh.length === 0) return;
      waiting.current = [];
      setTicks((was) => {
        const all = new Map<string, Tick>();
        for (const t of [...fresh, ...(was ?? [])]) if (!all.has(t.key)) all.set(t.key, t);
        return [...all.values()].sort((a, b) => b.at - a.at).slice(0, MOST);
      });
    };
    const stop = subscribe(
      { type: "trades", coin },
      (data) => {
        waiting.current.push(...ticksOf(data));
        // What traded before the page opened comes in the first message.
        if (first && waiting.current.length > 0) {
          first = false;
          put();
        }
      },
      "mainnet"
    );
    const beat = window.setInterval(put, EVERY_MS);
    const quiet = window.setTimeout(() => setTicks((was) => was ?? []), QUIET_MS);
    return () => {
      stop();
      window.clearInterval(beat);
      window.clearTimeout(quiet);
    };
  }, [coin]);

  const rows = useMemo<TapeRow[]>(
    () =>
      (ticks ?? [])
        .filter((t) => filter === "all" || t.side === filter)
        .map((t) => ({
          key: t.key,
          name: t.taker ? tv2ShortAddr(t.taker) : "—",
          handle: null,
          avatarUrl: null,
          side: t.side,
          usd: t.usd,
          capUsd: null,
          priceUsd: t.coins > 0 ? t.usd / t.coins : null,
          at: t.at,
        })),
    [ticks, filter]
  );
  if (ticks === null) return <WaitingRows />;
  if (rows.length === 0) return <EmptyList words={filter === "all" ? "No trades to show yet" : filter === "buy" ? "No buys to show yet" : "No sells to show yet"} />;
  return <TapeList rows={rows} now={now} />;
}

export function PerpAbout({
  capUsd,
  volumeUsd,
  openInterestUsd,
  funding,
  maxLeverage,
}: {
  /** Null for a market with no market cap of its own. */
  capUsd: number | null;
  volumeUsd: number;
  openInterestUsd: number;
  /** What a long pays a short each hour, as a fraction. */
  funding: number | null;
  maxLeverage: number;
}) {
  const lines = [
    ...(capUsd !== null ? [{ name: "Market cap", value: usdCompact3(capUsd) }] : []),
    { name: "24h volume", value: usdCompact3(volumeUsd > 0 ? volumeUsd : null) },
    { name: "Open interest", value: usdCompact3(openInterestUsd > 0 ? openInterestUsd : null) },
    { name: "Funding, 1 hour", value: funding !== null ? fundingPct(funding) : "—" },
    { name: "Max leverage", value: `x${maxLeverage}` },
  ];
  return (
    <div className={x.about}>
      <h2 className={x.aboutTitle}>Stats</h2>
      <div className={x.lines}>
        {lines.map((line) => (
          <Line key={line.name} line={line} />
        ))}
      </div>
    </div>
  );
}
