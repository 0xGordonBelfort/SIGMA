"use client";
// The prediction-market board for the Confidence score: Polymarket and Kalshi
// crypto and tech markets, filtered to the traded coin's correlation and the
// Confidence timeframe's horizon (macro/predictionBoard.ts on the server).
// Read through our own route, never from the venues directly, so one read
// serves every viewer and no venue host is needed in the browser's policy.
//
// Polled once a minute. A refresh that fails (or hangs past FETCH_TIMEOUT_MS)
// is tried again sooner (RETRY_MS). Through failed refreshes the strip keeps
// the last good board, marked stale, for KEEP_MS; the SCORE reads it for
// only SCORE_KEEP_MS, and neither ever shows or reads a market that has
// closed since. A board the server was still reading (`pending`) is still
// loading, asked for again within seconds. The board of another coin or
// timeframe is never shown for this one.
import { useEffect, useState } from "react";
import { openPart } from "@/features/max-ai/confidence/board";
import type { ConfidenceTf } from "@/features/max-ai/confidence/timeframes";
import type { PredictionBoard } from "@/features/max-ai/confidence/types";

const POLL_MS = 60_000;
/** After a failed read, the next two tries come this soon; then POLL_MS. */
const RETRY_MS = [5_000, 15_000];
/** A board the server was still reading is asked for again this soon, up to
 *  this many times in a row before it counts as a failed read. */
const PENDING_RETRY_MS = 3_000;
const PENDING_TRIES = 3;
/** A refresh that has not answered by then is a failed read: one hung
 *  request must never freeze the hook (no expiry, no stale mark). */
const FETCH_TIMEOUT_MS = 20_000;
/** The strip keeps showing the last good board through failed refreshes for
 *  this long after it arrived, marked stale… */
const KEEP_MS = 15 * 60_000;
/** …the score reads it for only this long: the server's own keep for an
 *  odds read (PRICE_KEEP_MS). A board the server had already marked stale is
 *  not kept for the score at all. */
const SCORE_KEEP_MS = 5 * 60_000;

export type BoardState = "loading" | "ready" | "error";

export interface BoardRead {
  /** What the strip shows. */
  board: PredictionBoard | null;
  /** What the score reads: the same board while it is current; through
   *  failed refreshes, the kept board's open markets for SCORE_KEEP_MS, then
   *  what the failed read answered (or nothing). */
  scoreBoard: PredictionBoard | null;
  state: BoardState;
}

const isBoard = (v: unknown): v is PredictionBoard =>
  typeof v === "object" &&
  v !== null &&
  Array.isArray((v as PredictionBoard).markets) &&
  typeof (v as PredictionBoard).coin === "string" &&
  typeof (v as PredictionBoard).tf === "string";

/** A board that answered with no market because a venue or its odds did not
 *  answer is a failed read, not an empty horizon. */
const failedRead = (b: PredictionBoard) => b.markets.length === 0 && b.unread === true;

const LOADING: BoardRead = { board: null, scoreBoard: null, state: "loading" };

export function usePredictionBoard(coin: string | null, tf: ConfidenceTf): BoardRead {
  const key = coin ? `${coin}|${tf}` : null;
  const [held, setHeld] = useState<(BoardRead & { key: string }) | null>(null);
  useEffect(() => {
    if (!coin || !key) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The last good board for this coin and timeframe, and when it arrived.
    let good: PredictionBoard | null = null;
    let goodAt = 0;
    let fails = 0;
    let pendings = 0;
    const next = (ms: number) => {
      if (!ctl.signal.aborted) timer = setTimeout(load, ms);
    };
    const failed = (answered: PredictionBoard | null) => {
      const now = Date.now();
      const age = now - goodAt;
      const kept = good && age <= KEEP_MS ? openPart(good, now) : null;
      const forScore = good && !good.stale && age <= SCORE_KEEP_MS ? openPart(good, now) : null;
      const shown = answered && !answered.pending ? answered : null;
      setHeld({
        key,
        board: kept ? { ...kept, stale: true } : shown,
        scoreBoard: forScore ? { ...forScore, stale: true } : shown,
        state: "error",
      });
      next(fails < RETRY_MS.length ? RETRY_MS[fails] : POLL_MS);
      fails += 1;
    };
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
      if (!isBoard(body) || body.coin !== coin || body.tf !== tf) {
        failed(null);
        return;
      }
      if (body.pending && pendings < PENDING_TRIES) {
        // Still being read on the server: what is shown stays (a good board,
        // or the loading line), and the next ask comes within seconds.
        pendings += 1;
        if (!good) setHeld({ key, ...LOADING });
        next(PENDING_RETRY_MS);
        return;
      }
      pendings = 0;
      if (body.pending || failedRead(body)) {
        failed(body);
        return;
      }
      good = body;
      goodAt = Date.now();
      fails = 0;
      setHeld({ key, board: body, scoreBoard: body, state: "ready" });
      next(POLL_MS);
    };
    void load();
    return () => {
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [coin, tf, key]);
  if (!key || !held || held.key !== key) return LOADING;
  return { board: held.board, scoreBoard: held.scoreBoard, state: held.state };
}
