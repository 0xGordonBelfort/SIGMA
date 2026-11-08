// Zero Capital — the figures the app states about a Zero Capital launch
// (docs/zero-capital-launch-2026-11-06.md §3, §8 "FINALIZED" and the founder's
// four changes of 2026-11-06; the program's own constants are
// programs/sigma-zerocap/src/constants.rs).
//
// DEPENDENCY-FREE (no web3.js, no React): the create form deliberately never
// imports @solana/web3.js, and the supply line it prints must read the SAME
// numbers the chain mints — so they live here, once, and src/lib/zerocap/pda.ts
// (which does carry web3.js) imports them for the builders.
//
// ── THE MINT MATH, AS BUILT (founder change 3) ──
// The grant is EXACTLY three percent of CURVE + GRANT — of what exists after
// a create with no marketing bucket — not of the curve supply. The launchpad
// hands the program its TOTAL_SUPPLY (1e15 base units, the curve's billion)
// and the program solves g / (t + g) = 3% ⇔ g = t × 300 / 9_700, floored:
// 30_927_835_051_546 base units, 30,927,835.051546 tokens. The division is
// not exact, so the grant is 2.999999999…% of the 1_030_927_835_051_546 final
// supply and the curve's 1e15 is 97.000000000…% of it — "3% of supply" is
// honest to nine decimals, and that is the phrase every surface prints. Never
// "30 million" (the superseded flat figure) and never "2.9%" (its share).
// ONE CONSTANT, as the founder named it ("30,927,835 tokens"): with a
// marketing allocation of m bps the final supply is 1e9 × (1 + m / 10_000)
// tokens plus the grant and the grant does NOT move, so a bucket dilutes the
// curve and the grant alike — at the slider's 2,000-bps end the grant is
// 2.51% of the mint's supply (pinned per slider end by the launchpad's
// `zerocap_grant_share_tests`). "3% of supply" therefore means 3% of curve +
// grant; where a surface can read mint.supply (the dashboard card) it shows
// the real share beside the phrase.
//
// The grant size is a PROGRAM fact, not an argument: nothing here is sent on
// the wire. These constants exist so the UI cannot invent a figure.
//
// ── EVM GENERICITY (founder change 4) ──
// Nothing in the create is Solana-specific beyond where the grant lands. A
// Robinhood / EVM variant would mirror exactly three things: (1) the ELEVEN
// inputs of the split create — mode, whitelist_root, delay_seconds, hour_utc,
// team_wallet, team_bps, dev_bps, holders_bps, marketing_bps,
// marketing_window_seconds, marketing_mode — the same
// `CreateLaunchSplitInstructionArgs` the Solana pipeline validates with
// validateLaunchSplit (free sliders, F1); (2) the grant constant,
// GRANT_BPS of the final supply, derived in the factory, never passed in;
// (3) the lock: a vault contract holding the grant with arm() / challenge() /
// claim() keyed on the curve's FDV against an authority-set unlock, window
// and band. No chain argument, no price argument, no grant argument ride on
// the create builder (src/lib/solana/programs.ts buildCreateLaunchZerocapInstruction
// takes the split create's args and nothing more), so an EVM factory needs a
// new transport, not a new input shape.

import { pickProgramId } from "@/lib/solana/programIds";

/** The grant in bps of the FINAL supply — sigma_zerocap::GRANT_BPS. */
export const GRANT_BPS = 300;
/** The launchpad's curve supply in whole tokens (TOTAL_SUPPLY / 10^6). */
export const CURVE_SUPPLY_TOKENS = 1_000_000_000;
/** The curve supply in base units (6 decimals) — the launchpad's TOTAL_SUPPLY. */
export const CURVE_SUPPLY_BASE_UNITS = 1_000_000_000_000_000n;
/** The grant in base units (6 decimals) — what `record_grant(amount)` is
 *  told and what the launchpad mints into ["zerocap_vault", mint]:
 *  sigma_zerocap::math::grant_amount(1e15) = 1e15 × 300 / 9_700, floored.
 *  BigInt because JSON cannot carry it and Number would only pretend to. */
export const GRANT_BASE_UNITS = 30_927_835_051_546n;
/** The grant as the UI prints it. A string, never a Number: the grant is not
 *  a whole token (30,927,835.051546), and a Number would invite arithmetic
 *  on a figure the chain already fixed. */
export const GRANT_TOKENS_DISPLAY = "30,927,835";
/** The mint's supply after a Zero Capital create with no marketing
 *  allocation: the curve's 1e15 plus the grant. */
export const FINAL_SUPPLY_BASE_UNITS = CURVE_SUPPLY_BASE_UNITS + GRANT_BASE_UNITS;
/** The final supply as the UI prints it, in billions of tokens. */
export const FINAL_SUPPLY_B_DISPLAY = "1.03B";
/** 1e15 / 1_030_927_835_051_546 — what a curve holder owns of the final
 *  supply, in percent: 97.000000000…, printed as 97.0. */
export const CURVE_SHARE_OF_FINAL_PCT = 97.0;
/** The grant as a share of the final supply, in percent: 2.999999999…,
 *  printed as 3.0 (honest to nine decimals). */
export const GRANT_SHARE_OF_FINAL_PCT = 3.0;
/** The one phrase for the grant's share of supply — exactly three percent of
 *  curve + grant (founder change 3); exact of the final supply only with no
 *  marketing bucket, as the module header says. */
export const GRANT_SHARE_COPY = "3% of supply";

/** The market cap at which the grant unlocks, in USD — DISPLAY ONLY. The
 *  chain has no SOL/USD rate; the threshold it enforces is the lamport FDV
 *  stamped into the grant from ZeroCapConfig.unlock_fdv_lamports at create,
 *  which Sigma's authority keeps near this figure as SOL moves (F3). A
 *  launch opens near $3K FDV (28.823704614 SOL for the shipped curve
 *  constants and the 3%-of-final grant), so the grant is frozen first and
 *  unlocks later.
 *
 *  RAISED 2026-11-08 by the founder from 10,000 to 30,000. Changing this
 *  number changes what the surfaces SAY; the threshold the chain ENFORCES
 *  moves only when the authority sends `set_unlock` with the matching
 *  lamport figure on each cluster (devnet today, mainnet at launch). Grants
 *  stamped before a retune keep their stamped unlock. */
export const UNLOCK_MCAP_USD = 30_000;

/** The sustained-FDV rule (founder change 2), in two sentences for the cards:
 *  reaching the unlock is not enough — the level has to be held for the
 *  window stamped on the grant, and a challenge resets the hold. The second
 *  sentence names the actors, because both instructions are permissionless
 *  (a stranger can start the creator's clock; Sigma's crank — or any holder —
 *  resets it on a dip) and a creator who was not told reads either as a bug. */
export const ZEROCAP_HOLD_COPY =
  "After the curve's market cap reaches the unlock, arm the grant and hold the level for the window; a sell below the challenge level resets it. " +
  "Anyone may arm the hold; anyone — Sigma's own crank included — may reset it while the curve is below the challenge level.";

/** The metadata route's field for the grant — base units as a decimal
 *  STRING ("30927835051546"); absent / undefined = not a Zero Capital launch.
 *  Named once here so the pipeline and the record route cannot drift. */
export const ZEROCAP_METADATA_FIELD = "zeroCapGrant" as const;

/** The supply line the composer prints — the truth from the constants above,
 *  never a typed figure. */
export const ZEROCAP_SUPPLY_LINE =
  `${FINAL_SUPPLY_B_DISPLAY} total — ` +
  `${CURVE_SUPPLY_TOKENS / 1e9}B on the curve, ` +
  `${GRANT_TOKENS_DISPLAY} (${GRANT_SHARE_COPY}) minted for you at creation. No SOL needed.`;

/** The composer's card copy (the one sentence the pick shows). "Minted into
 *  a locked vault for you", not "to you": the creator's ATA receives nothing
 *  at create (tests/zerocap.ts asserts 0) — the grant sits in sigma_zerocap's
 *  vault until the claim. And "around … Sigma-tuned", not a flat figure: the
 *  chain enforces a LAMPORT threshold stamped from ZeroCapConfig, which the
 *  authority retunes as SOL moves, so a dollar figure here is the target it
 *  is kept near, never a promise the program made. */
export const ZEROCAP_CARD_LINE =
  `No SOL up front: ${GRANT_TOKENS_DISPLAY} tokens (${GRANT_SHARE_COPY}) are minted into a locked vault for you at launch ` +
  `and unlock once the curve holds around a $${(UNLOCK_MCAP_USD / 1000).toFixed(0)}K market cap (Sigma-tuned). Your fee split is yours to set.`;

/** "No opening buy — the grant is your stake." — shown where the other picks
 *  would show an opening-buy input. */
export const ZEROCAP_NO_OPENING_BUY_COPY = "No opening buy — the grant is your stake.";

/** The raw program id for THIS cluster, or null when unset — the same
 *  "unset means the kind is unavailable" rule every other program id follows
 *  (src/lib/solana/programIds.ts: no devnet→mainnet fallback). Dependency-free
 *  so the composer can grey the card without importing web3.js; pda.ts parses
 *  this into a PublicKey for the builders. Next.js inlines NEXT_PUBLIC_* only
 *  for static member expressions, hence the two literal reads. */
export function zerocapProgramIdRaw(): string | null {
  return pickProgramId(
    "NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID_MAINNET
  );
}

/** True when a Zero Capital program id is configured for this cluster. The
 *  composer greys the card on false; the pipeline and the hook refuse with
 *  ZEROCAP_NOT_CONFIGURED before any prompt. A base58 shape check only — the
 *  PublicKey parse (and its sentinel) is pda.ts's job. */
export function isZerocapProgramConfiguredRaw(): boolean {
  const raw = zerocapProgramIdRaw();
  return raw !== null && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw);
}

/** The refusal code the pipeline, the hook and the builder share when the
 *  program id is unset (mirrors GOLD_NOT_DEPLOYED's role). */
export const ZEROCAP_NOT_CONFIGURED_CODE = "ZEROCAP_NOT_CONFIGURED" as const;
export const ZEROCAP_NOT_CONFIGURED_MESSAGE =
  "The sigma-zerocap program is not deployed on this cluster " +
  "(NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID), so a Zero Capital launch cannot be created here.";
