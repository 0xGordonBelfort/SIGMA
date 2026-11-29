// The prediction board as the CLIENT may still use it once its next refresh
// has failed: pure, so the hook (perps/usePredictionBoard.ts) and the
// self-check share it. The board itself is built on the server
// (macro/predictionBoard.ts); this only trims what has closed since.
import type { PredictionBoard, Strength } from "./types";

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
