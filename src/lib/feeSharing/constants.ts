// sigma-fee-sharing — the figures and the program-id read every surface shares
// (programs/sigma-fee-sharing/src/constants.rs; the build spec is
// FEE_SHARING_SPEC.md §C).
//
// DEPENDENCY-FREE on purpose, exactly as src/lib/zerocap/constants.ts is: the
// composer, the dashboard readers and the API routes need "is this market
// handed over?" and "is the program here?" without importing web3.js. pda.ts
// parses the id into a PublicKey for the builders.
//
// WHAT THE FEATURE IS, in one paragraph: a launch's creator may hand the
// market's WHOLE creator leg to a sharing config — an account of the fee
// program, one per mint — and then write its share list exactly once. That
// write is the lock: no setter, no reset key, no second write. Until a config
// exists the market trades exactly as before.

import { pickProgramId } from "@/lib/solana/programIds";

/** A share list divides this many parts between its shareholders, exactly
 *  (constants.rs `BPS`). Named so no surface types the figure. */
export const SHARE_BPS_TOTAL = 10_000;

/** The most shareholders one config holds ON CHAIN (constants.rs
 *  `MAX_SHAREHOLDERS`). The decoder and the wire builders use this: a config
 *  written by any other client may hold up to ten, and it must still read
 *  back and distribute here. It is NOT what Sigma's screen lets a creator
 *  write — that is MAX_CONFIGURABLE_SHAREHOLDERS below. */
export const MAX_SHAREHOLDERS = 10;

/** The most wallets a share list may hold when it is written THROUGH SIGMA —
 *  the share screen's row cap and `validateShareList`'s (founder, 2026-11-15:
 *  seven wallets max, in ONE transaction; a list of eight to ten is simply
 *  not configurable here). The program itself accepts ten
 *  (MAX_SHAREHOLDERS); seven is what fits the create and the lock in a single
 *  1,232-byte transaction in every case the app can produce — measured
 *  2026-11-15 with seven distinct wallets, none of them the creator, the
 *  compute-unit limit and price, and no tip: 1,184 bytes (the table is
 *  beside useSigma's `shareListExecutionPlan`, which is also why this
 *  transaction is sent without a builder tip). One figure, imported
 *  everywhere; no surface types it. */
export const MAX_CONFIGURABLE_SHAREHOLDERS = 7;

/** The config account's allocation, in bytes (constants.rs `CONFIG_SPACE`).
 *  Its rent-exempt minimum is the floor a distribution never dips below. */
export const SHARING_CONFIG_SPACE = 1024;

/** `BigRedState.buyback_bps` on a handed-over market (the launchpad's
 *  `BIG_RED_HANDED_OVER_SENTINEL`, u16::MAX). `configure_big_red` can never
 *  store a value above the full scale, so this one is unrepresentable as a
 *  real buyback share: it is the flag every trade reads to know the leg goes
 *  to the sharing config, and it is NEVER a percentage. */
export const BIG_RED_HANDED_OVER_SENTINEL = 65_535;

/** True when a stored `buyback_bps` is the handed-over flag rather than a
 *  share. Every reader of that field asks this BEFORE formatting it: a
 *  handed-over market has no Big Red, and its split figure does not exist. */
export function isCreatorFeesHandedOver(buybackBps: number | null | undefined): boolean {
  return buybackBps === BIG_RED_HANDED_OVER_SENTINEL;
}

/** A stored `buyback_bps` as something a surface may render: the share when
 *  it is one, null on a handed-over market (and on an absent value). */
export function displayableBuybackBps(buybackBps: number | null | undefined): number | null {
  if (buybackBps == null || isCreatorFeesHandedOver(buybackBps)) return null;
  return buybackBps;
}

/** The one sentence a Big Red surface shows in place of its controls on a
 *  handed-over market. */
export const FEE_SHARING_BIG_RED_UNAVAILABLE_COPY =
  "This launch's creator fees are shared through a fee sharing config, so Big Red is unavailable on it.";

/* ── Compute budgets ─────────────────────────────────────────────────────
 * MEASURED on a local validator, tests/fee-sharing.ts §7, three consecutive
 * runs on 2026-11-15 (compute units consumed; the highest run is the basis —
 * a figure moves by up to ~25,000 between runs because every run mints fresh
 * addresses and the PDA bump searches differ):
 *   • create_fee_sharing_config, Active market:        85,331 · 77,831 · 82,331
 *   • create_fee_sharing_config, migrated market
 *     (the nested DEX set_pool_creator CPI):           95,406 · 93,906 · 119,406
 *   • update_fee_shares_v2, 10 shareholders:           31,639 · 27,139 · 27,139
 *   • distribute_creator_fees_v2, 10 recipients:       33,290 · 28,790 · 28,790
 *   • … 10 recipients, 2 of them deferred:             33,587 · 29,087 · 29,087
 *   • … 1 recipient, BOTH venues' vaults swept:        38,100 · 26,100 · 29,100
 *     (against 22,985 · 18,485 · 18,485 with only the curve's vault holding
 *     fees: a second non-empty vault costs up to ~15,000 more)
 *
 * THE SOL LOCK CAME AFTER THOSE RUNS. The handover now also leaves a
 * NativeQuoteLock at the launchpad's ["quote_vault", mint] (one more
 * seeds-bound account in each program — two more bump searches — and a
 * create_account CPI). One run with it, same day: Active 77,276 · the lock
 * address pre-funded by a stranger (top up + allocate + assign) 83,498 ·
 * Graduated 92,277 · migrated 123,352. A single run sits inside the spread
 * above, so the lock's cost is taken as the migrated figure's rise over the
 * old worst case's neighbourhood and budgeted generously: +15,000.
 *
 * Each limit is the worst measured case × ~1.3, rounded up:
 *   • create: (119,406 + 15,000) × 1.3 = 174,728 → 180,000 (the one run
 *     measured with the lock, 123,352, × 1.3 = 160,358, is inside it).
 *   • the lock and a distribution: the 10-shareholder figures above were
 *     taken on an UNMIGRATED market, where only the curve's vault held fees.
 *     The worst case the suite did not measure directly is ten shareholders
 *     AND both vaults non-empty, so the ~15,000 a second sweep costs is added
 *     before the headroom: (31,639 + 15,115) × 1.3 = 60,780 → 65,000 and
 *     (33,587 + 15,115) × 1.3 = 63,313 → 65,000. On the measured figures
 *     alone × 1.3 they would be 45,000 each. */
export const FEE_SHARING_CREATE_COMPUTE_UNITS = 180_000;
export const FEE_SHARING_LOCK_COMPUTE_UNITS = 65_000;
export const FEE_SHARING_DISTRIBUTE_COMPUTE_UNITS = 65_000;

/* ── The program id ────────────────────────────────────────────────────── */

/** The raw program id for THIS cluster, or null when unset — the same "unset
 *  means the feature is unavailable" rule every other program id follows
 *  (src/lib/solana/programIds.ts: no devnet→mainnet fallback). Next.js inlines
 *  NEXT_PUBLIC_* only for static member expressions, hence the two literal
 *  reads. */
export function feeSharingProgramIdRaw(): string | null {
  return pickProgramId(
    "NEXT_PUBLIC_SIGMA_FEE_SHARING_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_FEE_SHARING_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_FEE_SHARING_PROGRAM_ID_MAINNET
  );
}

/** True when a fee sharing program id is configured for this cluster. The
 *  share screen hides its actions on false; the hook refuses with
 *  FEE_SHARING_NOT_CONFIGURED before any prompt. A base58 shape check only —
 *  the PublicKey parse (and its sentinel) is pda.ts's job. */
export function isFeeSharingProgramConfiguredRaw(): boolean {
  const raw = feeSharingProgramIdRaw();
  return raw !== null && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw);
}

/** What a CREATOR is told where the fee program id is unset: nothing about
 *  configuration, which is not theirs to fix. (The dashboard and the create
 *  console do not mount the share screen at all in that state; this is the
 *  line for any path that reaches the refusal anyway.) */
export const FEE_SHARING_UNAVAILABLE_COPY = "Fee sharing is not available yet.";

/** The refusal the hook and the builders share when the program id is unset.
 *  The MESSAGE names the variable and is for a developer (the builders'
 *  thrown error, a script); a screen shows FEE_SHARING_UNAVAILABLE_COPY. */
export const FEE_SHARING_NOT_CONFIGURED_CODE = "FEE_SHARING_NOT_CONFIGURED" as const;
export const FEE_SHARING_NOT_CONFIGURED_MESSAGE =
  "The sigma-fee-sharing program is not deployed on this cluster " +
  "(NEXT_PUBLIC_SIGMA_FEE_SHARING_PROGRAM_ID), so creator fees cannot be shared here.";
