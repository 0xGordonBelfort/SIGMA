// The Chainlink round that settles a stock market — the STOCK leg's search.
// Pure: the caller supplies the round reads (./sources reads them over eth_call).
//
// THE RULE (THESIS-RESOLUTION-SPEC; the EVM stock escrow uses the same one):
// settle on the FIRST round at or after the deadline, however late it is
// delivered, never on one published before it (so never before betting
// closed). Until that round exists the price is not published yet, and the
// resolver moves to its next retry rung rather than refusing the market. The
// Solana side already reads Pyth the same way: the settling print is the first
// update at or after resolves_at, and Hermes answers a timestamp likewise.
//
// A Chainlink proxy round id is (phaseId << 64) | aggregatorRound. Inside one
// phase the aggregator rounds count up from 1 and their updatedAt only grows,
// so the first round with updatedAt >= T is found by binary search in
// O(log n) reads. Equity feeds write only while US markets trade (24/5), so a
// Friday-evening deadline settles on Monday's first round.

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

/** One search's read budget: log2 of any real aggregator's round count, with room. */
export const MAX_ROUND_READS = 72;

export type RoundAt =
  | { ok: true; round: FeedRound; reads: number }
  | { ok: false; code: string; detail: string };

export async function firstRoundAtOrAfter(args: {
  latest: FeedRound;
  atS: number;
  readRound: ReadRound;
}): Promise<RoundAt> {
  const { latest, atS, readRound } = args;
  if (latest.updatedAt < atS) {
    return {
      ok: false,
      code: "NOT_YET_PUBLISHED",
      detail: "The feed has published no round at or after the deadline yet; the next retry reads it again.",
    };
  }

  const phase = latest.roundId >> PHASE_SHIFT;
  const idOf = (agg: bigint) => (phase << PHASE_SHIFT) | agg;
  let reads = 0;

  const first = await readRound(idOf(BigInt(1)));
  reads++;
  if (!first) {
    return { ok: false, code: "ROUND_UNREADABLE", detail: "The first round of the feed's current phase could not be read." };
  }
  if (first.updatedAt >= atS) {
    // The answer may sit in the previous phase; searching across phases is
    // another aggregator's numbering, so refuse rather than guess.
    return { ok: false, code: "BEFORE_PHASE", detail: "The deadline is earlier than the feed's current phase." };
  }

  // Invariant: round `lo` has updatedAt < T; round `hi` has updatedAt >= T.
  let lo = BigInt(1);
  let hi = latest.roundId & AGG_MASK;
  let best = latest;
  while (hi - lo > BigInt(1)) {
    if (reads >= MAX_ROUND_READS) {
      return { ok: false, code: "SEARCH_BOUND", detail: `No answer within ${MAX_ROUND_READS} round reads.` };
    }
    const mid = lo + (hi - lo) / BigInt(2);
    const r = await readRound(idOf(mid));
    reads++;
    if (!r) return { ok: false, code: "ROUND_UNREADABLE", detail: `Round ${idOf(mid)} could not be read.` };
    if (r.updatedAt >= atS) {
      hi = mid;
      best = r;
    } else {
      lo = mid;
    }
  }
  return { ok: true, round: best, reads };
}
