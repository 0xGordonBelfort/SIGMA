// Dollars turned into the coin a network is paid in, and back: the step before a
// trade that is not settled in dollars, and the step after one.
//
// Founder, 2026-12-29: "All tokens launch will take usd front end value and
// swapped silently in the back end if needed." The balance is in dollars, and a
// coin launched on Sigma is traded against SOL on its own curve and pool, or
// against ETH on Robinhood.
//
// Such a step is an order like any other, priced, tried out, signed, followed and
// booked the same way. Two things are different. Sigma takes nothing for it,
// because its fee is in the trade the step is for. And no list calls it a
// purchase or a sale of its owner's, because they made none.
//
// Pure, and shared by the server and the screens.

import { WSOL_MINT } from "@/lib/execution/solana/venues";
import { isNativeEvmToken, type SigmaChain } from "@/lib/wallets/chains";

/** The coin the network itself is paid in, the only one that is ever converted. */
export const isNativeCoin = (chain: SigmaChain, token: string): boolean =>
  chain === "solana" ? token === WSOL_MINT : isNativeEvmToken(token);

/** What such an order is filed under, instead of the caller's key alone. */
export const conversionKey = (key: string): string => `convert:${key}`;

/**
 * Is this order such a step? It is filed as one and carries no fee. The key is
 * partly the caller's own, the fee is not: nobody can file a purchase as this.
 */
export const isConversion = (o: { idempotencyKey: string; feeMicroUsd: bigint }): boolean =>
  o.feeMicroUsd === 0n && /^[^:]+:(sell:)?convert:/.test(o.idempotencyKey);
