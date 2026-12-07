// WHAT SHOWS THAT A PERPS ACCOUNT HAS CHANGED, from the venue's cheapest read
// (the balance and positions, weight 2 where the open orders and the fills
// cost 20 each: hl/readBudget.ts). The tester's reads ask for the orders and
// the fills when this mark moves, instead of every few seconds whether or not
// anything happened.
//
// The mark is the account's cash and its positions' sizes and entry prices.
// Every fill moves it: a fill changes a position's size, and it changes the
// cash by the trade's dollars and its fee even when a position opens and
// closes between two reads. So do a deposit, a withdrawal and the hourly
// funding. The PRICE alone never does: the account's value, its margin and a
// position's profit all follow the price and are left out on purpose (read
// off a live account on 2026-12-07: four reads four seconds apart, the value
// different in each and the cash the same in all).
//
// What it cannot see: an order placed or cancelled with no trade (somewhere
// other than this tab, which restarts its reads when it acts). Those show at
// the orders' own interval.
//
// Pure. accountMark.check.ts runs it.

/** The part of the venue's balance read the mark is made of. */
export interface MarkedState {
  marginSummary: { totalRawUsd: string };
  crossMarginSummary: { totalRawUsd: string };
  assetPositions: readonly { position: { coin: string; szi: string; entryPx?: string | null } }[];
}

export function accountMark(state: MarkedState): string {
  const positions = state.assetPositions
    .map(({ position: p }) => `${p.coin}:${p.szi}:${p.entryPx ?? ""}`)
    // The venue's order of the rows is not part of what the account holds.
    .sort()
    .join(",");
  return `${state.marginSummary.totalRawUsd}|${state.crossMarginSummary.totalRawUsd}|${positions}`;
}
