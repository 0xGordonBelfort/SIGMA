// The Chainlink round in effect at an instant — the STOCK leg's search. Pure:
// the caller supplies the round reads (./sources reads them over eth_call).
//
// A Chainlink proxy round id is (phaseId << 64) | aggregatorRound. Inside one
// phase the aggregator rounds count up from 1 and their updatedAt only grows,
// so the round in effect at T is the LAST round with updatedAt <= T, found by
// binary search in O(log n) reads. A reading from that round is EXACT: it is
// what the feed said at T.
//
// Equity feeds write only while US markets trade (24/5; 1-day heartbeat, 0.5%
// deviation), so a weekend deadline settles on the Friday print. That is still
// the feed's own answer for T. A feed silent for longer than ROUND_STALE_S at
// T was not answering, and the search refuses.

export interface FeedRound {
  roundId: bigint;
  /** Signed, in the feed's integer units. */
  answer: bigint;
  /** Seconds. */
  updatedAt: number;
}

export type ReadRound = (roundId: bigint) => Promise<FeedRound | null>;

const PHASE_SHIFT = BigInt(64);
const AGG_MASK = (BigInt(1) << PHASE_SHIFT) - BigInt(1);

/** Mirrors the macro reader's STALE_S (src/features/max-ai/macro/chainlink.ts). */
export const ROUND_STALE_S = 4 * 24 * 3600;
/** One search's read budget: log2 of any real aggregator's round count, with room. */
export const MAX_ROUND_READS = 72;

export type RoundAt =
  | { ok: true; round: FeedRound; reads: number }
  | { ok: false; code: string; detail: string };

export async function roundInEffectAt(args: {
  latest: FeedRound;
  atS: number;
  readRound: ReadRound;
}): Promise<RoundAt> {
  const { latest, atS, readRound } = args;
  let reads = 0;
  const settle = (r: FeedRound): RoundAt =>
    atS - r.updatedAt > ROUND_STALE_S
      ? {
          ok: false,
          code: "FEED_STALE",
          detail: `The feed's last answer before the deadline is ${Math.round((atS - r.updatedAt) / 3600)}h old.`,
        }
      : { ok: true, round: r, reads };

  // Still the latest answer at T: in effect since its update.
  if (latest.updatedAt <= atS) return settle(latest);

  const phase = latest.roundId >> PHASE_SHIFT;
  const idOf = (agg: bigint) => (phase << PHASE_SHIFT) | agg;

  const first = await readRound(idOf(BigInt(1)));
  reads++;
  if (!first) {
    return { ok: false, code: "ROUND_UNREADABLE", detail: "The first round of the feed's current phase could not be read." };
  }
  if (first.updatedAt > atS) {
    return { ok: false, code: "BEFORE_PHASE", detail: "The deadline is earlier than the feed's current phase." };
  }

  // Invariant: round `lo` has updatedAt <= T; round `hi` has updatedAt > T.
  let lo = BigInt(1);
  let hi = latest.roundId & AGG_MASK;
  let best = first;
  while (hi - lo > BigInt(1)) {
    if (reads >= MAX_ROUND_READS) {
      return { ok: false, code: "SEARCH_BOUND", detail: `No answer within ${MAX_ROUND_READS} round reads.` };
    }
    const mid = lo + (hi - lo) / BigInt(2);
    const r = await readRound(idOf(mid));
    reads++;
    if (!r) return { ok: false, code: "ROUND_UNREADABLE", detail: `Round ${idOf(mid)} could not be read.` };
    if (r.updatedAt <= atS) {
      lo = mid;
      best = r;
    } else {
      hi = mid;
    }
  }
  return settle(best);
}
