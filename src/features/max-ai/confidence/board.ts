// The prediction board on the CLIENT: pure, so the hook
// (perps/usePredictionBoard.ts) only wires a fetch and two timers to it and
// the self-check can run every transition. The board itself is built on the
// server (macro/predictionBoard.ts).
//
// Two parts:
//   • boardStep: one answer of the poll → the loop's next state, what to
//     hold, and when to ask again (failed reads come back sooner; a board the
//     server was still reading is asked for again within seconds and never
//     turns an "error" back into "loading"; a market leaving the board — or
//     one that left while the answer was on its way — brings the next ask
//     forward, once per leaving);
//   • boardView: what the strip shows and what the score reads at a moment.
//     A market is shown and read only while the server would still list it
//     (open, and no nearer than the timeframe's horizon floor), judged on the
//     SERVER's clock (the board says when it was served), so a browser clock
//     set wrong neither hides live markets nor keeps dead ones. Through failed
//     refreshes the last good board is kept, marked stale, for 15 minutes on
//     the strip and 5 minutes for the score.
import { TF_HORIZON } from "./timeframes";
import type { PredictionBoard, Strength } from "./types";

/** A good board is asked for again after this… */
export const BOARD_POLL_MS = 60_000;
/** …a failed read after these, then BOARD_POLL_MS. */
export const BOARD_RETRY_MS = [5_000, 15_000] as const;
/** A board the server was still reading is asked for again this soon, up to
 *  this many times in a row before it counts as a failed read. */
export const BOARD_PENDING_RETRY_MS = 3_000;
export const BOARD_PENDING_TRIES = 3;
/** After a market leaves the board, the next ask comes this soon. */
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

/** When a market leaves the board's horizon (server clock): at its close, or
 *  earlier by the timeframe's floor (a 1H board does not read a window
 *  closing within 15 minutes). */
const leaveAt = (m: PredictionBoard["markets"][number], tf: PredictionBoard["tf"]) => m.closesAt - (TF_HORIZON[tf]?.minMs ?? 0);

/** The board with only the markets the server would still list at
 *  `serverNow`, its strength recomputed over them; null when none is left. */
export function openPart(board: PredictionBoard, serverNow: number): PredictionBoard | null {
  const open = board.markets.filter((m) => m.closesAt > serverNow && leaveAt(m, board.tf) > serverNow);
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
  /** The server's clock minus the client's, from the last served board. */
  skewMs: number;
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
  skewMs: number;
  /** The latest leaving (server clock) the next ask was already brought
   *  forward for: each leaving brings it forward once, however the clocks
   *  stand. */
  reaskedFor: number;
}

export const NEW_BOARD_LOOP: BoardLoop = { good: null, goodAt: 0, fails: 0, pendings: 0, reported: false, skewMs: 0, reaskedFor: -Infinity };

/** One answer of the poll: a board (good, failed or still being read), with
 *  when its request left (the client's clock), or nothing usable (no reply, a
 *  timeout, a wrong shape). */
export type BoardAnswer = { kind: "board"; board: PredictionBoard; sentAt?: number } | { kind: "failed" };

/** A clock this close to the server's is the server's, for this purpose:
 *  markets close on whole minutes. */
export const SKEW_TOLERANCE_MS = 1_000;

/** The server's clock minus the client's, from one answer: the board was
 *  stamped somewhere between the request leaving (`sentAt`) and the answer
 *  arriving (`arrivedAt`), so the best estimate is the midpoint, and any
 *  reading inside half the round trip (plus SKEW_TOLERANCE_MS) is no
 *  evidence of a wrong clock at all: 0. Downlink, a stalled body or a busy
 *  page then never pass for the server's clock running behind. */
export function estimateSkew(servedAt: number, sentAt: number, arrivedAt: number): number {
  const rtt = Math.max(0, arrivedAt - sentAt);
  const offset = servedAt - (sentAt + arrivedAt) / 2;
  return Math.abs(offset) <= rtt / 2 + SKEW_TOLERANCE_MS ? 0 : offset;
}

/** The poll's next state after one answer, what to hold (null: keep what is
 *  held), and how long until the next ask. `now` is the client's clock. */
export function boardStep(loop: BoardLoop, answer: BoardAnswer, now: number): { loop: BoardLoop; held: HeldBoard | null; nextMs: number } {
  const b = answer.kind === "board" ? answer.board : null;
  const sentAt = answer.kind === "board" && Number.isFinite(answer.sentAt) ? (answer.sentAt as number) : now;
  const skewMs = b && Number.isFinite(b.servedAt) ? estimateSkew(b.servedAt as number, sentAt, now) : loop.skewMs;
  if (b?.pending && loop.pendings < BOARD_PENDING_TRIES) {
    // Still being read on the server: what is shown stays. Only with nothing
    // shown yet and no failure reported is it (still) "loading".
    return {
      loop: { ...loop, pendings: loop.pendings + 1, skewMs },
      held: !loop.good && !loop.reported ? { good: null, goodAt: 0, answered: null, state: "loading", skewMs } : null,
      nextMs: BOARD_PENDING_RETRY_MS,
    };
  }
  if (b && !b.pending && !isFailedRead(b)) {
    const serverNow = now + skewMs;
    // The next leaving still to come, and the latest one that happened while
    // the answer was on its way (the server listed the market; it is gone on
    // arrival): that one brings the next ask forward, once.
    let nextLeave = Infinity;
    let leftInFlight = -Infinity;
    for (const m of b.markets) {
      const t = leaveAt(m, b.tf);
      if (t > serverNow) nextLeave = Math.min(nextLeave, t);
      else leftInFlight = Math.max(leftInFlight, t);
    }
    const reask = leftInFlight > loop.reaskedFor;
    return {
      loop: { good: b, goodAt: now, fails: 0, pendings: 0, reported: false, skewMs, reaskedFor: Math.max(loop.reaskedFor, leftInFlight) },
      held: { good: b, goodAt: now, answered: null, state: "ready", skewMs },
      nextMs: reask
        ? BOARD_AFTER_CLOSE_MS
        : Math.max(1_000, Math.min(BOARD_POLL_MS, nextLeave - serverNow + BOARD_AFTER_CLOSE_MS)),
    };
  }
  // A failed read: nothing usable, a failed board, or still being read after
  // the tries (its words then say so: "still being read").
  return {
    loop: { ...loop, fails: loop.fails + 1, reported: true, skewMs },
    held: { good: loop.good, goodAt: loop.goodAt, answered: b, state: "error", skewMs },
    nextMs: loop.fails < BOARD_RETRY_MS.length ? BOARD_RETRY_MS[loop.fails] : BOARD_POLL_MS,
  };
}

/** What the strip shows, what the score reads, and the state to report, at
 *  `now` (the client's clock). */
export function boardView(h: HeldBoard, now: number): { board: PredictionBoard | null; scoreBoard: PredictionBoard | null; state: BoardState } {
  if (h.state === "loading") return { board: null, scoreBoard: null, state: "loading" };
  const serverNow = now + h.skewMs;
  const open = h.good ? openPart(h.good, serverNow) : null;
  if (h.state === "ready") {
    // A board with no market at all is an empty horizon, as served.
    if (h.good && h.good.markets.length === 0) return { board: h.good, scoreBoard: h.good, state: "ready" };
    // Every market has left since: the next ask is due within seconds, so
    // this is a re-read, never "no market resolves".
    if (!open) return { board: null, scoreBoard: null, state: "loading" };
    return { board: open, scoreBoard: open, state: "ready" };
  }
  const age = now - h.goodAt;
  const kept = open && age < BOARD_KEEP_MS ? { ...open, stale: true } : null;
  const keptScore = open && !h.good?.stale && age < BOARD_SCORE_KEEP_MS ? { ...open, stale: true } : null;
  return { board: kept ?? h.answered, scoreBoard: keptScore ?? h.answered, state: "error" };
}

/** The next moment (the client's clock) boardView's answer changes by
 *  itself — a market leaving, a keep running out — or null. */
export function nextBoardChange(h: HeldBoard, now: number): number | null {
  let next = Infinity;
  if (h.good) {
    for (const m of h.good.markets) {
      const t = Math.min(m.closesAt, leaveAt(m, h.good.tf)) - h.skewMs;
      if (t > now && t < next) next = t;
    }
  }
  if (h.state === "error" && h.good) {
    for (const t of [h.goodAt + BOARD_SCORE_KEEP_MS, h.goodAt + BOARD_KEEP_MS]) if (t > now && t < next) next = t;
  }
  return Number.isFinite(next) ? next : null;
}
