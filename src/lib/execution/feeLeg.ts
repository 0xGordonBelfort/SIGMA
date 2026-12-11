// The on-chain collection of Sigma's rail fee: one token transfer, built to
// ride INSIDE the buy transaction it is the fee for.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS EXISTS
// ══════════════════════════════════════════════════════════════════════════
// Until this module, a stock buy's fee was BOOKED and never COLLECTED: the
// quote route locked notional + fee, settlement posted the fee to the
// PLATFORM_FEE ledger account, and the buy transaction moved only the
// notional — so the fee's USDC stayed in the buyer's own wallet forever.
// Founder, 2026-12-11: "Keep booking the stock fee. … Build the collection
// into the bridge settlement or a paired fee transfer that fires with every
// buy", and, for linked external wallets, "fee collected on-chain in the same
// transaction". This is the paired transfer.
//
// ── TWO CALLERS ──
//   1. The ledger rail (relay.ts build(), asked by POST /api/intents/quote):
//      Solana same-chain stock buys. The leg is appended LAST to the
//      instructions Sigma compiles, so it is simulated, spend-bounded,
//      message-hash-bound at /submit, by the watcher and by the sweeper, and
//      lands atomically with the swap or not at all.
//   2. NOT BUILT YET — a linked external wallet's own buy (the wallet
//      session's route, which comes after this module): the wallet will be the
//      payer, with no ledger lock, calling buildSolanaFeeLeg (or
//      RelayProvider.build with { feeLeg }) itself. Until that route exists,
//      no linked-wallet buy collects a fee on chain.
//
// ── FAIL-SAFE, BY RULE ──
// Fee configuration never refuses a buy. With RAIL_FEE_TREASURY_SOLANA unset
// the rail behaves exactly as before (booked only, bytes byte-identical).
// With it set, any order the leg cannot ride — a missing or wrong treasury
// account, a wallet that covers the notional but not the fee, a transaction
// that would not fit or would not simulate, a treasury that is another money
// flow's address, or no intent watcher yet able to settle a leg — falls back
// to booking only, and the row records why (FeeLegRecord, status "booked").
//
// ── NOT `import "server-only"`, AND NO IO ──
// relay.ts imports this, and relay.ts is loaded under plain tsx by the intent
// watcher (scripts/intent-watcher.ts → router.ts) and the CI gate; a
// server-only import here would stop settlement at startup, not just fail a
// build (settlement.ts and postTransfer.ts carry the same note). Every
// function is pure; the two env readers read when CALLED, never at import.

import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  type Address,
  type Hex,
} from "viem";
import { assetFor, rawToMicroUsd } from "@/lib/ledger/assets";

/* ══════════════════════════════════════════════════════════════════════
   CONFIGURATION
   ══════════════════════════════════════════════════════════════════════ */

/**
 * The Solana WALLET (owner) whose associated USDC token account receives the
 * rail fee. Server-only; a base58 public key. Unset means "book only", the
 * behaviour before this module existed.
 *
 * ⚠️ A DEDICATED VARIABLE, ON PURPOSE. None of the existing treasury names
 * means this, and reusing one conflates two money flows:
 *   • SOLANA_TREASURY_ADDRESS is the app-purchase wallet (subscriptions, org
 *     checkout, merch, super chats). Its payments are verified by the owner's
 *     USDC rising, with a replay guard that does not know about intents — so a
 *     stock buy's signature could be presented as a USDC purchase.
 *   • NEXT_PUBLIC_PLATFORM_TREASURY mirrors the launchpad's on-chain
 *     Config.platform_treasury and is used as a config gate.
 *   • NEXT_PUBLIC_DIAMONDS_TREASURY takes the diamonds marketplace SOL cut.
 * The wallet must also never be a user's Wallet row: the deposit watcher
 * would credit every fee to that user as a deposit.
 *
 * ONE-TIME OPS STEP — A ROUND TRIP ON THE EXACT VALUE YOU WILL SET: send a
 * little mainnet USDC TO that exact string (which also creates its USDC
 * associated token account — the leg never creates it, that would charge the
 * first buyer ~0.002 SOL of rent), then move it back OUT with that wallet's
 * own key. Only then set the variable. Until the account exists every order
 * falls back to booking only.
 */
export const FEE_TREASURY_SOLANA_ENV = "RAIL_FEE_TREASURY_SOLANA";

/**
 * The EVM address that receives the fee as an ERC-20 transfer. Reserved for
 * the external-wallet route; no ledger-rail path spends EVM money today (the
 * quote route's sell side is Solana USDC), so nothing on the rail reads it.
 */
export const FEE_TREASURY_EVM_ENV = "RAIL_FEE_TREASURY_EVM";

type Env = Record<string, string | undefined>;

export type TreasuryConfig<T> =
  | { status: "set"; value: T }
  | { status: "unset" }
  /** Present but not a valid key/address — a config error worth logging. */
  | { status: "invalid"; raw: string };

/**
 * Read the Solana fee treasury. Never throws.
 *
 * ⚠️ BASE58 HAS NO CHECKSUM. A mistyped key that still decodes to 32 bytes is
 * accepted here — no parser can tell it from the intended one. The account
 * check at build time (treasuryTokenAccountProblem: the key's mainnet USDC
 * account must already be a live USDC account owned by it) stops a typo ONLY
 * if nobody created that account for the mistyped string — and creating it
 * needs no key, so an operator who creates it from the same mistyped value
 * defeats the check, and every fee then lands where no one can sign: lost.
 * The ops step above is what actually protects the money: a round trip on the
 * EXACT configured string, out with that wallet's own key. A wrong-but-real
 * wallet (someone else's address pasted in) is caught by the same round trip
 * and by nothing else.
 */
export function readSolanaFeeTreasury(env: Env = process.env): TreasuryConfig<PublicKey> {
  const raw = env[FEE_TREASURY_SOLANA_ENV]?.trim();
  if (!raw) return { status: "unset" };
  try {
    return { status: "set", value: new PublicKey(raw) };
  } catch {
    return { status: "invalid", raw };
  }
}

/** Read the EVM fee treasury. Never throws. A mixed-case value must carry a
 *  valid EIP-55 checksum — the one typo check an address has. */
export function readEvmFeeTreasury(env: Env = process.env): TreasuryConfig<Address> {
  const raw = env[FEE_TREASURY_EVM_ENV]?.trim();
  if (!raw) return { status: "unset" };
  if (!isAddress(raw)) return { status: "invalid", raw };
  const value = getAddress(raw);
  if (value === "0x0000000000000000000000000000000000000000") return { status: "invalid", raw };
  return { status: "set", value };
}

/* ══════════════════════════════════════════════════════════════════════
   SOLANA: ONE USDC TransferChecked, BUYER → TREASURY
   ══════════════════════════════════════════════════════════════════════ */

/** Why an order's fee was booked instead of collected. Persisted on the row. */
export type FeeLegBookedReason =
  /** RAIL_FEE_TREASURY_SOLANA is set but is not a valid public key. */
  | "treasury_invalid"
  /** It is another Sigma treasury, or a wallet linked to a Sigma account
   *  (forbiddenTreasuryReason; the quote route also checks Wallet rows). */
  | "treasury_forbidden"
  /** No intent watcher that settles fee legs holds the settlement lease, so a
   *  collected fee could be booked by an older watcher as never collected
   *  (watcherSettlesFeeLegs). */
  | "watcher_not_ready"
  /** A readiness check could not be answered (the database read failed). */
  | "fee_checks_unavailable"
  /** The treasury's USDC associated account does not exist yet (ops step). */
  | "treasury_account_missing"
  /** It exists but is not an initialized, unfrozen, legacy-Token USDC account
   *  owned by the treasury. */
  | "treasury_account_invalid"
  /** The buyer IS the treasury — a transfer to itself collects nothing. */
  | "payer_is_treasury"
  /** The buyer's key cannot own an associated account (off-curve). */
  | "payer_invalid"
  /** The buyer's Solana USDC covers the notional but not the fee (the rest of
   *  their USD balance is backed on another chain). Today's behaviour. */
  | "payer_short_of_fee"
  /** The order does not spend the ledger's Solana USDC. */
  | "unsupported_sell_token"
  /** The fee rounds to nothing. */
  | "zero_fee"
  /** Swap + leg would exceed Solana's 1,232-byte packet. */
  | "tx_too_large"
  /** The leg-carrying bytes failed simulation (inside the leg, or at the
   *  transaction level: an account-lock or loaded-data limit its extra account
   *  tipped) and Relay's bytes without it then passed. Usually the leg; a
   *  transient failure of the route itself is also recorded under this. */
  | "leg_failed_simulation"
  /** The rail's bytes cannot carry a paired instruction (EVM source, deBridge). */
  | "provider_cannot_pair";

const BOOKED_REASONS: ReadonlySet<string> = new Set<FeeLegBookedReason>([
  "treasury_invalid",
  "treasury_forbidden",
  "watcher_not_ready",
  "fee_checks_unavailable",
  "treasury_account_missing",
  "treasury_account_invalid",
  "payer_is_treasury",
  "payer_invalid",
  "payer_short_of_fee",
  "unsupported_sell_token",
  "zero_fee",
  "tx_too_large",
  "leg_failed_simulation",
  "provider_cannot_pair",
]);

/**
 * The fee treasury must not be any other money flow's address. Returns the
 * variable it collides with, or null. Pure: the quote route adds the one
 * check that needs the database (no Wallet row may carry this address — the
 * deposit watcher would credit every fee to that user as a deposit).
 *
 *   • SOLANA_TREASURY_ADDRESS — the app-purchase wallet, whose payments are
 *     verified by its USDC rising in a transaction the payer signed; a stock
 *     buy's leg would satisfy that check and could be redeemed as a purchase.
 *   • NEXT_PUBLIC_PLATFORM_TREASURY / NEXT_PUBLIC_DIAMONDS_TREASURY — the
 *     launchpad config gate and the diamonds marketplace's cut.
 */
export function forbiddenTreasuryReason(treasury: PublicKey, env: Env = process.env): string | null {
  const mine = treasury.toBase58();
  for (const name of ["SOLANA_TREASURY_ADDRESS", "NEXT_PUBLIC_PLATFORM_TREASURY", "NEXT_PUBLIC_DIAMONDS_TREASURY"] as const) {
    if (env[name]?.trim() === mine) return name;
  }
  return null;
}

/* ── ROLLOUT SAFETY: ONLY A WATCHER THAT SETTLES LEGS MAY BE HANDED ONE ──
   The quote route runs on Vercel; settlement runs in the intent watcher,
   deployed separately (scripts/ops). A watcher on older code would settle a
   leg-carrying buy with the old legs — EXTERNAL_WORLD debited by the route
   only — so every collected fee would read as a custody shortfall and be
   booked as uncollected. So the watcher announces the capability in the one
   row it already renews every tick, its lease's `holder` (free text, compared
   only for equality), and the quote route embeds a leg only while a holder
   with that tag owns an unexpired lease. No schema change. */

/** The intent watcher's lease row (WatcherLease.name). */
export const INTENT_WATCHER_LEASE_NAME = "sigma-intent-watcher";
/** Prefix on WatcherLease.holder from a watcher that settles fee legs. */
export const FEE_LEG_WATCHER_CAPABILITY = "feeleg1";

/** The holder string a fee-leg-aware watcher writes into its lease. */
export function feeLegWatcherHolder(processId: string): string {
  return `${FEE_LEG_WATCHER_CAPABILITY}:${processId}`;
}

/** Does this lease say a fee-leg-aware watcher is settling right now? */
export function watcherSettlesFeeLegs(
  lease: { holder: string; expiresAt: Date } | null,
  now: Date
): boolean {
  return !!lease && lease.expiresAt.getTime() > now.getTime() && lease.holder.startsWith(`${FEE_LEG_WATCHER_CAPABILITY}:`);
}

/** What a caller asks build() for. */
export type FeeLegRequest = {
  /** The fee in raw units of Solana USDC (6 dp: numerically the micro-USD fee). */
  feeRaw: bigint;
  /** The treasury WALLET; its associated USDC account receives the leg. */
  treasuryOwner: PublicKey;
  /**
   * USDC the payer's OTHER open orders can still spend from the same wallet
   * (raw). The leg is embedded only if the wallet covers this order, its fee
   * AND these — two quick buys must not each see the same balance and leave
   * the second short of its fee at landing. Absent = 0.
   */
  reserveRaw?: bigint;
};

export type SolanaFeeLeg = {
  instruction: TransactionInstruction;
  mint: PublicKey;
  decimals: number;
  payer: PublicKey;
  payerAta: PublicKey;
  treasuryOwner: PublicKey;
  treasuryAta: PublicKey;
  feeRaw: bigint;
};

/** A request the builder cannot turn into a leg. Callers book the fee instead. */
export class FeeLegInputError extends Error {
  constructor(readonly reason: FeeLegBookedReason) {
    super(`fee leg: ${reason}`);
    this.name = "FeeLegInputError";
  }
}

/** The ledger's Solana USDC: the only token the rail's leg moves. From the
 *  ledger registry (mainnet), never solanaConfig's per-network default. */
export function feeLegMint(): { mint: PublicKey; decimals: number } {
  const a = assetFor("solana");
  return { mint: new PublicKey(a.address), decimals: a.decimals };
}

/** The treasury's USDC account — the leg's destination (off-curve owners allowed). */
export function treasuryUsdcAccount(treasuryOwner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(feeLegMint().mint, treasuryOwner, true, TOKEN_PROGRAM_ID);
}

/**
 * Build the fee leg: a legacy-SPL USDC TransferChecked of exactly `feeRaw`,
 * from the payer's associated USDC account to the treasury's, signed by the
 * payer alone. Throws FeeLegInputError for a request that cannot be a leg.
 *
 * TransferChecked (not Transfer) because the mint and decimals ride along and
 * the token program re-checks both, so a leg can never move a different
 * token or a different power of ten than the one written here.
 */
export function buildSolanaFeeLeg(args: {
  payer: PublicKey;
  treasuryOwner: PublicKey;
  feeRaw: bigint;
}): SolanaFeeLeg {
  const { payer, treasuryOwner, feeRaw } = args;
  if (feeRaw <= 0n) throw new FeeLegInputError("zero_fee");
  if (payer.equals(treasuryOwner)) throw new FeeLegInputError("payer_is_treasury");
  const { mint, decimals } = feeLegMint();
  let payerAta: PublicKey;
  try {
    // The payer signs, so it is a wallet: on-curve. getAssociatedTokenAddressSync
    // throws for an off-curve owner when the flag is false.
    payerAta = getAssociatedTokenAddressSync(mint, payer, false, TOKEN_PROGRAM_ID);
  } catch {
    throw new FeeLegInputError("payer_invalid");
  }
  // The treasury may be a multisig vault or a PDA: off-curve allowed, as every
  // other USDC-ATA derivation in this repo does (custodyReader.ts, the
  // withdrawal route, the deposit watcher).
  const treasuryAta = getAssociatedTokenAddressSync(mint, treasuryOwner, true, TOKEN_PROGRAM_ID);
  if (treasuryAta.equals(payerAta)) throw new FeeLegInputError("payer_is_treasury");
  const instruction = createTransferCheckedInstruction(
    payerAta,
    mint,
    treasuryAta,
    payer,
    feeRaw,
    decimals,
    [],
    TOKEN_PROGRAM_ID
  );
  return { instruction, mint, decimals, payer, payerAta, treasuryOwner, treasuryAta, feeRaw };
}

/** SPL Token TransferChecked's discriminator. */
const TRANSFER_CHECKED = 12;

/**
 * Is `ix` EXACTLY the leg — program, data and accounts, in order — and
 * nothing more? Returns why not, or null. Used on the COMPILED message after
 * assembly (its last instruction must be this leg) and offered to the
 * external-wallet route for any bytes it did not build itself.
 *
 * Writability is checked only where the transfer needs it (source and
 * destination). An instruction read back from a compiled message carries
 * MESSAGE-level flags — the fee payer is always writable, and an account
 * writable in any instruction is writable in all of them — so "the mint and
 * the authority are read-only" is not a property of the signed bytes, and
 * the token program does not depend on it.
 */
export function solanaFeeLegProblem(
  ix: TransactionInstruction,
  leg: Pick<SolanaFeeLeg, "mint" | "decimals" | "payer" | "payerAta" | "treasuryAta" | "feeRaw">
): string | null {
  if (!ix.programId.equals(TOKEN_PROGRAM_ID)) return "not the legacy SPL Token program";
  const d = ix.data;
  if (d.length !== 10) return `data is ${d.length} bytes, not TransferChecked's 10`;
  if (d[0] !== TRANSFER_CHECKED) return `instruction ${d[0]} is not TransferChecked`;
  if (Buffer.from(d).readBigUInt64LE(1) !== leg.feeRaw) return "amount is not the fee";
  if (d[9] !== leg.decimals) return "decimals are not the mint's";
  if (ix.keys.length !== 4) return `${ix.keys.length} accounts, not 4`;
  const [src, mint, dst, auth] = ix.keys;
  if (!src.pubkey.equals(leg.payerAta) || !src.isWritable) return "source is not the payer's USDC account";
  if (!mint.pubkey.equals(leg.mint)) return "mint is not the ledger's USDC";
  if (!dst.pubkey.equals(leg.treasuryAta) || !dst.isWritable) return "destination is not the treasury's USDC account";
  if (!auth.pubkey.equals(leg.payer) || !auth.isSigner) return "authority is not the payer, signing";
  return null;
}

/**
 * Is the account at the treasury's ATA a live USDC account owned by the
 * treasury? `info` is the raw account (null when absent). Returns the reason
 * to book instead, or null.
 *
 * Token account layout: mint 0..32 · owner 32..64 · amount 64..72 · …
 * state at 108 (0 uninitialized, 1 initialized, 2 frozen).
 */
export function treasuryTokenAccountProblem(
  info: { owner: PublicKey; data: Buffer | Uint8Array } | null,
  leg: Pick<SolanaFeeLeg, "mint" | "treasuryOwner">
): Extract<FeeLegBookedReason, "treasury_account_missing" | "treasury_account_invalid"> | null {
  if (!info) return "treasury_account_missing";
  if (!info.owner.equals(TOKEN_PROGRAM_ID)) return "treasury_account_invalid";
  const data = Buffer.from(info.data);
  if (data.length < 165) return "treasury_account_invalid";
  if (!new PublicKey(data.subarray(0, 32)).equals(leg.mint)) return "treasury_account_invalid";
  if (!new PublicKey(data.subarray(32, 64)).equals(leg.treasuryOwner)) return "treasury_account_invalid";
  if (data[108] !== 1) return "treasury_account_invalid";
  return null;
}

/* ══════════════════════════════════════════════════════════════════════
   THE PER-ROW RECORD
   ══════════════════════════════════════════════════════════════════════ */

/**
 * What a build did with a requested leg, persisted on the intent row (the
 * `quote` JSON, key `feeLeg`) at quote time.
 *
 * ⚠️ SETTLEMENT READS THIS, NEVER THE ENV. The watcher runs as a separate
 * process with its own environment; deciding "collected or booked" from the
 * variable at settle time would mis-book every row quoted under the other
 * setting. The record travels with the row that was hash-bound to its bytes.
 */
export type FeeLegRecord =
  | {
      v: 1;
      status: "embedded";
      /** Raw units of `mint` (decimal string — JSON has no bigint). */
      raw: string;
      mint: string;
      decimals: number;
      payerAta: string;
      treasuryOwner: string;
      treasuryAta: string;
    }
  | { v: 1; status: "booked"; reason: FeeLegBookedReason; raw: string };

export function embeddedFeeLegRecord(leg: SolanaFeeLeg): FeeLegRecord {
  return {
    v: 1,
    status: "embedded",
    raw: leg.feeRaw.toString(),
    mint: leg.mint.toBase58(),
    decimals: leg.decimals,
    payerAta: leg.payerAta.toBase58(),
    treasuryOwner: leg.treasuryOwner.toBase58(),
    treasuryAta: leg.treasuryAta.toBase58(),
  };
}

export function bookedFeeLegRecord(reason: FeeLegBookedReason, feeRaw: bigint): FeeLegRecord {
  return { v: 1, status: "booked", reason, raw: feeRaw.toString() };
}

const DIGITS = /^[0-9]{1,20}$/;

/** Parse the record off a row's `quote` JSON. Tolerant: anything malformed
 *  reads as "no record", which settles exactly as before this module. */
export function feeLegRecordOf(quote: unknown): FeeLegRecord | null {
  if (!quote || typeof quote !== "object") return null;
  const r = (quote as { feeLeg?: unknown }).feeLeg;
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (o.v !== 1 || typeof o.raw !== "string" || !DIGITS.test(o.raw)) return null;
  if (o.status === "booked") {
    return typeof o.reason === "string" && BOOKED_REASONS.has(o.reason)
      ? { v: 1, status: "booked", reason: o.reason as FeeLegBookedReason, raw: o.raw }
      : null;
  }
  if (o.status !== "embedded") return null;
  if (
    typeof o.mint !== "string" ||
    typeof o.decimals !== "number" ||
    !Number.isInteger(o.decimals) ||
    o.decimals < 0 ||
    o.decimals > 18 ||
    typeof o.payerAta !== "string" ||
    typeof o.treasuryOwner !== "string" ||
    typeof o.treasuryAta !== "string"
  ) {
    return null;
  }
  return {
    v: 1,
    status: "embedded",
    raw: o.raw,
    mint: o.mint,
    decimals: o.decimals,
    payerAta: o.payerAta,
    treasuryOwner: o.treasuryOwner,
    treasuryAta: o.treasuryAta,
  };
}

/**
 * The fee this row's landed transaction collected on chain, in micro-USD —
 * or null when it collected nothing (no record, booked, or a record that does
 * not match the booked fee, which is never trusted).
 */
export function embeddedFeeMicroUsd(quote: unknown, feeMicroUsd: bigint): bigint | null {
  const r = feeLegRecordOf(quote);
  if (!r || r.status !== "embedded" || feeMicroUsd <= 0n) return null;
  const micro = rawToMicroUsd(BigInt(r.raw), r.decimals);
  return micro === feeMicroUsd ? micro : null;
}

/**
 * How much the treasury's USDC rose in a landed transaction, read from the
 * transaction's own token-balance meta (atomic, unlike two RPC reads). Same
 * technique the watcher uses for the bought stock.
 */
export function treasuryGainFromMeta(
  meta: {
    preTokenBalances?: ReadonlyArray<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }> | null;
    postTokenBalances?: ReadonlyArray<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }> | null;
  },
  record: Extract<FeeLegRecord, { status: "embedded" }>
): bigint {
  const sum = (
    list: ReadonlyArray<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }> | null | undefined
  ): bigint =>
    (list ?? []).reduce(
      (s, b) =>
        b.mint === record.mint && b.owner === record.treasuryOwner && /^[0-9]+$/.test(b.uiTokenAmount.amount)
          ? s + BigInt(b.uiTokenAmount.amount)
          : s,
      0n
    );
  return sum(meta.postTokenBalances) - sum(meta.preTokenBalances);
}

/* ══════════════════════════════════════════════════════════════════════
   EVM: ONE ERC-20 transfer(treasury, fee)
   ══════════════════════════════════════════════════════════════════════
   NOT WIRED ON THE RAIL. No ledger-rail buy spends EVM money (the quote
   route's sell side is Solana USDC; a Base stock is bridged FROM Solana, so
   its fee is a Solana question). Built for the external-wallet route, where a
   MetaMask wallet pays with its own EVM USDC.

   ⚠️ "THE SAME TRANSACTION" ON EVM IS THE CALLER'S JOB. An EOA sends one call
   per transaction; this call and the buy are atomic only inside a batch the
   wallet executes as one (EIP-5792 wallet_sendCalls with atomicity, or an
   EIP-7702 / smart-account batch). Sent as a second plain transaction it is
   a separate transfer that can land without the buy, or not at all. */

export type EvmCall = { to: Address; data: Hex; value: 0n };

function decodeErc20(data: string) {
  try {
    return decodeFunctionData({ abi: erc20Abi, data: data as Hex });
  } catch {
    return null;
  }
}

/** transfer(treasury, amountRaw) on `token`. Throws on an invalid input. */
export function buildEvmFeeTransfer(args: { token: string; treasury: string; amountRaw: bigint }): EvmCall {
  if (args.amountRaw <= 0n) throw new FeeLegInputError("zero_fee");
  if (!isAddress(args.token) || !isAddress(args.treasury)) {
    throw new FeeLegInputError("treasury_invalid");
  }
  const to = getAddress(args.token);
  const treasury = getAddress(args.treasury);
  return {
    to,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [treasury, args.amountRaw] }),
    value: 0n,
  };
}

/** Is `call` exactly transfer(treasury, amountRaw) on `token`, carrying no
 *  native value? Returns why not, or null. */
export function evmFeeTransferProblem(
  call: { to: string; data: string; value?: bigint },
  expected: { token: string; treasury: string; amountRaw: bigint }
): string | null {
  if (!isAddress(expected.token) || !isAddress(expected.treasury)) return "the expected token or treasury is not an address";
  if (!isAddress(call.to) || getAddress(call.to) !== getAddress(expected.token)) {
    return "not a call to the fee token";
  }
  if ((call.value ?? 0n) !== 0n) return "carries native value";
  const decoded = decodeErc20(call.data);
  if (!decoded) return "calldata does not decode as an ERC-20 call";
  if (decoded.functionName !== "transfer") return `calls ${decoded.functionName}, not transfer`;
  const [to, amount] = decoded.args as readonly [Address, bigint];
  if (getAddress(to) !== getAddress(expected.treasury)) return "pays someone other than the treasury";
  if (amount !== expected.amountRaw) return "amount is not the fee";
  // Re-encode: trailing bytes after the arguments decode fine and must not pass.
  const canonical = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
  if (canonical.toLowerCase() !== call.data.toLowerCase()) return "calldata carries extra bytes";
  return null;
}
