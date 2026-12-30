// The steps around a trade that is settled in its network's own coin, for
// somebody whose money is in dollars.
//
//   before it   what it costs and the wallet does not have is bought with dollars
//   after it    what a sale brought is turned back into dollars
//
// Founder, 2026-12-29: "All tokens launch will take usd front end value and
// swapped silently in the back end if needed."
//
// WHAT IS THERE IS USED FIRST. Dollars make up for what is missing, and only
// where they cover it: nothing is converted for a trade that could not follow.
//
// A LITTLE OF THE COIN STAYS IN THE WALLET for the network's fees, and is made up
// with the next step once it has run low. It is its owner's, and in their total.
//
// It ends in a trade that is made or one that is not. Where it is not, the money
// is still theirs: as dollars, or as the coin, which the next trade uses first.
//
// Pure. Reading the wallet, the two orders and the waiting are handed in
// (solanaSteps.ts), so that every ending of them can be played through.

/** A network's own coin. */
export interface OwnCoin {
  decimals: number;
  /** What of it stays in the wallet. */
  keep: bigint;
  /** Less than this is not worth turning back. */
  leastBack: bigint;
}
export const SOL: OwnCoin = { decimals: 9, keep: 10_000_000n, leastBack: 15_000_000n };

/** What became of one of the two orders. */
export type Step =
  | { ok: true }
  | {
      ok: false;
      /** "closed": it was made, and never signed or sent. "refused": no route, no
       *  price, no answer; nothing was sent. "unknown": sent, and not settled. */
      why: "closed" | "refused" | "unknown";
      /** A sentence for its owner, where it is about their balance or wallet. */
      detail?: string;
    };

export interface Steps {
  /** What the wallet holds of the coin now. Null: nobody could say. */
  holds: () => Promise<bigint | null>;
  /** So many dollars into the coin. */
  into: (usd: number) => Promise<Step>;
  /** So much of the coin into dollars. */
  back: (raw: bigint) => Promise<Step>;
  pause: (ms: number) => Promise<void>;
}

export type NotFunded = {
  ok: false;
  why:
    | "closed"
    | "refused"
    | "unknown"
    /** What there is could not be read. */
    | "unread"
    /** More was asked for than there is. */
    | "short"
    /** Converted, and the wallet does not show it yet. */
    | "late";
  detail?: string;
};
export type Funded =
  | {
      ok: true;
      /** What the trade may take: what it asked for, or a hair less. */
      spend: bigint;
      /** What the wallet holds as the trade begins. */
      holds: bigint;
    }
  | NotFunded;

/** No step is smaller than this, in dollars. */
const LEAST_STEP = 0.5;
/** The price on the screen is up to a minute old, and a conversion may slip. */
const MARGIN = 1.01;
/** So much of what dollars should bring says that they have. */
const ARRIVED = 0.8;
/** How often, and how long apart, the wallet is looked at until it shows a step. */
const EVERY_MS = 700;
const LOOKS_BEFORE = 30;
const LOOKS_AFTER = 9;

const coinsOf = (coin: OwnCoin, raw: bigint): number => Number(raw) / 10 ** coin.decimals;

async function until(by: Steps, there: (raw: bigint) => boolean, looks: number): Promise<bigint | null> {
  for (let look = 0; look < looks; look += 1) {
    if (look > 0) await by.pause(EVERY_MS);
    const raw = await by.holds();
    if (raw !== null && there(raw)) return raw;
  }
  return null;
}

/**
 * Before a trade: the wallet has what it costs, or gets it.
 *
 * `wanted` is the price of a purchase in the coin, 0 for a sale. `needs` is what
 * the network takes beside it, at most. `dollars` is the balance, null while it is
 * not known; `usdEach` the coin's price in dollars.
 */
export async function fundFirst(
  by: Steps,
  coin: OwnCoin,
  { wanted, needs, usdEach, dollars }: { wanted: bigint; needs: bigint; usdEach: number; dollars: number | null }
): Promise<Funded> {
  const had = await by.holds();
  if (had === null) return { ok: false, why: "unread" };
  if (had >= wanted + needs) return { ok: true, spend: wanted, holds: had };
  if (dollars === null || !(usdEach > 0)) return { ok: false, why: "unread" };
  // No dollars to speak of: the coin has to do, and the trade finds out whether it
  // covers the network's part as well.
  if (dollars < LEAST_STEP) return had >= wanted ? { ok: true, spend: wanted, holds: had } : { ok: false, why: "short" };

  const missing = (left: bigint) => coinsOf(coin, wanted + left - had) * usdEach;
  if (missing(needs) > dollars) return { ok: false, why: "short" };
  const stays = needs > coin.keep ? needs : coin.keep;
  const usd = Math.min(dollars, Math.max(LEAST_STEP, Math.ceil(missing(stays) * MARGIN * 100) / 100));
  const step = await by.into(usd);
  if (!step.ok) return step;

  const brings = BigInt(Math.floor((usd / usdEach) * ARRIVED * 10 ** coin.decimals));
  const now = await until(by, (raw) => raw >= had + brings, LOOKS_BEFORE);
  if (now === null) return { ok: false, why: "late" };
  const most = now - needs;
  const spend = wanted < most ? wanted : most;
  return spend * 10n >= wanted * 9n ? { ok: true, spend, holds: now } : { ok: false, why: "short" };
}

/**
 * After a sale: what it brought, and no more than that, becomes dollars. `had` is
 * what the wallet held when the sale was sent. Whatever happens here, the sale is
 * made: what is not turned back stays as it is.
 */
export async function bankAfter(by: Steps, coin: OwnCoin, had: bigint | null): Promise<void> {
  if (had === null) return;
  const now = await until(by, (raw) => raw > had, LOOKS_AFTER);
  if (now === null) return;
  const brought = now - had;
  const free = now - coin.keep;
  const raw = brought < free ? brought : free;
  if (raw < coin.leastBack) return;
  const step = await by.back(raw);
  if (step.ok || step.why !== "refused") return;
  // The server looks for itself, and its node may have been a moment behind.
  await by.pause(EVERY_MS);
  await by.back(raw);
}

/** The most a purchase can be typed at, in whole dollars: all there is, less what
 *  stays for the network. `coins` is what the wallet holds. */
export const mostUsd = (coin: OwnCoin, { coins, usdEach, dollars }: { coins: number; usdEach: number; dollars: number }): number =>
  // A coin short of what stays takes that out of the dollars.
  Math.max(0, Math.floor((coins - coinsOf(coin, coin.keep)) * usdEach + dollars / MARGIN));

/** What is said where a trade was not reached. `not` says which: "WIF wasn't
 *  bought." */
export function whyNotFunded({ why, detail }: NotFunded, not: string): string {
  switch (why) {
    case "unread":
      return "Still loading your balance. Try again in a moment.";
    case "short":
      return `That's more than you have. ${not}`;
    case "closed":
      return `${not} What was held for it is back in your balance within a minute.`;
    case "refused":
      return detail ? `${detail} ${not}` : `${not} Nothing was charged. Try again in a moment.`;
    default:
      return `${not} Your money is still in your balance. Try again in a moment.`;
  }
}
