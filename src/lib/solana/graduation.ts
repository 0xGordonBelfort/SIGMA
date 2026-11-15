// Permissionless graduation — the client side of graduate → init_pool → migrate.
//
// FOUNDER DECISION (2026-11-15): Solana graduation needs no keeper. A curve
// that sells out is locked by the program (buy and sell refuse NotActive)
// until three permissionless instructions have run: the launchpad's
// `graduate`, the DEX's `init_pool`, and the launchpad's `migrate`. Until now
// scripts/graduation-keeper.ts was the only thing that sent them, so a sold-out
// token stayed frozen for as long as nobody ran that script. Now the wallet
// that lands the sell-out buy sends them itself (useSigma.buy's follow-up),
// and any sold-out token page shows a trigger anyone can press
// (SolanaOpenPoolPrompt). The caller pays the pool's rent.
//
// The keeper is the reference for the accounts, the ordering and the safety
// checks, and this module ports them with three deliberate differences that
// are written up where they occur:
//   1. No SOL-threshold pre-filter. The program graduates on sell-out alone.
//   2. Every step still needed rides ONE transaction when it fits, so a
//      failure in `migrate` also undoes `graduate` and a token cannot be left
//      graduated with no pool. It is split only when the size requires it.
//   3. A transfer hook this client cannot serve is refused always, not only
//      when the retired paper-hands program id happens to be configured.
//
// ISOMORPHIC: no React, no window, no wallet. The caller supplies the
// connection, the payer and a `send` that signs, sends and CONFIRMS, so the
// hook (useSigma) and a script can drive the same sequence.

import {
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
  PublicKey,
  type AccountInfo,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import {
  LAUNCH_MODE_PRESALE_FIXED,
  SIGMA_PROGRAM_ID,
  buildGraduateInstruction,
  buildMigrateInstruction,
  decodeQuoteConfigAccount,
  deriveSigmaConfig,
  deriveSigmaMarket,
  deriveSigmaQuoteConfig,
  deriveSigmaVault,
  deriveSigmaVaultAuthority,
  deriveTreasuryQuoteAccount,
  isSigmaConfigured,
  type GraduationQuoteLeg,
} from "./programs";
import {
  DEX_PROGRAM_ID,
  buildInitPoolInstruction,
  deriveDexPool,
  deriveDexPoolVault,
  isDexConfigured,
} from "./dexPrograms";
import { decodeConfigAccount, decodeMarketAccount, type SigmaMarketSnapshot } from "./marketDecode";
import { PACKET_DATA_SIZE_BYTES, wireSize } from "./txSize";
import { appendGoldHookAccounts, isGoldHookProgram } from "@/lib/gold/hookAccounts";
import {
  NotAMintError,
  appendHookAccounts,
  mintTransferInfoFromAccount,
  type MintTransferInfo,
} from "@/lib/marketing/client/hookAccounts";
import { describeTxError, type DescribableTxError } from "./describeTxError";

/* ── Public shapes ───────────────────────────────────────────────────────── */

export type GraduationStep = "graduate" | "init_pool" | "migrate";

/** What the chain says about a market's graduation, at `confirmed`. */
export interface GraduationState {
  mint: string;
  /** False when no Market account exists for this mint (not a Sigma launch,
   *  or its create never landed). Every other flag is then false. */
  marketExists: boolean;
  /** A fixed-raise presale rather than a bonding curve. It "sells out" when
   *  the raise meets its target, and the page words it that way. */
  presaleFixed: boolean;
  /** `graduate`'s own precondition holds (or held): the curve has no tokens
   *  left, or the fixed raise met its target. */
  soldOut: boolean;
  /** `graduate` has run (Market.status == Graduated). */
  graduated: boolean;
  /** `migrate` has run: the pool is seeded and the token trades on the AMM. */
  migrated: boolean;
  /** The DEX pool record exists (it may still be empty before `migrate`). */
  poolExists: boolean;
  /** The market is paired against a token rather than SOL. */
  quoteMarket: boolean;
  /** The steps still to send, in order. Empty when the market is not sold
   *  out yet, already migrated, or absent. */
  stepsNeeded: GraduationStep[];
  /** What the remaining steps cost the caller, in lamports: account rent,
   *  the migration fee on a pair-asset market, and an allowance for network
   *  fees. An estimate (rent is computed from account sizes), 0n when there
   *  is nothing to send. */
  estimatedCostLamports: bigint;
}

export type GraduationRefusalCode =
  | "NOT_CONFIGURED"
  | "MARKET_NOT_FOUND"
  | "MARKET_UNREADABLE"
  | "NOT_SOLD_OUT"
  | "MINT_UNREADABLE"
  | "FOREIGN_TRANSFER_HOOK"
  | "QUOTE_CONFIG_UNREADABLE"
  | "CONFIG_NOT_FOUND"
  | "LIQUIDITY_BELOW_MIGRATION_FEE"
  | "INSUFFICIENT_SOL"
  | "TX_TOO_LARGE"
  | "NOT_SETTLED";

/** A refusal decided HERE, before (or instead of) a transaction. `message` is
 *  already a sentence for the user; nothing was sent unless it says so. */
export class GraduationRefusal extends Error {
  code: GraduationRefusalCode;
  constructor(code: GraduationRefusalCode, message: string) {
    super(message);
    this.name = "GraduationRefusal";
    this.code = code;
  }
}

export interface GraduationProgress {
  /** 1-based index of the transaction being sent in this pass. */
  transaction: number;
  /** How many transactions this pass will send. */
  of: number;
  /** The steps riding that transaction. */
  steps: GraduationStep[];
}

export interface GraduationResult {
  mint: string;
  /** The transactions THIS caller landed, in order. Empty when another caller
   *  finished the sequence first. */
  signatures: string[];
  /** The steps this caller landed. */
  stepsSent: GraduationStep[];
  /** The state read back after the last step; `migrated` is true. */
  state: GraduationState;
}

export interface GraduationDeps {
  connection: Connection;
  /** The wallet that signs and pays rent and fees. */
  payer: PublicKey;
  /** Sign, send and CONFIRM one transaction carrying `instructions`, and
   *  return its signature. Must throw when the transaction does not confirm
   *  or errors on chain — a resolved promise is read as "this landed". */
  send: (instructions: TransactionInstruction[]) => Promise<string>;
  onProgress?: (p: GraduationProgress) => void;
}

/* ── Costs and budgets ───────────────────────────────────────────────────── */

/** MIGRATION_FEE_LAMPORTS (programs/sigma-launchpad/src/constants.rs). On a
 *  SOL market it comes off the curve's SOL; on a pair-asset market the payer
 *  of `migrate` pays it. */
export const MIGRATION_FEE_LAMPORTS = 15_000_001n;

/** Rent-exempt minimum for an account of `dataLen` bytes: the cluster's
 *  3,480 lamports per byte-year over the 128-byte account header plus the
 *  data, times the 2-year exemption threshold. The figure has not changed
 *  since genesis, and it feeds an ESTIMATE shown before the wallet prompt, so
 *  it is computed rather than fetched three times per page view. */
const rentFor = (dataLen: number): bigint => BigInt((128 + dataLen) * 6_960);

/** Account sizes `init_pool` and a pair-asset `migrate` create. */
const POOL_ACCOUNT_BYTES = 8 + 126; // sigma-dex Pool
const POOL_QUOTE_ACCOUNT_BYTES = 8 + 99; // sigma-dex PoolQuote
const MINT_ACCOUNT_BYTES = 82; // the LP mint
const LEGACY_TOKEN_ACCOUNT_BYTES = 165;
/** A Token-2022 token account for a hooked mint carries extensions past the
 *  165-byte base (the account-type byte, ImmutableOwner, TransferHookAccount
 *  and, on a fee-bearing mint, TransferFeeAmount). 190 is a ceiling over
 *  every shape Sigma mints produce, so the estimate never comes up short. */
const TOKEN_2022_TOKEN_ACCOUNT_BYTES_CEILING = 190;

/** Covers the base fee of up to three signatures and the priority fee. The
 *  priority fee follows the user's trade preset, which this module cannot
 *  see, so this is an allowance rather than a quote. It is sized to the
 *  dearest per-unit price a preset charges (1 lamport per unit, the "ultra"
 *  level and the Sniper floor) over the 900,000 units STEP_COMPUTE_UNITS
 *  below can request in total; a Jito tip or a larger exact-fee budget is on
 *  top and is not counted. */
const NETWORK_FEE_ALLOWANCE_LAMPORTS = 1_000_000n;

/** Compute-unit limits per step.
 *
 *  UNMEASURED. These were written without localnet or devnet access and are
 *  ceilings, not readings. BEFORE MAINNET, replace them with `unitsConsumed`
 *  from a devnet `simulateTransaction` of each shape (SOL + Gold hook, and
 *  pair asset + Gold hook, which is the one shape that sends `init_pool` on
 *  its own), plus a margin.
 *
 *  Until then each is set no lower than the only budget the step is known to
 *  pass under, rather than guessed low:
 *   • `graduate` is arithmetic plus at most one token transfer.
 *   • `init_pool` creates three accounts, one through the ATA program. The
 *     test suite and the keeper only ever send it at the 200,000 default, so
 *     that is the least it is proven to fit in.
 *   • `migrate` makes a hooked Token-2022 transfer and CPIs the DEX's
 *     `seed_pool`, plus `init_pool_quote` and a second transfer on a
 *     pair-asset market. It has only ever been run under 800,000 or more and
 *     is past the 200,000 default by the tests' own account; 600,000 is what
 *     this file's other heavy instruction (a hooked launch) asks for.
 *
 *  All three together are 900,000, under the 1,400,000 per-transaction cap.
 *
 *  WHAT A HIGHER LIMIT COSTS. The sender derives the compute-unit price from
 *  the limit requested here (requestedComputeUnitLimit → resolveSniperPlan),
 *  so a fixed SOL budget (the "exact fee" setting, or a per-trade override) is
 *  spread over the limit and the caller pays the same. The DEFAULT setting is
 *  different: "max cap" charges the level's per-unit price until the cap
 *  binds, so the priority fee there is price × limit and does grow with these
 *  numbers (900,000 units is 18,000 lamports at "fast", 900,000 lamports at
 *  "ultra" or on a Sniper preset's floor). That stays inside
 *  NETWORK_FEE_ALLOWANCE_LAMPORTS, which is the reason not to raise these
 *  further without raising that allowance too. */
const STEP_COMPUTE_UNITS: Record<GraduationStep, number> = {
  graduate: 100_000,
  init_pool: 200_000,
  migrate: 600_000,
};

/** Bytes `send` adds in front of what is measured here: the compute-unit
 *  price instruction (the ComputeBudget program key is already counted, it is
 *  the limit instruction's program) and, on a Sniper / MEV preset, a Jito tip
 *  transfer naming one new account. 12 + 50, rounded up. */
const SEND_PREFIX_HEADROOM_BYTES = 64;

/** Format lamports as SOL for a sentence: three decimals, rounded UP so the
 *  page never names less than the wallet needs. */
export function formatGraduationCostSol(lamports: bigint): string {
  const milli = (lamports + 999_999n) / 1_000_000n; // ceil to 0.001 SOL
  return (Number(milli) / 1000).toFixed(3);
}

/* ── Reading the chain ───────────────────────────────────────────────────── */

/** Everything one consistent read returns: the public state plus the raw
 *  material the planner needs, so planning never re-reads what was just read. */
interface GraduationSnapshot {
  state: GraduationState;
  market: SigmaMarketSnapshot | null;
  quote: GraduationQuoteLeg | null;
  mintAccount: AccountInfo<Buffer> | null;
  configAccount: AccountInfo<Buffer> | null;
}

function requireConfigured(): void {
  if (!isSigmaConfigured() || !isDexConfigured()) {
    throw new GraduationRefusal(
      "NOT_CONFIGURED",
      "The launchpad or the DEX program is not configured in this environment, so a pool cannot be opened from here."
    );
  }
}

function tokenAccountRent(mintAccount: AccountInfo<Buffer> | null): bigint {
  const token2022 = !!mintAccount && mintAccount.owner.equals(TOKEN_2022_PROGRAM_ID);
  return rentFor(token2022 ? TOKEN_2022_TOKEN_ACCOUNT_BYTES_CEILING : LEGACY_TOKEN_ACCOUNT_BYTES);
}

function estimateCost(
  steps: GraduationStep[],
  quote: GraduationQuoteLeg | null,
  mintAccount: AccountInfo<Buffer> | null
): bigint {
  if (steps.length === 0) return 0n;
  let cost = NETWORK_FEE_ALLOWANCE_LAMPORTS;
  if (steps.includes("init_pool")) {
    cost += rentFor(POOL_ACCOUNT_BYTES) + rentFor(MINT_ACCOUNT_BYTES) + tokenAccountRent(mintAccount);
  }
  if (quote) {
    if (steps.includes("graduate")) {
      // The treasury's account in the pair asset, created idempotently. It
      // usually exists already; counting it keeps the estimate a ceiling.
      cost += rentFor(TOKEN_2022_TOKEN_ACCOUNT_BYTES_CEILING);
    }
    if (steps.includes("migrate")) {
      cost +=
        MIGRATION_FEE_LAMPORTS +
        rentFor(POOL_QUOTE_ACCOUNT_BYTES) +
        rentFor(TOKEN_2022_TOKEN_ACCOUNT_BYTES_CEILING);
    }
  }
  return cost;
}

async function readSnapshot(connection: Connection, mint: PublicKey): Promise<GraduationSnapshot> {
  requireConfigured();
  const [marketPda] = deriveSigmaMarket(mint);
  const [poolPda] = deriveDexPool(mint);
  const [quoteConfigPda] = deriveSigmaQuoteConfig(mint);
  const [configPda] = deriveSigmaConfig();
  // ONE call, so the five facts describe the same moment. A transport failure
  // rejects and propagates: an unanswered read is never "no market" or "a SOL
  // market" — that substitution is the keeper's oldest bug.
  const [marketAcct, poolAcct, quoteAcct, mintAcct, configAcct] = await connection.getMultipleAccountsInfo(
    [marketPda, poolPda, quoteConfigPda, mint, configPda],
    "confirmed"
  );

  const empty: GraduationState = {
    mint: mint.toBase58(),
    marketExists: false,
    presaleFixed: false,
    soldOut: false,
    graduated: false,
    migrated: false,
    poolExists: false,
    quoteMarket: false,
    stepsNeeded: [],
    estimatedCostLamports: 0n,
  };
  if (!marketAcct) {
    return { state: empty, market: null, quote: null, mintAccount: mintAcct ?? null, configAccount: configAcct ?? null };
  }
  const market = marketAcct.owner.equals(SIGMA_PROGRAM_ID) ? decodeMarketAccount(marketAcct.data) : null;
  if (!market) {
    throw new GraduationRefusal(
      "MARKET_UNREADABLE",
      "This token's market account could not be read by this version of the app, so its pool cannot be opened from here."
    );
  }

  // ── IS THIS A PAIR-ASSET MARKET? The program's own test, not a stricter one.
  // `graduate` and `migrate` ask `quote_config.data_is_empty()`. An address
  // that merely holds lamports (anyone can send some to a PDA) has no data and
  // IS a SOL market to the program, so it is one here. An account WITH data
  // must be the launchpad's and must decode; anything else is unknown, and
  // unknown is refused rather than guessed — nulls on a real quote market
  // revert with QuoteVaultMismatch, and the reverse would name accounts that
  // do not exist.
  let quote: GraduationQuoteLeg | null = null;
  if (quoteAcct && quoteAcct.data.length > 0) {
    const decoded = quoteAcct.owner.equals(SIGMA_PROGRAM_ID) ? decodeQuoteConfigAccount(quoteAcct.data) : null;
    if (!decoded) {
      throw new GraduationRefusal(
        "QUOTE_CONFIG_UNREADABLE",
        "This token's pair-asset record could not be read, so its pool cannot be opened from here."
      );
    }
    quote = {
      quoteMint: new PublicKey(decoded.quoteMint),
      quoteTokenProgram: new PublicKey(decoded.quoteTokenProgram),
    };
  }

  const presaleFixed = market.launchMode === LAUNCH_MODE_PRESALE_FIXED;
  const graduated = market.status === "graduated";
  // `graduate`'s precondition, per mode (lib.rs graduate): a fixed raise needs
  // total_contributed >= fixed_raise_target; a curve needs zero tokens left.
  // The keeper's extra 85-SOL filter is NOT ported — the program stopped
  // reading graduation_sol_threshold when sell-out became the trigger, and a
  // client-side floor would only strand a sold-out pair-asset market whose
  // reserves are counted in another unit.
  const soldOut =
    graduated ||
    (presaleFixed
      ? market.fixedRaiseTarget > 0n && market.totalContributed >= market.fixedRaiseTarget
      : market.realTokenReserves === 0n);
  // The pool EXISTS when the DEX owns the account. A bare lamport balance at
  // the address is not a pool (and does not block `init_pool`: Anchor's init
  // adopts a pre-funded system account), so it must not make this skip the
  // step and send `migrate` into nothing.
  const poolExists = !!poolAcct && poolAcct.owner.equals(DEX_PROGRAM_ID) && poolAcct.data.length > 0;

  const stepsNeeded: GraduationStep[] =
    market.migrated || !soldOut
      ? []
      : [
          ...(graduated ? [] : (["graduate"] as const)),
          ...(poolExists ? [] : (["init_pool"] as const)),
          "migrate",
        ];

  return {
    state: {
      mint: mint.toBase58(),
      marketExists: true,
      presaleFixed,
      soldOut,
      graduated,
      migrated: market.migrated,
      poolExists,
      quoteMarket: quote !== null,
      stepsNeeded,
      estimatedCostLamports: estimateCost(stepsNeeded, quote, mintAcct ?? null),
    },
    market,
    quote,
    mintAccount: mintAcct ?? null,
    configAccount: configAcct ?? null,
  };
}

/** Is this market sold out, graduated, migrated, and does its pool exist?
 *  Read from the chain at `confirmed` in one call. Throws on an RPC failure
 *  and on a market this client cannot decode (GraduationRefusal) — it never
 *  answers "nothing to do" for a market it could not read. */
export async function readGraduationState(connection: Connection, mint: PublicKey): Promise<GraduationState> {
  return (await readSnapshot(connection, mint)).state;
}

/* ── Planning: the keeper's pre-checks, then the instructions ────────────── */

interface PlannedStep {
  step: GraduationStep;
  instructions: TransactionInstruction[];
}

async function planSteps(
  connection: Connection,
  payer: PublicKey,
  mint: PublicKey,
  snap: GraduationSnapshot
): Promise<PlannedStep[]> {
  const market = snap.market!;
  const steps = snap.state.stepsNeeded;

  // ── WHICH TOKEN PROGRAM, AND IS THERE A HOOK? Decided BEFORE anything is
  // sent, the keeper's central safety rule. `graduate` moves no launch tokens
  // and would land on a mint whose `migrate` this client cannot build; a token
  // left graduated with no pool is every holder's balance frozen with no
  // instruction that thaws it. Both facts are immutable on the mint and come
  // from the mint account itself.
  if (!snap.mintAccount) {
    throw new GraduationRefusal("MINT_UNREADABLE", "This token's mint account was not found on chain.");
  }
  let mintInfo: MintTransferInfo;
  try {
    mintInfo = mintTransferInfoFromAccount(mint, snap.mintAccount);
  } catch (e) {
    if (e instanceof NotAMintError) {
      throw new GraduationRefusal("MINT_UNREADABLE", "This address is not a token mint, so it has no pool to open.");
    }
    throw e;
  }
  // The client can build exactly two hooks' accounts: the composite Gold hook
  // (every launch since the fee-split pivot) and the retired paper-hands hook.
  // Anything else — a Bagwork-contract mint, whose `migrate` also needs that
  // program's route accounts, or a hook from outside Sigma that the DEX would
  // refuse inside `seed_pool` — is refused here, unconditionally. The keeper
  // made this refusal only while the paper-hands id was configured; with it
  // unset it sent `graduate` first and found out afterwards.
  if (mintInfo.hookProgram && !mintInfo.hooked && !isGoldHookProgram(mintInfo.hookProgram)) {
    throw new GraduationRefusal(
      "FOREIGN_TRANSFER_HOOK",
      "This token carries a transfer hook this app cannot serve yet, so its pool cannot be opened from here. Nothing was sent."
    );
  }

  const config = snap.configAccount ? decodeConfigAccount(snap.configAccount.data) : null;
  if (!config) {
    throw new GraduationRefusal(
      "CONFIG_NOT_FOUND",
      "The launchpad's config account was not found on this cluster, so a pool cannot be opened from here."
    );
  }
  // Both instructions pin `treasury` to Config.platform_treasury with an
  // address constraint, so it is read from the chain, never from env.
  const treasury = new PublicKey(config.platformTreasury);

  // ── WILL `migrate` HAVE ANYTHING TO SEED? `migrate` refuses a market whose
  // reserved LP leg is zero, and on a SOL market one that cannot cover the
  // migration fee. A curve's sell-out raise is some 85 SOL so this cannot
  // bite there, but a small fixed raise could graduate and then be refused by
  // `migrate` forever. Checked before `graduate` for the same reason as the
  // hook: do not start what cannot be finished. The fee is rounded UP here so
  // the check errs toward refusing.
  const floor = snap.quote ? 0n : MIGRATION_FEE_LAMPORTS;
  let lpLeg: bigint;
  if (snap.state.graduated) {
    lpLeg = market.lpReservedSol;
  } else {
    const raised = snap.state.presaleFixed ? market.totalContributed : market.realSolReserves;
    const gradFee = (raised * BigInt(config.graduationFeeBps) + 9_999n) / 10_000n;
    lpLeg = raised - gradFee + market.lpFeeReserve;
  }
  if (lpLeg <= floor) {
    throw new GraduationRefusal(
      "LIQUIDITY_BELOW_MIGRATION_FEE",
      "This token raised too little to seed a pool after the migration fee, so its pool cannot be opened. Nothing was sent."
    );
  }

  const planned: PlannedStep[] = [];
  for (const step of steps) {
    if (step === "graduate") {
      const ixs: TransactionInstruction[] = [];
      if (snap.quote) {
        // `graduate` pays the treasury leg in the pair asset and does not
        // create the destination. Idempotent, and in the SAME transaction, so
        // there is no window in which the account exists and the graduation
        // does not (the keeper sent it separately, one transaction per pass).
        ixs.push(
          createAssociatedTokenAccountIdempotentInstruction(
            payer,
            deriveTreasuryQuoteAccount(treasury, snap.quote),
            treasury,
            snap.quote.quoteMint,
            snap.quote.quoteTokenProgram
          )
        );
      }
      ixs.push(buildGraduateInstruction({ mint, signer: payer, treasury, quote: snap.quote }));
      planned.push({ step, instructions: ixs });
    } else if (step === "init_pool") {
      planned.push({
        step,
        instructions: [buildInitPoolInstruction({ mint, payer, tokenProgram: mintInfo.tokenProgram })],
      });
    } else {
      const ix = buildMigrateInstruction({
        mint,
        payer,
        treasury,
        tokenProgram: mintInfo.tokenProgram,
        quote: snap.quote,
      });
      // The transfer inside migrate is vault_token → pool_token, authorised by
      // the vault authority PDA; the destination's OWNER is the pool. A legacy
      // or hook-less mint appends nothing.
      const [vaultAuthority] = deriveSigmaVaultAuthority(mint);
      const [poolPda] = deriveDexPool(mint);
      if (isGoldHookProgram(mintInfo.hookProgram)) {
        appendGoldHookAccounts(ix, mint, vaultAuthority, poolPda);
      } else if (mintInfo.hooked) {
        await appendHookAccounts(
          connection,
          ix,
          mint,
          deriveSigmaVault(mint)[0],
          deriveDexPoolVault(mint, poolPda, mintInfo.tokenProgram),
          vaultAuthority
        );
      }
      planned.push({ step, instructions: [ix] });
    }
  }
  return planned;
}

/** The instructions of one transaction: an explicit compute-unit limit sized
 *  to the steps it carries, then the steps. */
function transactionInstructions(group: PlannedStep[]): TransactionInstruction[] {
  const units = group.reduce((sum, s) => sum + STEP_COMPUTE_UNITS[s.step], 0);
  return [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...group.flatMap((s) => s.instructions)];
}

/**
 * Pack the planned steps into transactions the packet limit allows.
 *
 * One transaction is the goal, not a convenience: when graduate, init_pool
 * and migrate land together, a failure in the last undoes the first, and
 * nobody else can interleave. Measured with the repo's own wireSize against
 * the 1,232-byte packet, less the bytes `send` prepends.
 *
 * When they do not all fit (a Gold-hooked pair-asset market is the one shape
 * that does not: 1,222 bytes against the 1,168 available), the split keeps
 * `graduate` and `migrate` TOGETHER and sends `init_pool` first on its own.
 * `init_pool` is the harmless step — an empty pool nothing can trade against
 * — while `graduate` is the one that closes the curve for good, so it must
 * not land without the `migrate` that reopens trading. Only if that pair is
 * itself too large does each step go alone, `graduate` as late as possible.
 * The program orders nothing between graduate and init_pool; it only needs
 * both before migrate. `singly` forces the last layout (see the retry in
 * graduateAndMigrate).
 */
function packSteps(payer: PublicKey, planned: PlannedStep[], singly: boolean): PlannedStep[][] {
  const limit = PACKET_DATA_SIZE_BYTES - SEND_PREFIX_HEADROOM_BYTES;
  const fits = (group: PlannedStep[]) => wireSize(payer, transactionInstructions(group), null) <= limit;
  const initPool = planned.filter((s) => s.step === "init_pool");
  const rest = planned.filter((s) => s.step !== "init_pool");
  const layouts: PlannedStep[][][] = singly
    ? []
    : [[planned], ...(initPool.length > 0 && rest.length > 0 ? [[initPool, rest]] : [])];
  layouts.push([...initPool, ...rest].map((s) => [s]));
  for (const layout of layouts) {
    if (layout.every(fits)) return layout;
  }
  throw new GraduationRefusal(
    "TX_TOO_LARGE",
    "Opening this pool needs a transaction larger than the network allows from this app. Nothing was sent."
  );
}

/** How many transactions the remaining steps of `mint` would take right now,
 *  and which steps ride each — the packer's answer without sending anything.
 *  For gates and scripts; the page does not need it. */
export async function planGraduationTransactions(
  connection: Connection,
  payer: PublicKey,
  mint: PublicKey
): Promise<{ steps: GraduationStep[]; instructions: TransactionInstruction[]; bytes: number }[]> {
  const snap = await readSnapshot(connection, mint);
  if (snap.state.stepsNeeded.length === 0) return [];
  const planned = await planSteps(connection, payer, mint, snap);
  return packSteps(payer, planned, false).map((group) => {
    const instructions = transactionInstructions(group);
    return { steps: group.map((s) => s.step), instructions, bytes: wireSize(payer, instructions, null) };
  });
}

/* ── Sending ─────────────────────────────────────────────────────────────── */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const sameSteps = (a: GraduationStep[], b: GraduationStep[]) => a.length === b.length && a.every((s, i) => s === b[i]);

/** Re-read until the remaining steps differ from `before`, a few times. Used
 *  after a failed send (did someone else land the step?) and after a
 *  successful one (has this node seen it yet?). Returns the last read either
 *  way; a failed re-read returns null and the caller keeps its own verdict. */
async function rereadUntilChanged(
  connection: Connection,
  mint: PublicKey,
  before: GraduationStep[]
): Promise<GraduationSnapshot | null> {
  let last: GraduationSnapshot | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(700);
    try {
      last = await readSnapshot(connection, mint);
    } catch {
      continue;
    }
    if (!sameSteps(last.state.stepsNeeded, before)) return last;
  }
  return last;
}

/**
 * Send whatever `mint` still needs to reach its pool — `graduate`, the DEX's
 * `init_pool`, `migrate` — and resolve once the chain says it is migrated.
 *
 * IDEMPOTENT AND RACE-SAFE. The steps are decided from the chain on every
 * pass, so a market another caller already graduated gets only what is left,
 * and one already migrated resolves at once with no transaction. Anyone may
 * be sending the same steps at the same moment (that is the design): when a
 * transaction fails, the state is read again, and if it moved the failure is
 * treated as "someone else landed it" and the pass restarts from the new
 * state. Only a failure that left the state where it was is thrown.
 *
 * Refuses, with a GraduationRefusal whose message is a sentence, BEFORE the
 * wallet prompt when: the market is not sold out; the mint carries a hook this
 * client cannot serve; the pair-asset record is unreadable; the liquidity
 * could not cover the migration fee; or the payer's SOL does not cover the
 * rent and fees (the sentence states the approximate cost).
 */
export async function graduateAndMigrate(deps: GraduationDeps, mint: PublicKey): Promise<GraduationResult> {
  const { connection, payer, send, onProgress } = deps;
  const signatures: string[] = [];
  const stepsSent: GraduationStep[] = [];
  let balanceChecked = false;
  // Start by packing as tightly as the packet allows. If the sender still
  // finds a transaction too large (its prefix grew past the headroom), fall
  // back to one step per transaction rather than fail.
  let singly = false;

  // Each pass sends at most three steps and every restart is caused by the
  // state having ADVANCED, so the loop is bounded by the three steps
  // themselves; the cap only guards against a node that keeps answering stale.
  for (let pass = 0; pass < 6; pass++) {
    let snap = await readSnapshot(connection, mint);
    if (!snap.state.marketExists) {
      throw new GraduationRefusal("MARKET_NOT_FOUND", "No Sigma market exists on chain for this token.");
    }
    if (snap.state.migrated) {
      return { mint: mint.toBase58(), signatures, stepsSent, state: snap.state };
    }
    if (snap.state.stepsNeeded.length === 0) {
      throw new GraduationRefusal(
        "NOT_SOLD_OUT",
        snap.state.presaleFixed
          ? "This raise has not reached its target yet, so there is no pool to open."
          : "This token's curve has not sold out yet, so there is no pool to open."
      );
    }

    const planned = await planSteps(connection, payer, mint, snap);

    if (!balanceChecked) {
      // The caller pays the rent. Checked once, up front, so the wallet is
      // never asked to sign a transaction that fails for want of lamports —
      // and never asked to sign `graduate` when it cannot afford the rest.
      const balance = BigInt(await connection.getBalance(payer, "confirmed"));
      const cost = snap.state.estimatedCostLamports;
      if (balance < cost) {
        throw new GraduationRefusal(
          "INSUFFICIENT_SOL",
          `Opening this pool costs about ${formatGraduationCostSol(cost)} SOL in rent and network fees, ` +
            `and this wallet holds ${(Number(balance) / LAMPORTS_PER_SOL).toFixed(4)} SOL. Add SOL and try again; nothing was sent.`
        );
      }
      balanceChecked = true;
    }

    const groups = packSteps(payer, planned, singly);
    let restart = false;
    for (let i = 0; i < groups.length && !restart; i++) {
      const group = groups[i]!;
      const groupSteps = group.map((s) => s.step);
      onProgress?.({ transaction: i + 1, of: groups.length, steps: groupSteps });
      const before = snap.state.stepsNeeded;
      try {
        signatures.push(await send(transactionInstructions(group)));
        stepsSent.push(...groupSteps);
      } catch (e) {
        const code = (e as { code?: string } | null)?.code;
        if (code === "TX_TOO_LARGE" && !singly) {
          // Nothing was signed (the sender measures before the prompt).
          singly = true;
          restart = true;
          continue;
        }
        // These prove nothing of ours reached the network: the wallet did not
        // sign, there is no wallet, the transaction was refused for its size
        // before the prompt, or the blockhash could not even be fetched. They
        // are the caller's own answer, so they are thrown at once. Going on to
        // the re-read would hold the rejection back for seconds and, if the
        // state happened to move meanwhile, restart the pass and prompt the
        // wallet again right after the user declined.
        if (
          code === "SIGN_REJECTED" ||
          code === "TX_TOO_LARGE" ||
          code === "RPC_FAILED" ||
          code === "V0_UNSUPPORTED_WALLET" ||
          (e as { name?: string } | null)?.name === "NoWalletError"
        ) {
          throw e;
        }
        // Someone else may have landed this step between our read and our
        // send — the expected race, and a success from the token's point of
        // view. If the remaining steps changed, start over from the new
        // state; if they did not, this failure is ours to report.
        const after = await rereadUntilChanged(connection, mint, before);
        if (after && !sameSteps(after.state.stepsNeeded, before)) {
          restart = true;
          continue;
        }
        throw e;
      }
      // Confirmed. Wait for a read that shows it before going on: the node
      // answering reads can trail the one that confirmed, and planning the
      // next transaction from a stale read would send a step that has already
      // landed (a second wallet prompt for a transaction that must fail).
      const after = await rereadUntilChanged(connection, mint, before);
      if (!after || sameSteps(after.state.stepsNeeded, before)) {
        throw new GraduationRefusal(
          "NOT_SETTLED",
          "The transaction was confirmed but the pool does not read as open yet. Refresh in a moment; pressing again is safe."
        );
      }
      snap = after;
      // What is left to send was planned from the read BEFORE this group. If
      // another caller landed one of those steps in the meantime (the keeper
      // or another visitor sending `graduate` while our `init_pool` was
      // confirming), the stale group would be signed and then fail on a step
      // that is already done. Plan again from the fresh state instead; the
      // next pass returns at once if the market is already migrated.
      const remaining = groups.slice(i + 1).flatMap((g) => g.map((s) => s.step));
      if (!sameSteps(after.state.stepsNeeded, remaining)) restart = true;
    }
  }

  // Every step was sent and confirmed, or the state kept moving, yet no read
  // has shown `migrated`. Report it as unsettled rather than as success: the
  // caller may retry, and a retry is a no-op once the chain catches up.
  throw new GraduationRefusal(
    "NOT_SETTLED",
    signatures.length > 0
      ? "The transactions were confirmed but the pool does not read as open yet. Refresh in a moment; pressing again is safe."
      : "The pool's state kept changing while it was being opened. Refresh in a moment; pressing again is safe."
  );
}

/* ── Errors as sentences ─────────────────────────────────────────────────── */

/** One sentence for anything graduateAndMigrate can throw: a refusal's own
 *  message, the shared table's sentence for a transaction error (which names
 *  the program's own refusal when the logs carried one), or a plain line. */
export function describeGraduationError(e: unknown): string {
  if (e instanceof GraduationRefusal) return e.message;
  const err = e as Partial<DescribableTxError> & { name?: string } | null;
  if (err && typeof err.code === "string") {
    if (err.code === "SIGN_REJECTED") return "The wallet did not sign, so nothing was sent.";
    return describeTxError({ code: err.code, message: err.message ?? "", programError: err.programError });
  }
  if (err?.name === "NoWalletError") return "Connect a wallet to open this pool.";
  if (err?.name === "NotConfiguredError") {
    return "The launchpad is not configured in this environment, so a pool cannot be opened from here.";
  }
  return "The pool could not be opened. Nothing further was sent; try again in a moment.";
}

/* ── Telling the server ──────────────────────────────────────────────────── */

/**
 * Ask the server to mirror a migration into the launch row.
 *
 * The row's status decides curve-versus-AMM routing on every swap panel
 * (useTokenTrade), and until now only the hand-run indexer's sweep moved it.
 * The route reads the chain itself and updates the row only if the chain says
 * the market is migrated, so this call carries no claim the server trusts —
 * it is a prompt to look. Best effort: resolves false on any failure, and the
 * sweep remains the backstop.
 */
export async function syncGraduationToServer(mint: string): Promise<boolean> {
  if (typeof fetch === "undefined") return false;
  try {
    const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}/graduation`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}
