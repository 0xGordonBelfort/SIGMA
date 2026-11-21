"use client";
// The sentiment strip of the catalysts area: the two or three most relevant
// macro prediction markets, each with its odds, its 24-hour move and a small
// chart of the odds over that day, and one toggle for the rest. (`embedded`,
// the perps tab's Signals card: the THREE most relevant markets and no
// others, in one list drawn directly on the card — no well, no toggle; see
// pickTopMarkets for the rule.) The heading row carries when the odds were
// read and whether they are a kept copy (Freshness).
// It describes what traders on those markets are paying. It must never read
// as a forecast or an instruction, never draw a chart or a change the feed
// did not carry, never page or scroll without end (the "more" list is a
// fixed-height box holding whatever is left of the feed's twelve, nine or
// ten rows), and never read the clock or
// storage during render — every string here comes from the feed.
import { useId, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Minus } from "lucide-react";
import { cn } from "../host";
import { COLUMN_WELL as WELL } from "../../perps/columnTheme";
import { COLOR, MICRO } from "../tokens";
import { Freshness } from "../core/Freshness";

// The house ROW hover on the right column's warm charcoal (perps/columnTheme.ts,
// COLUMN.tile): this strip sits in that column, not on the green-black.
const ROW_HOVER = "transition-colors duration-150 hover:bg-[#1e221e]";
import type { PredictionFeed, PredictionMarket } from "../core/analysisTypes";
import type { MacroState } from "./useMacro";

const TOP = 3;
/** The feed is capped at twelve upstream; the same number bounds this
 *  component so nothing it is handed can make the list longer. */
const MAX_SHOWN = 12;
const NOTE = "text-[11px] leading-snug text-[#8b938b]";
const SPARK_W = 56;
const SPARK_H = 22;
/** The chart's vertical span is never less than this many points of odds,
 *  so a market that barely moved draws flat instead of a magnified wobble. */
const SPARK_MIN_SPAN = 0.04;

/** "<1%", "88%", ">99%". Whole percents: the venue quotes in ticks, and a
 *  decimal here would claim more than a last trade says. */
export const oddsText = (p: number) => {
  const pct = p * 100;
  return pct < 1 ? "<1%" : pct > 99 ? ">99%" : `${Math.round(pct)}%`;
};

/** The words a crypto question uses for a coin, by the coin's ticker. Only
 *  used to PREFER a market about the coin on screen; a coin not listed here
 *  is matched by its ticker alone. */
const COIN_WORDS: Record<string, readonly string[]> = {
  BTC: ["bitcoin", "btc"],
  ETH: ["ethereum", "ether", "eth"],
  SOL: ["solana", "sol"],
};

/** THE RELEVANCE RULE for the three rows the Signals card shows, in full.
 *  It is a pure function of the feed's list (and the coin on screen), so the
 *  same feed always gives the same three, in the same order:
 *   1. the first rate-decision ("fed") market of the feed;
 *   2. the first crypto market whose question names the coin on screen, or,
 *      when none does (or no coin is given), the first crypto market;
 *   3. then the feed's own order fills what is left of the three.
 *  "First" is the feed's order, which polymarket.ts fixes: topic priority
 *  (fed, inflation, election, crypto, other), then 24-hour volume, then id.
 *  Nothing here scores, weights or reorders by anything else, and a topic
 *  with no market simply gives its place to step 3. */
export function pickTopMarkets(markets: readonly PredictionMarket[], coin?: string | null, count = TOP): PredictionMarket[] {
  const picked: PredictionMarket[] = [];
  const take = (m: PredictionMarket | undefined) => {
    if (m && picked.length < count && !picked.includes(m)) picked.push(m);
  };
  take(markets.find((m) => m.topic === "fed"));
  const crypto = markets.filter((m) => m.topic === "crypto");
  const words = coin ? (COIN_WORDS[coin.toUpperCase()] ?? [coin.toLowerCase()]) : [];
  const named = crypto.find((m) => {
    const q = m.question.toLowerCase();
    // Letters and digits only, so a ticker can never be read as a pattern;
    // one with nothing left matches nothing.
    return words.some((w) => {
      const plain = w.replace(/[^a-z0-9]/g, "");
      return plain !== "" && new RegExp(`\\b${plain}\\b`).test(q);
    });
  });
  take(named ?? crypto[0]);
  for (const m of markets) take(m);
  return picked;
}

function Sparkline({ history }: { history: number[] }) {
  const lo = Math.min(...history);
  const hi = Math.max(...history);
  const span = Math.max(hi - lo, SPARK_MIN_SPAN);
  const mid = (hi + lo) / 2;
  const pad = 2;
  const points = history
    .map((p, i) => {
      const x = pad + (i / (history.length - 1)) * (SPARK_W - pad * 2);
      const y = pad + (1 - (p - (mid - span / 2)) / span) * (SPARK_H - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      role="img"
      aria-label={`Odds over the last 24 hours: from ${oddsText(history[0])} to ${oddsText(history[history.length - 1])}`}
      className="shrink-0"
    >
      {/* Green whatever the direction, as the founder asked; the arrow and
          the signed number beside it carry the direction. */}
      <polyline
        points={points}
        fill="none"
        stroke={COLOR.up}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Change({ pts }: { pts: number | null }) {
  if (pts === null) return <span className="shrink-0 text-[10px] text-[#646c64]">24h change not available</span>;
  // Direction is read from the rounded figure, so "0.0" never carries an
  // arrow. Told three ways (arrow, sign, a word for screen readers); colour
  // only repeats it.
  const shown = Math.round(pts * 10) / 10;
  const dir = shown > 0 ? "up" : shown < 0 ? "down" : "flat";
  const Arrow = dir === "up" ? ArrowUp : dir === "down" ? ArrowDown : Minus;
  const color = dir === "up" ? COLOR.up : dir === "down" ? COLOR.rose : COLOR.muted;
  return (
    <span className="flex shrink-0 items-center gap-0.5 text-[11px] font-bold tabular-nums" style={{ color }}>
      <Arrow className="h-3 w-3 shrink-0" aria-hidden />
      <span className="sr-only">{dir === "flat" ? "flat, " : `${dir} `}</span>
      {shown > 0 ? "+" : shown < 0 ? "−" : ""}
      {Math.abs(shown).toFixed(1)} pts
      <span className="sr-only"> in 24 hours</span>
    </span>
  );
}

function Row({ m, flat = false }: { m: PredictionMarket; flat?: boolean }) {
  return (
    <li>
      <a
        href={m.url}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "flex items-center gap-2 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white",
          // Flat: the row is flush with the card's text column, and has no
          // tile-coloured hover — that would be the second tone the card
          // must not have.
          flat ? "rounded-sm" : cn("px-2.5", ROW_HOVER)
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 break-words text-[12px] font-bold leading-snug text-white" title={m.question}>
            {m.question}
          </span>
          <span className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="min-w-0 max-w-full truncate text-[11px] text-[#c9d1c9]" title={m.outcome}>
              {m.outcome}
            </span>
            {/* The word matters: a named outcome can itself be a percentage
                ("3.7%"), and two bare percentages side by side do not say
                which one is the odds. */}
            <span className="flex shrink-0 items-baseline gap-1">
              <span className="text-[10px] font-semibold text-[#8b938b]">odds</span>
              <span className="text-[12px] font-extrabold tabular-nums text-white">{oddsText(m.probability)}</span>
            </span>
            <Change pts={m.changePts24h} />
          </span>
        </span>
        {/* Two points make a line; fewer is no chart, never a flat one. */}
        {m.history.length >= 2 && <Sparkline history={m.history} />}
        <span className="sr-only">Opens the market on Polymarket in a new tab</span>
      </a>
    </li>
  );
}

export function PredictionStrip({
  predictions,
  state,
  embedded = false,
  coin,
  className,
}: {
  /** The market on screen, as its ticker ("BTC"): `embedded` prefers the
   *  crypto question that names it (pickTopMarkets). */
  coin?: string | null;
  /** The macro feed's prediction block. null or undefined: not connected. */
  predictions: PredictionFeed | null | undefined;
  state: MacroState;
  /** True in the perps tab's Signals card, where the strip is an open block
   *  of the card and not a card in it (founder, 2026-11-21: "a single
   *  charcoal background throughout — no two-tone bubbles"): the label, then
   *  EVERY market of the feed in one list, in flow at its full height (the
   *  column is the scroller; a second one nested in it traps the wheel),
   *  directly on the card's colour — no well, no border, no "More markets"
   *  toggle. Hairlines separate the rows. THREE rows, the most relevant
   *  (pickTopMarkets); the rest of the feed is not drawn here. */
  embedded?: boolean;
  className?: string;
}) {
  const [more, setMore] = useState(false);
  const listId = useId();
  const markets = predictions?.markets ?? [];
  // Three up front; two when the third has no chart to show, so the strip
  // never ends on a row that looks unfinished.
  const third = markets[TOP - 1];
  const topCount = third && third.history.length < 2 ? TOP - 1 : TOP;
  const top = markets.slice(0, topCount);
  // Everything else up to the cap: with two up front that is ten, so the
  // twelfth market is not silently dropped.
  const rest = markets.slice(topCount, MAX_SHOWN);

  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={MICRO}>Prediction markets</h3>
        {/* The attribution, then when the odds were read. A kept copy (the
            venue or the feed did not answer the latest read) is "Stale". */}
        <Freshness
          source="via Polymarket"
          asOf={predictions?.asOf}
          stale={predictions != null && (predictions.stale === true || state === "error")}
          loading={!predictions && state === "loading"}
          name="Prediction markets"
        />
      </div>

      {!predictions ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>
          {state === "loading"
            ? "Loading prediction markets."
            : "Prediction markets are not connected right now. No odds are shown."}
        </p>
      ) : markets.length === 0 ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>No macro prediction markets are active right now.</p>
      ) : embedded ? (
        <ul className="mt-0.5 animate-sigma-overlay-in divide-y divide-[#232723]">
          {pickTopMarkets(markets, coin).map((m) => (
            <Row key={m.id} m={m} flat />
          ))}
        </ul>
      ) : (
        <div className="mt-1.5 animate-sigma-overlay-in">
          <ul className={cn(WELL, "divide-y divide-[#232723] overflow-hidden bg-[#0e100e]")}>
            {top.map((m) => (
              <Row key={m.id} m={m} />
            ))}
          </ul>

          {rest.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={more}
                aria-controls={listId}
                onClick={() => setMore((v) => !v)}
                className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left text-[11px] font-semibold text-[#c9d1c9] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <span className="tabular-nums">More markets ({rest.length})</span>
                <ChevronDown
                  size={13}
                  className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", more && "rotate-180")}
                  aria-hidden
                />
              </button>
              {more && (
                // A fixed-height box that scrolls inside itself: the whole
                // remainder is here, there is nothing further to load.
                <ul
                  id={listId}
                  className={cn(
                    WELL,
                    "mt-1 max-h-[212px] animate-sigma-overlay-in divide-y divide-[#232723] overflow-y-auto overflow-x-hidden bg-[#0e100e]"
                  )}
                >
                  {rest.map((m) => (
                    <Row key={m.id} m={m} />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      {/* `embedded`: no footnote. Out of its dropdown the strip is always on
          screen, and the founder allows no explanatory text on that surface;
          the "via Polymarket" attribution in the heading row stays. The
          failed-refresh line below is a state, not an explanation, so it
          stays everywhere. */}
      {!embedded && (
        <p className="mt-1.5 text-[10px] leading-snug text-[#8b938b]">
          Odds are what traders on that market are paying, not a forecast by Sigma.
          {predictions && markets.length > 0 ? ` ${predictions.note}` : ""}
        </p>
      )}
      {!embedded && state === "error" && predictions && (
        <p className="mt-0.5 text-[10px] leading-snug text-[#8b938b]">The last refresh failed. Showing the previous read.</p>
      )}
    </div>
  );
}
