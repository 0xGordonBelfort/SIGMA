"use client";
// The prediction-market board for the Confidence score: Polymarket and Kalshi
// crypto and tech markets, filtered to the traded coin's correlation and the
// Confidence timeframe's horizon (macro/predictionBoard.ts on the server).
// Read through our own route, never from the venues directly, so one read
// serves every viewer and no venue host is needed in the browser's policy.
//
// The rules live in max-ai/confidence/board.ts (pure, self-checked): when to
// ask again, what a failed or still-being-read answer does, and what the
// strip and the score see at a moment (closed markets never; a kept board
// for 15 minutes on the strip, 5 for the score). This hook wires a fetch
// (ended at FETCH_TIMEOUT_MS, so one hung request never freezes it) and a
// timer that re-renders when a market closes or a keep runs out. The board
// of another coin or timeframe is never shown for this one.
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

export interface BoardRead {
  /** What the strip shows. */
  board: PredictionBoard | null;
  /** What the score reads (see boardView). */
  scoreBoard: PredictionBoard | null;
  state: BoardState;
}

const isBoard = (v: unknown): v is PredictionBoard =>
  typeof v === "object" &&
  v !== null &&
  Array.isArray((v as PredictionBoard).markets) &&
  typeof (v as PredictionBoard).coin === "string" &&
  typeof (v as PredictionBoard).tf === "string";

const LOADING: BoardRead = { board: null, scoreBoard: null, state: "loading" };

export function usePredictionBoard(coin: string | null, tf: ConfidenceTf): BoardRead {
  const key = coin ? `${coin}|${tf}` : null;
  // What is held for `key`, and when it was set (the client's clock).
  const [held, setHeld] = useState<(HeldBoard & { key: string; at: number }) | null>(null);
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
        isBoard(body) && body.coin === coin && body.tf === tf ? { kind: "board", board: body } : { kind: "failed" };
      const now = Date.now();
      const step = boardStep(loop, answer, now);
      loop = step.loop;
      if (step.held) setHeld({ key, at: now, ...step.held });
      timer = setTimeout(load, step.nextMs);
    };
    void load();
    return () => {
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [coin, tf, key]);

  const mine = held !== null && held.key === key ? held : null;
  const now = mine ? Math.max(mine.at, clock) : 0;
  const nextAt = mine ? nextBoardChange(mine, now) : null;
  useEffect(() => {
    if (nextAt === null) return;
    // A little after the moment, so the view computed then has moved past it.
    const t = setTimeout(() => setClock(Date.now()), Math.max(0, nextAt - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [nextAt]);
  // Memoised, so the score's read is recomputed only when what it reads
  // changes, not on every render.
  return useMemo(() => (mine ? { ...boardView(mine, now), state: mine.state } : LOADING), [mine, now]);
}
