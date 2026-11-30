"use client";
// The prediction-market board for the Confidence score: Polymarket and Kalshi
// crypto and tech markets, filtered to the traded coin's correlation and the
// Confidence timeframe's horizon (macro/predictionBoard.ts on the server).
// Read through our own route, never from the venues directly, so one read
// serves every viewer and no venue host is needed in the browser's policy.
//
// The rules live in max-ai/confidence/board.ts (pure, self-checked): when to
// ask again, what a failed or still-being-read answer does, and what the
// strip and the score see at a moment (a market only while the server would
// still list it, judged on the server's clock; a kept board for 15 minutes
// on the strip, 5 for the score). This hook wires a fetch (ended at
// FETCH_TIMEOUT_MS, so one hung request never freezes it) and a timer that
// re-renders when a market leaves or a keep runs out. The board of another
// coin or timeframe is never shown for this one.
import { useEffect, useMemo, useState } from "react";
import {
  NEW_BOARD_LOOP,
  boardStep,
  boardView,
  nextBoardChange,
  type BoardAnswer,
  type BoardLoop,
  type BoardState,
  type HeldBoard,
} from "@/features/max-ai/confidence/board";
import type { ConfidenceTf } from "@/features/max-ai/confidence/timeframes";
import type { PredictionBoard } from "@/features/max-ai/confidence/types";

export type { BoardState };

/** A refresh that has not answered by then is a failed read. */
const FETCH_TIMEOUT_MS = 20_000;
/** The view timer never waits longer than this at a time. A monthly board's
 *  markets close weeks out, and a timer longer than about 24.8 days (2^31 ms)
 *  fires at once in every browser — which, re-armed on every tick, would be a
 *  render loop. Waking once a day and re-arming costs nothing. */
const MAX_VIEW_WAIT_MS = 24 * 3_600_000;

export interface BoardRead {
  /** What the strip shows. */
  board: PredictionBoard | null;
  /** What the score reads (see boardView). */
  scoreBoard: PredictionBoard | null;
  state: BoardState;
  /** True until this coin and timeframe's first USABLE board is in (one with
   *  a market still open, or a genuinely empty horizon) or its first read has
   *  failed — through any "still being read" answers. The only time the
   *  wheel waits for the board: a later re-read never brings its loader back.
   *  Also true for a switched-off feed (nothing is read; the caller ignores
   *  it then). */
  firstRead: boolean;
  /** The server's clock minus this browser's: the strip's countdowns use it,
   *  so a row the score still reads never says "closed". */
  serverOffsetMs: number;
}

const isBoard = (v: unknown): v is PredictionBoard =>
  typeof v === "object" &&
  v !== null &&
  Array.isArray((v as PredictionBoard).markets) &&
  typeof (v as PredictionBoard).coin === "string" &&
  typeof (v as PredictionBoard).tf === "string";

const LOADING: BoardRead = { board: null, scoreBoard: null, state: "loading", firstRead: true, serverOffsetMs: 0 };

export function usePredictionBoard(coin: string | null, tf: ConfidenceTf): BoardRead {
  const key = coin ? `${coin}|${tf}` : null;
  // Each activation of a key (a switch to it, or the feed switched back on)
  // is a generation of its own, worked out while rendering (React's "adjust
  // state while rendering"), so what an earlier activation held is never
  // shown as current, not even for the one frame before an effect could
  // clear it.
  const [activation, setActivation] = useState<{ key: string | null; gen: number }>({ key, gen: 0 });
  let gen = activation.gen;
  if (activation.key !== key) {
    gen = activation.gen + 1;
    setActivation({ key, gen });
  }
  // What is held for this activation, and when it was set (the client's clock).
  const [held, setHeld] = useState<(HeldBoard & { key: string; gen: number; at: number }) | null>(null);
  // Set by the timer below at the next moment the view changes by itself.
  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (!coin || !key) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loop: BoardLoop = NEW_BOARD_LOOP;
    const load = async () => {
      // One request, ended by unmount or by the timeout, whichever is first.
      const req = new AbortController();
      const end = () => req.abort();
      ctl.signal.addEventListener("abort", end);
      const killer = setTimeout(end, FETCH_TIMEOUT_MS);
      const sentAt = Date.now();
      let body: unknown = null;
      try {
        const res = await fetch(`/api/max-ai/predictions?coin=${encodeURIComponent(coin)}&tf=${encodeURIComponent(tf)}`, {
          signal: req.signal,
          cache: "no-store",
        });
        if (res.ok) body = await res.json();
      } catch {
        body = null;
      } finally {
        clearTimeout(killer);
        ctl.signal.removeEventListener("abort", end);
      }
      if (ctl.signal.aborted) return;
      const answer: BoardAnswer =
        isBoard(body) && body.coin === coin && body.tf === tf ? { kind: "board", board: body, sentAt } : { kind: "failed" };
      const now = Date.now();
      const step = boardStep(loop, answer, now);
      loop = step.loop;
      if (step.held) setHeld({ key, gen, at: now, ...step.held });
      timer = setTimeout(load, step.nextMs);
    };
    void load();
    return () => {
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [coin, tf, key, gen]);

  const mine = held !== null && held.key === key && held.gen === gen ? held : null;
  const now = mine ? Math.max(mine.at, clock) : 0;
  const nextAt = mine ? nextBoardChange(mine, now) : null;
  useEffect(() => {
    if (nextAt === null) return;
    // A little after the moment, so the view computed then has moved past it;
    // re-armed after every tick (`clock`), so a timer that fired early is
    // simply set again.
    const t = setTimeout(() => setClock(Date.now()), Math.min(MAX_VIEW_WAIT_MS, Math.max(0, nextAt - Date.now()) + 50));
    return () => clearTimeout(t);
  }, [nextAt, clock]);
  // Memoised, so the score's read is recomputed only when what it reads
  // changes, not on every render.
  return useMemo(
    () => (mine ? { ...boardView(mine, now), firstRead: mine.state === "loading", serverOffsetMs: mine.skewMs } : LOADING),
    [mine, now]
  );
}
