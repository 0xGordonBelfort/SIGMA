// The prediction board on the CLIENT: pure, so the hook
// (perps/usePredictionBoard.ts) only wires a fetch and two timers to it and
// the self-check can run every transition. The board itself is built on the
// server (macro/predictionBoard.ts).
//
// Two parts:
//   • boardStep: one answer of the poll → the loop's next state, what to
//     hold, and when to ask again (failed reads come back sooner; a board the
//     server was still reading is asked for again within seconds and never
//     turns an "error" back into "loading");
//   • boardView: what the strip shows and what the score reads at a moment.
//     A market that has closed is never shown or read, and through failed
//     refreshes the last good board is kept, marked stale, for 15 minutes on
//     the strip and 5 minutes for the score.
import type { PredictionBoard, Strength } from "./types";

/** A good board is asked for again after this… */
export const BOARD_POLL_MS = 60_000;
/** …a failed read after these, then BOARD_POLL_MS. */
export const BOARD_RETRY_MS = [5_000, 15_000] as const;
/** A board the server was still reading is asked for again this soon, up to
 *  this many times in a row before it counts as a failed read. */
export const BOARD_PENDING_RETRY_MS = 3_000;
export const BOARD_PENDING_TRIES = 3;
/** After a market closes, the next ask comes this soon (a fresh board). */
export const BOARD_AFTER_CLOSE_MS = 1_500;
/** Through failed refreshes the strip keeps the last good board this long
 *  after it arrived, marked stale… */
export const BOARD_KEEP_MS = 15 * 60_000;
/** …and the score reads it this long: the server's own keep for an odds read
 *  (PRICE_KEEP_MS). A board the server had already marked stale is not kept
 *  for the score at all. */
export const BOARD_SCORE_KEEP_MS = 5 * 60_000;

export type BoardState = "loading" | "ready" | "error";

/** Σ weight × direction × sign(correlation) / Σ weight over `markets`, held
 *  to ±1 — the server's own formula (buildBoard) — or null with none. */
export function boardStrength(markets: PredictionBoard["markets"]): Strength | null {
  const sumW = markets.reduce((s, m) => s + m.weight, 0);
  if (markets.length === 0 || !(sumW > 0)) return null;
  const v = markets.reduce((s, m) => s + m.weight * m.direction * Math.sign(m.correlation), 0) / sumW;
  return Math.round(Math.max(-1, Math.min(1, v)) * 1e4) / 1e4;
}

/** The board with only the markets still open at `now`, its strength
 *  recomputed over them; null when none is left. A closed window's odds are
 *  history, never a reading. */
export function openPart(board: PredictionBoard, now: number): PredictionBoard | null {
  const open = board.markets.filter((m) => m.closesAt > now);
  if (open.length === 0) return null;
  if (open.length === board.markets.length) return board;
  return { ...board, markets: open, strength: boardStrength(open) };
}

/** A board that answered with no market because a venue, part of its
 *  listings or its odds did not answer: a failed read, not an empty horizon. */
export const isFailedRead = (b: PredictionBoard) => b.markets.length === 0 && b.unread === true;

/** What the hook holds for one coin and timeframe. */
export interface HeldBoard {
  /** The last good board, and when it arrived (the client's clock). */
  good: PredictionBoard | null;
  goodAt: number;
  /** What the last failed read answered: an empty board saying what failed,
   *  a board the server was still reading, or nothing. */
  answered: PredictionBoard | null;
  state: BoardState;
}

/** The poll's own memory between answers. */
export interface BoardLoop {
  good: PredictionBoard | null;
  goodAt: number;
  /** Failed reads in a row. */
  fails: number;
  /** "Still being read" answers since the last good board. */
  pendings: number;
  /** A failure has been reported since the last good board: a later
   *  "still being read" never turns it back into "loading". */
  reported: boolean;
}

export const NEW_BOARD_LOOP: BoardLoop = { good: null, goodAt: 0, fails: 0, pendings: 0, reported: false };

/** One answer of the poll: a board (good, failed or still being read), or
 *  nothing usable (no reply, a timeout, a wrong shape). */
export type BoardAnswer = { kind: "board"; board: PredictionBoard } | { kind: "failed" };

/** The poll's next state after one answer, what to hold (null: keep what is
 *  held), and how long until the next ask. */
export function boardStep(loop: BoardLoop, answer: BoardAnswer, now: number): { loop: BoardLoop; held: HeldBoard | null; nextMs: number } {
  const b = answer.kind === "board" ? answer.board : null;
  if (b?.pending && loop.pendings < BOARD_PENDING_TRIES) {
    // Still being read on the server: what is shown stays. Only with nothing
    // shown yet and no failure reported is it (still) "loading".
    return {
      loop: { ...loop, pendings: loop.pendings + 1 },
      held: !loop.good && !loop.reported ? { good: null, goodAt: 0, answered: null, state: "loading" } : null,
      nextMs: BOARD_PENDING_RETRY_MS,
    };
  }
  if (b && !b.pending && !isFailedRead(b)) {
    const firstClose = b.markets.reduce((t, m) => (m.closesAt > now && m.closesAt < t ? m.closesAt : t), Infinity);
    return {
      loop: { good: b, goodAt: now, fails: 0, pendings: 0, reported: false },
      held: { good: b, goodAt: now, answered: null, state: "ready" },
      nextMs: Math.max(1_000, Math.min(BOARD_POLL_MS, firstClose - now + BOARD_AFTER_CLOSE_MS)),
    };
  }
  // A failed read: nothing usable, a failed board, or still being read after
  // the tries (its words then say so: "still being read").
  return {
    loop: { ...loop, fails: loop.fails + 1, reported: true },
    held: { good: loop.good, goodAt: loop.goodAt, answered: b, state: "error" },
    nextMs: loop.fails < BOARD_RETRY_MS.length ? BOARD_RETRY_MS[loop.fails] : BOARD_POLL_MS,
  };
}

const emptied = (b: PredictionBoard): PredictionBoard => ({ ...b, markets: [], strength: null });

/** What the strip shows and what the score reads at `now`. */
export function boardView(h: HeldBoard, now: number): { board: PredictionBoard | null; scoreBoard: PredictionBoard | null } {
  if (h.state === "loading") return { board: null, scoreBoard: null };
  const open = h.good ? openPart(h.good, now) : null;
  if (h.state === "ready") {
    // Every market closed since: nothing open now (the next ask is due).
    const view = open ?? (h.good ? emptied(h.good) : null);
    return { board: view, scoreBoard: view };
  }
  const age = now - h.goodAt;
  const kept = open && age <= BOARD_KEEP_MS ? { ...open, stale: true } : null;
  const keptScore = open && !h.good?.stale && age <= BOARD_SCORE_KEEP_MS ? { ...open, stale: true } : null;
  return { board: kept ?? h.answered, scoreBoard: keptScore ?? h.answered };
}

/** The next moment boardView's answer changes by itself (a market closing,
 *  a keep running out), or null. */
export function nextBoardChange(h: HeldBoard, now: number): number | null {
  let next = Infinity;
  for (const m of h.good?.markets ?? []) if (m.closesAt > now && m.closesAt < next) next = m.closesAt;
  if (h.state === "error" && h.good) {
    for (const t of [h.goodAt + BOARD_SCORE_KEEP_MS, h.goodAt + BOARD_KEEP_MS]) if (t > now && t < next) next = t;
  }
  return Number.isFinite(next) ? next : null;
}
