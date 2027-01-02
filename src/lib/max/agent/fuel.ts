// What a model's wallet pays the network with. Pure.
//
// It is given dollars and nothing else, and a transaction costs a little of the network's
// own coin. Jupiter pays that for a wallet without any, but then nothing can be added to
// the transaction, Sigma's fee least of all. So the first trade is preceded by another
// one, for a little of that coin: about twenty trades' worth. It stays in the wallet and
// in its total. Nobody is asked or told (founder, 2026-12-29: "no one care about the
// conversion that all happens o[n] the back end").

interface Tank {
  /** Less than this is as good as none. */
  low: bigint;
  /** And then it is filled up to here. */
  full: bigint;
}
/** To trade: a coin's own account and the fee are paid from it, every time. */
export const TO_TRADE: Tank = { low: 4_000_000n, full: 20_000_000n };
/** To set an order that waits: up to two accounts are opened for it where its money lies. */
export const TO_SET: Tank = { low: 6_000_000n, full: 20_000_000n };
/** A small order does without, rather than lose a noticeable part of itself to it. */
const MOST_OF_ORDER = 20n;
const CENT = 10_000n;

/** The dollars to turn into it, in millionths; zero where it has enough, or where nobody
 *  knows what it costs. */
export function fuelFor(lamports: bigint, solUsd: number | null, { low, full }: Tank = TO_TRADE): bigint {
  if (lamports >= low || solUsd === null || !(solUsd > 0)) return 0n;
  const usd = (Number(full - lamports) / 1e9) * solUsd;
  return BigInt(Math.max(1, Math.ceil(usd * 100))) * CENT;
}

/** What of `asked` goes into the coin, and what into fuel before it. Out of the rest of
 *  the dollars where there are enough; else out of the order, as long as it is a small
 *  part of it. */
export function withFuel(asked: bigint, cash: bigint, fuel: bigint): { total: bigint; fuel: bigint } {
  if (fuel > 0n && cash >= asked + fuel) return { total: asked, fuel };
  if (fuel > 0n && fuel * MOST_OF_ORDER <= asked) return { total: cash - fuel < asked ? cash - fuel : asked, fuel };
  return { total: asked, fuel: 0n };
}
