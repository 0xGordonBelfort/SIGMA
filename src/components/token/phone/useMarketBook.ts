"use client";

// Everything a thesis market's page shows, and what its buttons do.
//
// A REAL MARKET is one read, GET /api/prediction-markets/[slug]/book, read
// again every quarter of a minute and at once when somebody trades in it (the
// bet route announces each trade on the market's own channel).
//
// A BUY goes to POST /api/prediction-markets/bet, the ledger every prediction
// card in the app buys from, and it takes the founder's five percent from the
// buy before the rest becomes shares (lib/thesis/fee). ⚠️ It is the PAPER
// ledger: no money moves and nothing pays out. The screens no longer say so
// (founder, 2026-12-27: "No preview data badges nothing. Market ready"), and
// show no diamonds for it. The order book that takes real money, with the same
// fee and the same split, is written and not live; when it is, this is the one
// place a buy is sent from.
//
// A SAMPLE MARKET (its id starts "demo-") is made up whole (tabSamples), and a
// practice run sends nothing either.

import { useCallback, useEffect, useMemo, useState } from "react";
import { subscribeMarketChannel } from "@/lib/prediction-markets/marketChannelBus";
import { createClient } from "@/lib/supabase/client";
import type { LiveThesisMarket, MarketBook, MarketBookAnswer, MarketSide, OddsPoint } from "@/lib/thesis/market";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { NO_CONNECTION, lookUp } from "./lookUp";
import { usdFull } from "./phoneTokenMath";
import { useSampleFollows } from "./sampleFollows";
import { toggleSampleStar, useSampleStars } from "./sampleStars";
import { sampleBook, sampleOdds, sampleRule } from "./tabSamples";
import { useRead } from "./useRead";

const EVERY_MS = 15_000;
/** How long a sample buy takes, so the button's wait is seen. */
const SAMPLE_MS = 650;
/** Trades announced together are read together. */
const GATHER_MS = 400;

const bookUrl = (slug: string) => `/api/prediction-markets/${encodeURIComponent(slug)}/book`;

export const isSampleMarket = (m: Pick<LiveThesisMarket, "id">): boolean => m.id.startsWith("demo-");

export interface MarketView extends MarketBook {
  /** The market at its newest odds. */
  market: LiveThesisMarket;
  /** These are samples. */
  sample: boolean;
  /** What Yes has stood at, oldest first; empty until it is read. */
  history: readonly OddsPoint[];
  openedAt: number | null;
  /** How it is decided, in words. */
  rule: string | null;
  loading: boolean;
  failed: boolean;
  reload: () => void;
  /** Whether the reader follows somebody in it. */
  follows: (handle: string) => boolean;
  /** Kept on the reader's list. */
  starred: boolean;
  star: () => void;
  /** Buys `usd` dollars of a side. True when it was bought. */
  buy: (side: MarketSide, usd: number) => Promise<boolean>;
}

const NOTHING: MarketBook = { trades: [], holds: [] };

/** Why a buy was not made. */
function refusal(status: number, body: { error?: unknown; message?: unknown } | null): string {
  const code = typeof body?.error === "string" ? body.error : "";
  if (status === 401) return "Sign in to buy.";
  if (status === 429) return typeof body?.message === "string" ? body.message : "Slow down. Try again in a moment.";
  if (code === "MARKET_CLOSED" || code === "MARKET_PAST_CLOSE") return "This market has closed.";
  return "Couldn't buy. Try again.";
}

export function useMarketBook({
  market: known,
  thesis,
  practice,
  opened,
  onTraded,
}: {
  /** The market as the thesis carries it; null while none is open. */
  market: LiveThesisMarket | null;
  /** The thesis it stands on: a sample market is seeded by whoever wrote it. */
  thesis: TokenThesis | null;
  /** Nothing is sent on a practice run, or about a sample token. */
  practice: boolean;
  /** When the page was opened: a sample's history ends there. */
  opened: number;
  /** A side was bought: whatever else shows the market reads it again. */
  onTraded: () => void;
}): MarketView | null {
  const sample = known !== null && isSampleMarket(known);
  const author = thesis?.author.handle ?? "";
  const slug = known !== null && !sample ? known.slug : null;
  const read = useRead<Partial<MarketBookAnswer>>(slug ? bookUrl(slug) : null, EVERY_MS);
  const { data, reload } = read;

  useEffect(() => {
    if (!slug) return;
    let timer = 0;
    const off = subscribeMarketChannel(createClient(), slug, "bet:created", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, GATHER_MS);
    });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, [slug, reload]);

  // What the reader's own buy left the odds at, until the next read has it.
  const [after, setAfter] = useState<{ of: unknown; market: LiveThesisMarket } | null>(null);
  const market = after !== null && after.of === data && after.market.id === known?.id ? after.market : (data?.market ?? known);

  // A sample market, whole.
  const made = useMemo(() => {
    if (known === null || !sample) return null;
    const history = sampleOdds(known, opened);
    return { history, book: sampleBook(known, author, history, opened), rule: sampleRule(known) };
  }, [known, sample, author, opened]);
  const sampleFollows = useSampleFollows();
  const following = useMemo(() => new Set(data?.following ?? []), [data]);

  // The star: the reader's own, over what was read.
  const [star, setStar] = useState<{ id: string; on: boolean } | null>(null);
  const pretends = sample || practice;
  const sampleStars = useSampleStars();
  const starred = known !== null && (pretends ? sampleStars.has(known.id) : star !== null && star.id === known.id ? star.on : data?.starred === true);
  const onStar = useCallback(() => {
    if (!known) return;
    if (pretends) {
      if (thesis) toggleSampleStar({ ...thesis, market: known });
      return;
    }
    const next = !starred;
    if (data?.starred === undefined) return;
    if (data.starred === null) {
      toast("Sign in to save a market.");
      return;
    }
    setStar({ id: known.id, on: next });
    void (async () => {
      const res = await fetch(`/api/prediction-markets/${encodeURIComponent(known.slug)}/engagement`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "BOOKMARK" }),
      }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as { active?: unknown } | null | undefined;
      if (res?.ok) {
        // The route turns it round, so it says which way it now stands.
        if (typeof body?.active === "boolean") setStar({ id: known.id, on: body.active });
        return;
      }
      setStar({ id: known.id, on: !next });
      toast(res?.status === 401 ? "Sign in to save a market." : "Couldn't save the market. Try again.");
    })();
  }, [known, thesis, starred, pretends, data]);

  const buy = useCallback(
    async (side: MarketSide, usd: number): Promise<boolean> => {
      if (!market) return false;
      if (pretends) {
        await new Promise((done) => window.setTimeout(done, SAMPLE_MS));
        toast(`You bought ${usdFull(usd)} of ${side}`);
        return true;
      }
      const outcome = market.sides.find((o) => o.label === side);
      if (!outcome) return false;
      const before = new Set(data?.mine ?? []);
      const sentAt = Date.now();
      const res = await fetch("/api/prediction-markets/bet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId: market.id, outcomeId: outcome.id, stakeUsdc: usd }),
      }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as
        | { error?: unknown; message?: unknown; market?: { volumeUsdc?: string; outcomes?: { id: string; currentPrice: string }[] } }
        | null
        | undefined;
      // No answer, or one from in front of the app: the trade is looked for.
      if (!res || res.status >= 500) {
        const there = await lookUp<MarketBookAnswer>(bookUrl(market.slug), (answer) =>
          answer.trades.some(
            (o) => answer.mine.includes(o.key) && !before.has(o.key) && o.side === side && Math.abs(o.usd - usd) < 0.005 && o.at > sentAt - 60_000
          )
        );
        if (there !== true) {
          toast(there === null ? NO_CONNECTION : "Couldn't buy. Try again.");
          return false;
        }
      } else if (!res.ok) {
        toast(refusal(res.status, body ?? null));
        return false;
      }
      const priced = body?.market?.outcomes;
      if (priced) {
        const volume = Number(body?.market?.volumeUsdc);
        setAfter({
          of: data,
          market: {
            ...market,
            volumeUsd: Number.isFinite(volume) ? volume : market.volumeUsd,
            sides: market.sides.map((o) => {
              const price = Number(priced.find((q) => q.id === o.id)?.currentPrice);
              return price > 0 && price < 1 ? { ...o, price } : o;
            }),
          },
        });
      }
      toast(`You bought ${usdFull(usd)} of ${side}`);
      reload();
      onTraded();
      return true;
    },
    [market, pretends, data, reload, onTraded]
  );

  if (known === null || market === null) return null;
  const book = made?.book ?? (data?.trades && data.holds ? { trades: data.trades, holds: data.holds } : NOTHING);
  return {
    ...book,
    market,
    sample,
    history: made?.history ?? data?.history ?? [],
    openedAt: made?.history[0]?.t ?? data?.openedAt ?? null,
    rule: made?.rule ?? null,
    loading: !sample && read.loading,
    failed: !sample && read.failed,
    reload,
    follows: sample ? sampleFollows : (handle) => following.has(handle),
    starred,
    star: onStar,
    buy,
  };
}
