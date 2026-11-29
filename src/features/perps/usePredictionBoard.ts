"use client";
// The prediction-market board for the Confidence score: Polymarket and Kalshi
// crypto and tech markets, filtered to the traded coin's correlation and the
// Confidence timeframe's horizon (macro/predictionBoard.ts on the server).
// Read through our own route, never from the venues directly, so one read
// serves every viewer and no venue host is needed in the browser's policy.
// Polled once a minute; a failed refresh keeps the last good board, and the
// board of another coin or timeframe is never shown for this one.
import { useEffect, useState } from "react";
import type { ConfidenceTf } from "@/features/max-ai/confidence/timeframes";
import type { PredictionBoard } from "@/features/max-ai/confidence/types";

const POLL_MS = 60_000;

export type BoardState = "loading" | "ready" | "error";

const isBoard = (v: unknown): v is PredictionBoard =>
  typeof v === "object" &&
  v !== null &&
  Array.isArray((v as PredictionBoard).markets) &&
  typeof (v as PredictionBoard).coin === "string" &&
  typeof (v as PredictionBoard).tf === "string";

/** A board kept through failed refreshes is shown (marked stale) for at most
 *  this long after its last good read, then dropped. */
const KEEP_MS = 15 * 60_000;

/** A board that answered but has no market and carries errors is a failed
 *  read (a venue or its odds did not answer), not an empty horizon. */
const failedRead = (b: PredictionBoard) => b.markets.length === 0 && b.errors.length > 0;

export function usePredictionBoard(coin: string | null, tf: ConfidenceTf): { board: PredictionBoard | null; state: BoardState } {
  const key = coin ? `${coin}|${tf}` : null;
  const [held, setHeld] = useState<{ key: string; board: PredictionBoard | null; state: BoardState } | null>(null);
  useEffect(() => {
    if (!coin || !key) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // When this coin and timeframe last had a good board (0 = never).
    let goodAt = 0;
    let good: PredictionBoard | null = null;
    const failed = (answered: PredictionBoard | null) => {
      // Within KEEP_MS of the last good read, keep showing it, marked stale;
      // after that, or with none, show what answered (an empty board that
      // says what failed) or nothing.
      if (good && Date.now() - goodAt <= KEEP_MS) setHeld({ key, board: { ...good, stale: true }, state: "error" });
      else setHeld({ key, board: answered, state: "error" });
    };
    const load = async () => {
      try {
        const res = await fetch(`/api/max-ai/predictions?coin=${encodeURIComponent(coin)}&tf=${encodeURIComponent(tf)}`, {
          signal: ctl.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`BOARD_${res.status}`);
        const body: unknown = await res.json();
        if (!isBoard(body) || body.coin !== coin || body.tf !== tf) throw new Error("BOARD_SHAPE");
        if (ctl.signal.aborted) return;
        if (failedRead(body)) failed(body);
        else {
          good = body;
          goodAt = Date.now();
          setHeld({ key, board: body, state: "ready" });
        }
      } catch {
        if (!ctl.signal.aborted) failed(null);
      }
      if (!ctl.signal.aborted) timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [coin, tf, key]);
  if (!key || !held || held.key !== key) return { board: null, state: "loading" };
  return { board: held.board, state: held.state };
}
