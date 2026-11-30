"use client";
// The Confidence score's prediction-market strip on the Perps tab: the top
// ranked markets of the board (macro/predictionBoard.ts via
// usePredictionBoard), drawn exactly like PredictionStrip's embedded rows —
// the "Prediction markets" heading row with its Freshness line, then flat
// rows on the card's own colour with hairline dividers: no well, no toggle,
// no footnote, and no helper text under anything (founder rule).
// Each row: the question (a link to the market), then one line — the venue,
// the market's own odds, when it resolves, and the asset with its
// correlation to the traded coin. It describes what traders on those markets
// are paying; it must never read as a forecast or an instruction, never draw
// a figure the board did not carry, and never read the clock during render
// (the countdown comes from a clock store whose server snapshot is null).
import { useSyncExternalStore } from "react";
import { cn } from "../host";
import { MICRO } from "../tokens";
import { Freshness } from "../core/Freshness";
import type { PredictionBoard } from "../confidence/types";
import { oddsText } from "./PredictionStrip";

/** How many ranked markets the strip shows (the board keeps up to twelve). */
const SHOWN = 4;
const NOTE = "text-[11px] leading-snug text-[#8b938b]";

// The countdown's clock, as an external store (the MaxAiAdvanced pattern):
// null on the server, so no time is rendered until the browser has mounted.
const CLOCK_TICK_MS = 15_000;
const subscribeClock = (onTick: () => void) => {
  const id = setInterval(onTick, CLOCK_TICK_MS);
  return () => clearInterval(id);
};
// Quantised so the snapshot is stable between ticks, as the hook requires.
const clockNow = () => Math.floor(Date.now() / CLOCK_TICK_MS) * CLOCK_TICK_MS;
const clockOnServer = () => null;

/** "in <1m", "in 12m", "in 3h", "in 2d" (rounded down), "closed" once past. */
export function closesInText(closesAt: number, now: number): string {
  const dt = closesAt - now;
  if (!(dt > 0)) return "closed";
  if (dt < 60_000) return "in <1m";
  if (dt < 3_600_000) return `in ${Math.floor(dt / 60_000)}m`;
  if (dt < 86_400_000) return `in ${Math.floor(dt / 3_600_000)}h`;
  return `in ${Math.floor(dt / 86_400_000)}d`;
}

/** "0.86", "−0.32" (a true minus sign; never "−0.00"). */
export function corrText(c: number): string {
  const s = Math.abs(c).toFixed(2);
  return c < 0 && s !== "0.00" ? `−${s}` : s;
}

type Row = PredictionBoard["markets"][number];

const Dot = () => (
  <span aria-hidden className="text-[#646c64]">
    ·
  </span>
);

function BoardRow({ m, now }: { m: Row; now: number | null }) {
  const venue = m.venue === "kalshi" ? "Kalshi" : "Polymarket";
  // Up/down markets are asked as "up"; a strike market in its own words, Yes.
  const word = m.shape === "updown" ? "Up" : "Yes";
  const p = m.shape === "updown" ? m.upProbability : (m.yesProbability ?? m.upProbability);
  return (
    <li>
      <a
        href={m.url}
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-2 rounded-sm py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
      >
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 break-words text-[12px] font-bold leading-snug text-white" title={m.question}>
            {m.question}
          </span>
          <span className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11px] text-[#c9d1c9]">
            <span>{venue}</span>
            <Dot />
            <span className="flex shrink-0 items-baseline gap-1">
              <span className="text-[10px] font-semibold text-[#8b938b]">{word}</span>
              <span className="text-[12px] font-extrabold tabular-nums text-white">{oddsText(p)}</span>
            </span>
            {now !== null && (
              <>
                <Dot />
                <span className="tabular-nums">{closesInText(m.closesAt, now)}</span>
              </>
            )}
            <Dot />
            <span className="tabular-nums">
              {m.asset} · corr {corrText(m.correlation)}
            </span>
          </span>
        </span>
        <span className="sr-only">Opens the market on {venue} in a new tab</span>
      </a>
    </li>
  );
}

export function PredictionBoardStrip({
  board,
  state,
  tfLabel,
  serverOffsetMs = 0,
  className,
}: {
  /** The board for the traded coin and the Confidence timeframe; null until
   *  the first read lands (or when it could not be read). */
  board: PredictionBoard | null;
  state: "loading" | "ready" | "error";
  /** The timeframe's toggle label ("5M", "1D"), for the empty line. */
  tfLabel: string;
  /** The server's clock minus this browser's (usePredictionBoard): the rows'
   *  countdowns run on the server's clock, the one the board is trimmed on,
   *  so a row that is shown never says "closed". */
  serverOffsetMs?: number;
  className?: string;
}) {
  const now = useSyncExternalStore(subscribeClock, clockNow, clockOnServer);
  const kalshi = (board?.scanned.kalshi ?? 0) > 0;
  // An empty board whose venue (or its odds) did not answer is never an
  // empty horizon: with nothing scanned, the venue is not connected; with
  // markets scanned, their odds could not be read. A board the server was
  // still reading reaches here only after the hook's quick re-asks: it says
  // so, never "not connected".
  const stillReading = board != null && board.markets.length === 0 && board.pending === true;
  const failedEmpty = board != null && board.markets.length === 0 && board.unread === true;
  const notConnected = !board || (failedEmpty && board.scanned.polymarket + board.scanned.kalshi === 0);
  const oddsUnread = failedEmpty && !notConnected;
  const markets = board?.markets.slice(0, SHOWN) ?? [];

  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={MICRO}>Prediction markets</h3>
        <Freshness
          source={kalshi ? "via Polymarket and Kalshi" : "via Polymarket"}
          asOf={board?.asOf}
          stale={board != null && (board.stale === true || state === "error")}
          loading={!board && state === "loading"}
          name="Prediction markets"
        />
      </div>

      {!board && state === "loading" ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>Loading prediction markets.</p>
      ) : stillReading ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>Prediction markets are still being read. No odds are shown.</p>
      ) : notConnected ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>
          Prediction markets are not connected right now. No odds are shown.
        </p>
      ) : oddsUnread ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>
          Prediction-market odds could not be read right now. No odds are shown.
        </p>
      ) : markets.length === 0 ? (
        <p className={cn(NOTE, "mt-1.5 animate-sigma-overlay-in")}>
          No crypto or tech market resolves inside the {tfLabel} horizon.
        </p>
      ) : (
        <ul className="mt-0.5 animate-sigma-overlay-in divide-y divide-[#232723]">
          {markets.map((m) => (
            <BoardRow key={m.id} m={m} now={now === null ? null : now + serverOffsetMs} />
          ))}
        </ul>
      )}
    </div>
  );
}
