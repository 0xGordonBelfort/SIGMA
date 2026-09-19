// marketMode — single source of truth for the paper-vs-on-chain
// distinction across the prediction-market surface.
//
// Two engines coexist:
//   • PAPER (AMM)  — markets WITHOUT an escrowAddress. Bets go to
//     /api/prediction-markets/bet, a DB-ledger stake-ratio AMM.
//     The "USDC" figures are play money: nothing is debited,
//     nothing is paid out. Every surface that renders a $ figure
//     from this ledger must read as paper at a glance.
//   • ON-CHAIN (parimutuel escrow) — markets WITH an escrowAddress
//     (the Solana escrow program's market PDA). Real wallet-signed
//     stakes; these render with the existing real presentation and
//     must NEVER be labeled paper.
//
// Keep every paper/real conditional keyed off isPaperMarket() so
// future escrow-backed rows flip automatically — no hardcoded
// per-surface decisions.

/**
 * True when the market has no on-chain escrow, i.e. it runs on the
 * DB-ledger paper AMM. `escrowAddress` is optional in some client
 * card shapes (older payloads / launch-shaped demo cards); a missing
 * field is treated as paper — the safe direction, since only rows
 * that explicitly carry an escrow PDA move real funds.
 */
export function isPaperMarket(m: {
  escrowAddress?: string | null;
}): boolean {
  return (m.escrowAddress ?? null) === null;
}

/** Chip text — short enough to sit inline next to a $ figure. */
export const PAPER_LABEL = "Paper";

/** One-line explainer, used as the badge tooltip + per-surface note. */
export const PAPER_EXPLAINER =
  "Paper trading — practice market. Balances are play money; no funds move.";

/** Leaderboard variant — the P&L columns come from the paper ledger. */
export const PAPER_PNL_NOTE =
  "Paper P&L — stakes and profits are play money on practice markets; no funds move.";
