// The amount a person types is what leaves their balance.
//
// A ledger order is priced as the order plus Sigma's fee on top. On a screen
// where one slide buys what was typed, "$25" has to mean $25 altogether, so the
// order is made smaller by its own fee instead of the total larger.

/**
 * The largest order that costs no more than `total` with its own fee on top.
 *
 * `feeOn` may be any schedule in which a larger order never costs less in all:
 * one rate, or the bridge's bands with their flat stretches.
 */
export function orderWithin(total: bigint, feeOn: (order: bigint) => bigint): bigint {
  let most = 0n; // always affordable
  let over = total + 1n; // never is
  while (over - most > 1n) {
    const order = (most + over) / 2n;
    if (order + feeOn(order) <= total) most = order;
    else over = order;
  }
  return most;
}
