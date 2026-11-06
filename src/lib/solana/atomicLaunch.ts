// The ATOMIC launch's instruction list (t35u), as a pure function.
//
// ISOMORPHIC (`@solana/web3.js` + `@solana/spl-token` only, no React, no RPC).
//
// `useSigma.createSplitLaunch` sends exactly what `buildAtomicLaunchInstructions`
// returns, prefixed by `executionBudgetInstructions` (which `sendInstructions`
// adds to every transaction). Both live here so the byte-budget gate
// (scripts/verify-launch-tx-budget.ts) measures the SAME instructions the app
// signs, not a hand-copied replica that could drift. The create and the
// creator's first buy share one transaction or the launch is refused: there is
// no second transaction for a sniper to beat, so the 1,232-byte packet limit is
// a product guarantee here, not a detail.

import { ComputeBudgetProgram, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, type TransactionInstruction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  buildBuyInstruction,
  buildCreateLaunchSplitV3Instruction,
  deriveLaunchSplit,
  deriveSigmaVaultAuthority,
  type CreateLaunchSplitInstructionArgs,
  type LaunchSplitSnapshot,
} from "./programs";
import { appendGoldHookAccounts } from "@/lib/gold/hookAccounts";

/** Compute units for the create-only hooked launch (and the marketing claim,
 *  which shares the figure). */
export const MARKETING_LAUNCH_COMPUTE_UNITS = 600_000;
/** Compute units for the atomic create + hooked first buy (the buy creates
 *  the creator's ATA by CPI). The priority
 *  fee is charged on this LIMIT (price × limit), not on what is used — the
 *  first-buy modal reserves against it (lib/launchpad/firstBuy.ts).
 *
 *  450_000 since 2026-11-06, down from 900_000. Measured on devnet against the
 *  deployed v3 build (read-only simulateTransaction, shared table): the real
 *  atomic launch used 235_421 CU; the worst simulated shape — team 20 / holders
 *  10, marketing at 20% over 21 days, a Jito tip — 297_371 CU. 450k is ~1.5×
 *  that. Applies to EVERY atomic launch with a first buy, whatever the trade
 *  preset (presets set price and tip, not this). A smaller limit never raises
 *  the cost: exactFee spreads the same SOL over it (a higher price per CU,
 *  which is what leaders rank by), and the tier / maxCap modes charge
 *  price × limit, so they pay half what 900k cost. */
export const ATOMIC_CREATE_BUY_COMPUTE_UNITS = 450_000;

/** The compute-unit limit a launch requests: the atomic figure with a first
 *  buy, the create-only figure without. */
export function atomicLaunchComputeUnits(withFirstBuy: boolean): number {
  return withFirstBuy ? ATOMIC_CREATE_BUY_COMPUTE_UNITS : MARKETING_LAUNCH_COMPUTE_UNITS;
}

/** What `sendInstructions` puts in front of every transaction: the
 *  compute-unit price, then a Jito tip transfer when the plan carries one. */
export function executionBudgetInstructions(
  payer: PublicKey,
  plan: { computeUnitPriceMicroLamports: number; tipLamports: number },
  tipAccount: () => PublicKey
): TransactionInstruction[] {
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: plan.computeUnitPriceMicroLamports }),
  ];
  if (plan.tipLamports > 0) {
    ixs.push(SystemProgram.transfer({ fromPubkey: payer, toPubkey: tipAccount(), lamports: plan.tipLamports }));
  }
  return ixs;
}

/** A HELD launch — option e, a launch whose create is SENT at a later time —
 *  is signed at scheduling and sent hours later, so it cannot use a recent
 *  blockhash (≈150 blocks): it is a durable-nonce transaction. The runtime
 *  requires AdvanceNonceAccount as instruction 0, BEFORE the compute-budget
 *  prefix: `[advance, ...prefix, ...launch]`. Since 2026-11-06 a delayed
 *  launch WITH a creator buy no longer needs this: the program admits the
 *  creator's buy bundled immediately after a delayed create (see
 *  buildAtomicLaunchInstructions), so the market is created now and opens at
 *  the timer. Holding remains for "create nothing until the moment" launches.
 *  Not wired into the app yet; the
 *  byte-budget gate measures this exact shape (§4). Its caller must load the
 *  table with `loadSharedAlt(..., { heldLaunch: true })` so a table missing
 *  the RecentBlockhashes sysvar is refused, not silently accepted. */
export function withDurableNonce(
  instructions: TransactionInstruction[],
  nonce: { account: PublicKey; authority: PublicKey }
): TransactionInstruction[] {
  return [SystemProgram.nonceAdvance({ noncePubkey: nonce.account, authorizedPubkey: nonce.authority }), ...instructions];
}

export interface AtomicLaunchInput {
  /** The v3 create, exactly as `buildCreateLaunchSplitV3Instruction` takes it. */
  create: CreateLaunchSplitInstructionArgs;
  /** Config.platform_treasury, read on chain. */
  treasury: PublicKey;
  /** The creator's opening buy in the SAME transaction, or null for none.
   *  `minTokensOut` must be > 0 (MinTokensOutZero). */
  firstBuy: { lamports: bigint; minTokensOut: bigint } | null;
}

/** ComputeBudget limit · create_launch_split_v3 · [buy]. The buy creates the
 *  creator's ATA itself (idempotent, inside the program), so there is no
 *  separate create-ATA instruction.
 *
 *  DELAYED LAUNCH WITH A FIRST BUY (founder 2026-11-06): allowed. The buy is
 *  the instruction immediately after the create, signed by the creator, and
 *  the program admits exactly that shape before the open
 *  (is_bundled_creator_first_buy). It needs the Instructions sysvar to see the
 *  create, so the sysvar rides as the buy's LAST remaining account — only when
 *  the create carries a delay; every other buy is byte-identical to before.
 *  Nothing may be placed between the create and the buy. */
export function buildAtomicLaunchInstructions(input: AtomicLaunchInput): TransactionInstruction[] {
  const { create, treasury, firstBuy } = input;
  const withBuy = firstBuy !== null && firstBuy.lamports > 0n;
  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: atomicLaunchComputeUnits(withBuy) }),
    buildCreateLaunchSplitV3Instruction(create),
  ];
  if (!withBuy) return instructions;
  const { mint, creator } = create;
  const userToken = getAssociatedTokenAddressSync(mint, creator, false, TOKEN_2022_PROGRAM_ID);
  const split: LaunchSplitSnapshot = {
    mint,
    teamWallet: create.teamWallet ?? PublicKey.default,
    teamBps: create.teamBps,
    devBps: create.devBps,
    holdersBps: create.holdersBps,
    bump: deriveLaunchSplit(mint)[1],
  };
  // No referral and no Big Red vault: neither can be required at the first
  // buy. `buy` reads a referral only on a split-less market (every v3 launch
  // has a split), and every create leaves Big Red disabled. Against the
  // 84-byte worst case the referral pair would fit with 18 bytes left, the
  // Big Red vault with 52, both together not at all (−14)
  // (scripts/verify-launch-tx-budget.ts).
  const buyIx = buildBuyInstruction({
    mint,
    user: creator,
    userToken,
    treasury,
    creator,
    solIn: firstBuy.lamports,
    minTokensOut: firstBuy.minTokensOut,
    proof: [],
    tokenProgram: TOKEN_2022_PROGRAM_ID,
    split,
  });
  // vault_token → the creator's ATA: source owner the vault authority PDA (no
  // paper-hands row, never enrolled), destination the creator.
  appendGoldHookAccounts(buyIx, mint, deriveSigmaVaultAuthority(mint)[0], creator);
  if (create.delaySeconds > 0) {
    buyIx.keys.push({ pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false });
  }
  instructions.push(buyIx);
  return instructions;
}
