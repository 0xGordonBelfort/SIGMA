"use client";

// The token page's Activity tab: every buy and sell, newest first, as the
// founder's reference of 2026-12-24 draws it: who, which way, how long ago,
// and under it what they spent and the market cap they did it at.
//
// A launch's come from its own tape (GET /api/launchpad/[mint]/trades). They
// are recorded in the chain's coin, so the market cap of each is today's in
// the ratio its price has to the newest one's. Any other token's come from the
// market feed (GET /api/market-tokens/trades), in dollars. A stock's trade has
// its price in place of a market cap.

import { useMemo } from "react";
import { tv2ShortAddr } from "@/components/launchpad/tradeViewV2/tokenContext";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { usdCompact, usdFull, usdPrice } from "./phoneTokenMath";
import { age, capAtTrade, type TradeFilter } from "./tabMath";
import { sampleTrades } from "./tabSamples";
import { EmptyList, ReadAgain, WaitingRows } from "./TabParts";
import { tapeUrl, type TabToken } from "./tabToken";
import x from "./tokenTabs.module.css";
import { useAtRead, useRead } from "./useRead";

export interface TapeRow {
  key: string;
  /** "@voltage", or a short wallet. */
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  side: "buy" | "sell";
  usd: number | null;
  /** The market cap it was made at; a stock's trade has its price instead. */
  capUsd: number | null;
  priceUsd: number | null;
  at: number;
}

export function TapeList({ rows, now }: { rows: readonly TapeRow[]; now: number }) {
  return (
    <div className={x.tape}>
      {rows.map((r) => {
        const level = r.capUsd !== null ? usdCompact(r.capUsd, 1) : r.priceUsd !== null ? usdPrice(r.priceUsd) : null;
        return (
          <div key={r.key} className={x.tick}>
            <span className={x.tickPic}>
              <Avatar src={r.avatarUrl} alt={r.name.replace(/^(@|0x)/i, "")} size={32} profileHandle={r.handle ?? undefined} />
            </span>
            <div className="min-w-0 flex-1">
              <div className={x.tickTop}>
                <span className={x.tickName}>{r.name}</span>
                <span className={cn(x.tickSide, r.side === "buy" ? x.tickBuy : x.tickSell)}>{r.side === "buy" ? "Buy" : "Sell"}</span>
                <span className={cn(x.tickWhen, "tabular-nums")}>{age(r.at, now)}</span>
              </div>
              <div className={cn(x.tickLine, "tabular-nums")}>
                <b>{r.usd !== null ? usdFull(r.usd) : "—"}</b>
                {level ? (
                  <>
                    {" at "}
                    <b>{level}</b>
                    {r.capUsd !== null ? " MC" : null}
                  </>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A trade as either route has it. */
interface TradeRow {
  id: string;
  side: "buy" | "sell";
  wallet: string;
  handle: string | null;
  avatarUrl: string | null;
  usd: number | null;
  /** A launch's own: what was paid in its chain's coin, and for how much. */
  sol?: number;
  eth?: number;
  tokens?: number;
  /** The feed's: the price of one token, or of one share. */
  priceUsd?: number | null;
  /** A moment, or its ISO words. */
  at: number | string;
}
interface TapeAnswer {
  trades?: TradeRow[];
  /** Why there are none, when it is not that nobody has traded it. */
  unsupported?: string;
  reason?: string;
}

const EVERY_MS = 30_000;
const paidEach = (t: TradeRow): number => (t.tokens && t.tokens > 0 ? (t.sol ?? t.eth ?? 0) / t.tokens : 0);

export function ActivityTab({
  token,
  priceUsd,
  capUsd,
  capAtOpen,
  demo,
  opened,
  now,
  filter,
}: {
  token: TabToken;
  priceUsd: number | null;
  capUsd: number | null;
  /** What the page opened with: a sample tape is made from it. */
  capAtOpen: number | null;
  /** The viewer's Demo switch. */
  demo: boolean;
  opened: number;
  now: number;
  filter: TradeFilter;
}) {
  const read = useRead<TapeAnswer>(tapeUrl(token), EVERY_MS);
  const capAtRead = useAtRead(read.data, capUsd);
  const priceAtRead = useAtRead(read.data, priceUsd);
  const trades = read.data?.trades;
  const sample = token.kind === "demo" || (demo && !read.loading && !read.failed && (trades?.length ?? 0) === 0);
  const stock = token.kind === "stock";
  // Dollars of market cap for each dollar of price.
  const capPerUsd = capAtRead !== null && priceAtRead !== null && priceAtRead > 0 ? capAtRead / priceAtRead : null;

  const rows = useMemo((): TapeRow[] => {
    if (sample) {
      if (capAtOpen === null) return [];
      return sampleTrades(token.address, capAtOpen, opened).map((r) => ({
        key: r.key,
        name: `@${r.handle}`,
        handle: null,
        avatarUrl: null,
        side: r.side,
        usd: r.usd,
        capUsd: stock ? null : r.capUsd,
        priceUsd: stock && capPerUsd !== null ? r.capUsd / capPerUsd : null,
        at: r.at,
      }));
    }
    const list = trades ?? [];
    const newest = list.length > 0 ? paidEach(list[0]) : 0;
    return list.map((t) => {
      const price = t.priceUsd ?? null;
      const cap = token.kind === "launch" ? capAtTrade(paidEach(t), newest, capAtRead) : stock || price === null || capPerUsd === null ? null : price * capPerUsd;
      return {
        key: t.id,
        name: t.handle ? `@${t.handle.replace(/^@/, "")}` : tv2ShortAddr(t.wallet),
        handle: t.handle,
        avatarUrl: t.avatarUrl,
        side: t.side,
        usd: t.usd,
        capUsd: cap,
        priceUsd: price,
        at: typeof t.at === "number" ? t.at : Date.parse(t.at),
      };
    });
  }, [sample, trades, token.kind, token.address, stock, capAtOpen, capAtRead, capPerUsd, opened]);
  const shown = filter === "all" ? rows : rows.filter((r) => r.side === filter);

  if (!sample && read.failed) return <ReadAgain onAgain={read.reload} />;
  if (!sample && read.loading) return <WaitingRows />;
  if (!sample && read.status === 401) return <EmptyList words="Sign in to see this" />;
  if (shown.length === 0) {
    const unread = !sample && (read.data?.unsupported || read.data?.reason);
    return <EmptyList words={rows.length > 0 ? `No ${filter === "buy" ? "buys" : "sells"} yet` : unread ? "No trades to show yet" : "No trades yet"} />;
  }
  return <TapeList rows={shown} now={now} />;
}
