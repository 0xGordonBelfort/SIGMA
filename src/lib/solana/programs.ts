// Sigma on-chain program addresses + PDA derivation + instruction
// encoding helpers. Single source of truth that the frontend hook
// (`useSigma`) and any server-side code (indexer worker, simulation
// route) both depend on.
//
// We deliberately do NOT pull in `@coral-xyz/anchor` here. The
// surface is small enough (5 instructions on `sigma`, 5 on
// `sigma-predictions`) that hand-rolled borsh encoding + `@solana/
// web3.js` `TransactionInstruction` construction is cleaner than
// adding ~3MB of Anchor runtime to the client bundle. When that
// trade-off flips (Anchor IDL events parsing, more instructions),
// we'll swap in.
//
// Discriminators are computed once (the 8-byte SHA-256 of
// "global:<instruction_name>", per Anchor's wire format) and
// stored as raw byte arrays at module load. Same for account
// discriminators ("account:<AccountName>").

import {
  type AccountMeta,
  type Connection,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { pickProgramId } from "@/lib/solana/programIds";
import { appendHookAccounts } from "@/lib/marketing/client/hookAccounts";
import { decodeMarketAccount, type SigmaMarketSnapshot } from "./marketDecode";
// Type-only: erased at compile time, so this is NOT the load-order cycle the
// Big Red reader's docblock describes (dexPoolDecode imports this module).
import type { DexConfigSnapshot, DexPoolSnapshot } from "./dexPoolDecode";
// ── The composite hook's program (docs/fee-split-pivot-2026-10-11.md §6.3) ──
// Every new launch mint carries the sigma-gold hook, so the one create names
// the Gold program and its PDAs; the marketing claim and tax name the
// claimant's ["ph", mint, wallet] row under it. gold/pda.ts imports only
// programIds, so this is not a module cycle.
import {
  GoldProgramNotConfiguredError,
  extraAccountMetasPda as goldExtraAccountMetasPda,
  goldConfigPda,
  goldProgramId,
  goldVaultPda,
  isGoldProgramConfigured,
  paperHandsRowPda,
} from "@/lib/gold/pda";
// The split's INPUT rule, shared with the form, the pipeline and both write
// routes — one function, so the builder refuses exactly what they refuse.
import { NO_GOLD_HOUR, SPLIT_LEG_BPS_SOLANA, validateLaunchSplit, type MarketingMode } from "./launchSplit";
// The handed-over flag (fee sharing): feeSharing/constants.ts is dependency-
// free, so this import cannot become a cycle. feeSharing/pda.ts imports THIS
// module for the launchpad's addresses and must never be imported back.
import { isCreatorFeesHandedOver } from "@/lib/feeSharing/constants";
// Pre-launch marketing's on-chain bytes (mode, gate mode, member status) —
// the isomorphic mirrors of the program's constants, pinned by verify-marketing.
import {
  GATE_MODE_OPEN,
  GATE_MODE_WHITELIST,
  MARKETING_MODE_CURATED,
  MARKETING_MODE_FARMED,
  MEMBER_STATUS_APPROVED,
  MEMBER_STATUS_CLEARED,
  MEMBER_STATUS_REMOVED,
} from "@/lib/marketing/constants";
// ── Zero Capital (docs/zero-capital-launch-2026-11-06.md §8.1) ──
// The create names the sigma-zerocap program and its three PDAs; the claim is
// an instruction OF that program. zerocap/pda.ts imports only programIds and
// its own constants, so this is not a module cycle.
import {
  ZerocapProgramNotConfiguredError,
  isZerocapProgramConfigured,
  zerocapConfigPda,
  zerocapGrantPda,
  zerocapProgramId,
  zerocapVaultPda,
} from "@/lib/zerocap/pda";
// The composite hook's extras for the claim's vault → creator transfer, the
// same derivation the marketing claim appends (same cycle shape as the
// appendHookAccounts import above: nothing is read at module load).
import { goldHookAccountMetas } from "@/lib/gold/hookAccounts";

/* ── Program IDs ─────────────────────────────────────────────── */
//
// Each program ID + the platform treasury + the prediction admin is
// resolved from an env var, validated, and falls back to
// `PublicKey.default` (the System Program — all-zero pubkey, the
// canonical "this is not configured" sentinel) when the var is
// unset, empty, or not a valid base58 pubkey.
//
// Why the fallback matters: `new PublicKey("")` throws "Invalid
// public key input" synchronously at module load — which crashes
// EVERY page that touches the launchpad bundle (the SigmaWalletBridge
// is imported from app/layout.tsx, so this crash propagates all the
// way to the root). Falling back to `PublicKey.default` keeps the
// module evaluable without configuration, and gates the rest of the
// runtime behind a `programsConfigured()` flag so create / buy / sell
// flows can short-circuit cleanly rather than submitting a tx routed
// to the System Program.

/** Pubkey we substitute when an env var is unset / invalid. The
 *  System Program's address (`11111111111111111111111111111111`) —
 *  always a valid base58 pubkey, always 32 bytes, and any tx that
 *  accidentally targets it gets rejected on-chain with a clear
 *  "called instruction is invalid" rather than a panic. */
const SENTINEL_PUBKEY = PublicKey.default;

/** Parse an env-var-supplied pubkey defensively. Returns the parsed
 *  PublicKey on success; returns null + console.warns on every
 *  failure path (unset, empty, malformed base58, wrong byte length).
 *
 *  Centralizing the warning here means each missing key surfaces
 *  exactly one developer-visible message at module load — not on
 *  every render. */
function tryParsePubkey(envName: string, raw: string | undefined): PublicKey | null {
  if (raw === undefined || raw === null || raw === "") {
    // eslint-disable-next-line no-console
    console.warn(
      `[sigma/programs] ${envName} is not set. Launchpad write actions ` +
        `(create / buy / sell) will be disabled until you fill this in. ` +
        `See .env.example for the keys to add.`
    );
    return null;
  }
  try {
    const pk = new PublicKey(raw);
    // PublicKey accepts shorter base58 strings as long as they
    // decode cleanly — we want the strict 32-byte invariant so
    // typos don't slip through.
    if (pk.toBytes().length !== 32) {
      // eslint-disable-next-line no-console
      console.warn(
        `[sigma/programs] ${envName}="${raw}" decoded to ${pk.toBytes().length} bytes ` +
          `(expected 32). Treating as unset; replace with the real deploy address.`
      );
      return null;
    }
    return pk;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(
      `[sigma/programs] ${envName}="${raw}" is not a valid base58 pubkey: ` +
        `${(e as Error).message}. Treating as unset.`
    );
    return null;
  }
}

const PARSED_SIGMA = tryParsePubkey(
  "NEXT_PUBLIC_SIGMA_PROGRAM_ID",
  pickProgramId("NEXT_PUBLIC_SIGMA_PROGRAM_ID", process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID, process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID_MAINNET) ?? undefined
);
const PARSED_PREDICTIONS = tryParsePubkey(
  "NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID",
  pickProgramId("NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID", process.env.NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID, process.env.NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID_MAINNET) ?? undefined
);
const PARSED_TREASURY = tryParsePubkey(
  "NEXT_PUBLIC_PLATFORM_TREASURY",
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY
);
const PARSED_ADMIN = tryParsePubkey(
  "NEXT_PUBLIC_PREDICTION_ADMIN",
  process.env.NEXT_PUBLIC_PREDICTION_ADMIN
);

/** Hardcoded program ID for `sigma` (launchpad + curves + DEX merged).
 *  Set via NEXT_PUBLIC_SIGMA_PROGRAM_ID. Falls back to
 *  PublicKey.default when unset/invalid — see `isSigmaConfigured()`
 *  before relying on it. */
export const SIGMA_PROGRAM_ID = PARSED_SIGMA ?? SENTINEL_PUBKEY;

// ⚠️ `LAUNCHPAD_BIGRED` IS GONE, AND LEAVING IT WOULD HAVE BEEN A LIVE BREAK.
//
// It read NEXT_PUBLIC_LAUNCHPAD_BIGRED and selected between TWO bytecodes that
// could be deployed at the launchpad id: the original, whose buy/sell had no
// Big Red accounts, and the fork, which required them. Its own docblock said it
// "MUST be flipped in LOCKSTEP with deploying the fork's bytecode."
//
// Phase C (2026-09-21) merged Big Red into sigma-launchpad and deployed that
// binary at Fzxqunrgot…. The lockstep half never happened: the flag is unset in
// .env, .env.local and all three .env.vercel.* files. So the client was emitting
// the ORIGINAL account lists at a program that REQUIRES the Big Red ones —
// create_launch 9 accounts against 10, buy 11 against 13, sell 8 against 10.
// Every create, buy and sell from the web app was mis-aligned and failing.
//
// A flag with exactly one correct value is a landmine, not a seam. There is one
// program now, it requires these accounts, so they are emitted unconditionally
// and the flag is deleted rather than defaulted on — the same call as deleting
// the fork crate and the DEX duplicate, for the same reason.
//
// scripts/verify-client-ordinals.ts now compares every builder in this file
// against the built IDL, positionally. Nothing caught this because nothing
// executed these builders: scripts/client-smoke-e2e.ts is their only caller
// outside the app and it has no npm script at all.

/** ── TOKEN-2022: WHICH PROGRAM OWNS THIS MINT ────────────────────────────────
 *  Every launchpad instruction used to hardcode the legacy SPL Token program.
 *  The programs now bind `Interface<TokenInterface>`, which accepts legacy SPL
 *  **or** Token-2022, so the caller says which one.
 *
 *  Default stays TOKEN_PROGRAM_ID: every mint `create_launch` has ever made is
 *  legacy, and the default must keep existing callers byte-identical.
 *
 *  ⚠️ Read this off the MINT ACCOUNT'S OWNER, never guess it. `getMint()` /
 *  `getAccountInfo(mint).owner` is the only authority on which program a mint
 *  belongs to, and passing the wrong one fails the transaction rather than
 *  misrouting — the program's `Interface` check rejects a mismatch. */
export const LEGACY_TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID;

/** Hardcoded program ID for `sigma-predictions` (binary prediction
 *  markets with virtual curves). Separate program because the
 *  account layout doesn't overlap and admin-gating logic differs. */
export const SIGMA_PREDICTIONS_PROGRAM_ID =
  PARSED_PREDICTIONS ?? SENTINEL_PUBKEY;

/** Platform treasury — receives the 10% Sigma Presale graduation cut and
 *  the platform's share of the 1.30% bonding-curve trade fee. The split is
 *  0.50 creator / 0.20 LP / 0.60 treasury — THREE legs, summing to the total.
 *
 *  ⚠️ THIS STATED THE RETIRED FOUR-LEG MODEL AS CURRENT FACT, and it was the
 *  last live copy of it: "0.50 creator / 0.10 referral / 0.20 LP / 0.50
 *  treasury, and the referral leg is held in the treasury until the referral
 *  programme ships, so the treasury currently receives 0.60%." That was Sigma
 *  booking 60 under two names. §1.6 retired it: the 10 bps is the creator's
 *  optional TEAM WALLET, carved out of the CREATOR's 0.50 and KEPT BY THE
 *  CREATOR when none is named, so the treasury's leg is the honest 0.60 on its
 *  own and is IDENTICAL whether or not a partner was named. Nothing is held
 *  pending a programme that shipped.
 *
 *  See src/lib/launchpad/fees.ts (TREASURY_FEE_BPS = 60, and the referral
 *  declared `referralInsideCreator`) and programs/sigma-launchpad/src/
 *  constants.rs, which enforce it — `split_trade_fee` computes
 *  `treasury = fee − creator − lp`, so the treasury leg cannot depend on the
 *  referral at all.
 *
 *  ⚠️ NOTE ON THE MECHANISM, which this comment previously got wrong: the
 *  program does NOT compare this address against a Rust constant — no such
 *  constant exists. Buy/Sell/Graduate pin `treasury` with
 *  `address = config.platform_treasury`, an ACCOUNT FIELD set at
 *  initialize_config. This exported value is only the isSigmaConfigured()
 *  gate; the pubkey actually sent is read from the chain by requireTreasury(). */
export const PLATFORM_TREASURY = PARSED_TREASURY ?? SENTINEL_PUBKEY;

/** Admin-only creator address for `sigma-predictions.create_market`.
 *  Matches the Rust `PREDICTION_ADMIN` constant. */
export const PREDICTION_ADMIN = PARSED_ADMIN ?? SENTINEL_PUBKEY;

/* ── Configuration gates ─────────────────────────────────────── */

/** True when SIGMA_PROGRAM_ID + PLATFORM_TREASURY are both set to
 *  real (non-sentinel) values. UI gates create / buy / sell on this
 *  so users see a "launchpad not configured" message instead of a
 *  tx that routes to PublicKey.default and gets rejected on-chain. */
export function isSigmaConfigured(): boolean {
  return (
    PARSED_SIGMA !== null &&
    PARSED_TREASURY !== null
  );
}

/** True when the prediction program is set to a real value. Mirrors
 *  isSigmaConfigured() for the predictions surface. */
export function isPredictionsConfigured(): boolean {
  return PARSED_PREDICTIONS !== null && PARSED_ADMIN !== null;
}

/** Human-readable list of the env keys that resolved to the
 *  sentinel. Useful for the UI to render a "configure these vars"
 *  hint without each component reimplementing the check. */
export function missingProgramEnvKeys(): string[] {
  const out: string[] = [];
  if (PARSED_SIGMA === null) out.push("NEXT_PUBLIC_SIGMA_PROGRAM_ID");
  if (PARSED_PREDICTIONS === null)
    out.push("NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID");
  if (PARSED_TREASURY === null) out.push("NEXT_PUBLIC_PLATFORM_TREASURY");
  if (PARSED_ADMIN === null) out.push("NEXT_PUBLIC_PREDICTION_ADMIN");
  return out;
}

/** Side discriminator values used by `sigma-predictions.buy/sell`. */
export const SIDE_YES = 0;
export const SIDE_NO = 1;

/* ── PDA derivation ──────────────────────────────────────────── */

/** Derive the `Market` PDA for a sigma launch. Seeds = ["market", mint].
 *  Returns [pda, bump] so callers that need to pass the bump back
 *  into program state (rare — usually the program reads it from
 *  the stored Market account) can do so. */
export function deriveSigmaMarket(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the vault TOKEN ACCOUNT PDA — the SPL token account holding
 *  the launch's full minted supply. Seeds = ["vault", mint]. (Curve
 *  SOL lives as lamports on the Market PDA, not here.) */
export function deriveSigmaVault(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the vault AUTHORITY PDA — the signer over the vault token
 *  account. Seeds = ["vault", mint, "auth"]. */
export function deriveSigmaVaultAuthority(
  mint: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), mint.toBuffer(), Buffer.from("auth")],
    SIGMA_PROGRAM_ID
  );
}

/** ["quote", mint] — the market's QuoteConfig sibling PDA.
 *
 *  Passed to `buy` and `sell` as an EXISTENCE probe: the program reads only
 *  whether it is empty. A market with one is quote-denominated and the v1
 *  lamport path must refuse it, so this address is always sent — it is a valid
 *  address whether or not an account lives at it. */
export function deriveSigmaQuoteConfig(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("quote"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the global Config PDA. Seeds = ["config"]. */
export function deriveSigmaConfig(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the per-user PRESALE_FIXED Contribution PDA.
 *  Seeds = ["contribution", market, user]. */
export function deriveSigmaContribution(
  market: PublicKey,
  user: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("contribution"), market.toBuffer(), user.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the Big Red vault PDA — the SystemAccount that receives the
 *  redirected creator fee slice on a Big-Red-enabled launch. Seeds =
 *  ["bigred", mint] (BIG_RED_SEED in programs/sigma-launchpad/src/constants.rs). */
export function deriveBigRedVault(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bigred"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the Big Red STATE PDA — the sibling account holding the fork's Big
 *  Red config and one-shot latch. Seeds = ["bigred_state", mint]
 *  (BIG_RED_STATE_SEED in the fork's constants.rs).
 *
 *  ⚠️ THESE FOUR VALUES USED TO BE FIELDS ON `Market`, and that was an
 *  account-layout break: it took Market from 190 bytes to 202 while the fork is
 *  designed to deploy at the MAIN launchpad's program id, where 198-byte
 *  Markets already exist. Anchor deserializes the exact struct, so those markets
 *  would have failed AccountDidNotDeserialize on every instruction. As a sibling
 *  PDA, Market's layout is byte-identical between the two programs and the break
 *  cannot be expressed. See docs/market-layout-migration.md. */
export function deriveBigRedState(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bigred_state"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the LaunchReferral PDA — the launch's referral partner.
 *  Seeds = ["referral", mint] (REFERRAL_SEED in the launchpad's constants.rs,
 *  docs/TOKEN_CONTRACTS_SPEC.md §1.6).
 *
 *  THE ACCOUNT'S EXISTENCE IS THE FLAG. There is no `referralWallet` field on
 *  `Market` — its 190-byte layout is read by live markets and marketDecode.ts
 *  — so "this launch has a partner" is exactly "this PDA exists", the same
 *  shape BigRedState and QuoteConfig use. No account means the creator keeps
 *  their whole leg, which is why a trade that omits these accounts is correct
 *  rather than merely tolerated. */
export function deriveLaunchReferral(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("referral"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** ["split", mint] — the launch's LaunchSplit (SPLIT_SEED, pivot §6.2): the
 *  team wallet and the three whole-bps shares, written ONCE by
 *  create_launch_split in the same transaction as the mint, with no setter.
 *  Both venues read it from the remaining accounts (the launchpad by
 *  deserialisation, the DEX by offset under this id). Absent ⇒ a LEGACY
 *  market, which trades exactly as before the pivot. */
export function deriveLaunchSplit(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("split"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** ["creator_handoff", mint] — the launchpad's CreatorHandoff (HANDOFF_SEED,
 *  fee sharing): written ONCE by `hand_over_creator_fees`, with no setter and
 *  no close. From the moment it exists the market's WHOLE creator leg — the
 *  team, dev and holders cuts together — is paid to `recipient`'s fee vault
 *  (the fee-sharing program's config for the mint) instead of being split.
 *  `migrate` names it as a required account whether or not it exists; a
 *  handed-over market's buy and sell carry it in the remaining accounts. */
export function deriveCreatorHandoff(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("creator_handoff"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** ["fee_vault", recipient]: a fee recipient's lamport vault (FEE_VAULT_SEED,
 *  review 2026-11-01). Since the review fix wave the launchpad no longer
 *  credits fee legs (creator / dev, team, legacy referral partner) to the
 *  recipient's wallet. It credits this system-owned PDA, which the recipient
 *  drains with `claim_fee_vault`. The program finds the vault BY KEY in the
 *  remaining accounts (`find_fee_vault`, writable, system-owned, data-empty)
 *  and refuses a trade that owes the leg without it (FeeVaultMissing, 6103).
 *
 *  VENUE MATTERS: the launchpad derives it under ITS id
 *  (programs/sigma-launchpad/src/lib.rs `fee_vault_address`) and the DEX under
 *  the DEX id (programs/sigma-dex/src/lib.rs `dex_fee_vault_address`). The
 *  same recipient therefore has TWO vaults; pass the DEX id for a swap. */
export function deriveFeeVault(
  recipient: PublicKey,
  programId: PublicKey = SIGMA_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("fee_vault"), recipient.toBuffer()],
    programId
  );
}

/** The writable remaining-account entry for one recipient's fee vault. */
export function feeVaultMeta(
  recipient: PublicKey,
  programId: PublicKey = SIGMA_PROGRAM_ID
): AccountMeta {
  return { pubkey: deriveFeeVault(recipient, programId)[0], isSigner: false, isWritable: true };
}

/* ── The marketing bolt-on's PDAs — launchpad-owned since the pivot (§6.2) ──
 * sigma_marketing is retired: the vault and the ledger live beside the market
 * under THIS program id, and the claim row's seed is "mclaim" (not the old
 * program's "claim"). The paper-hands row is sigma-gold's (gold/pda.ts). */

/** ["allocation", mint] — the MarketingAllocation ledger (178 bytes). Its
 *  existence says "this coin launched with a marketing allocation". */
export function deriveMarketingAllocation(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("allocation"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** ["marketing_vault", mint] — the Token-2022 vault holding `reserved`,
 *  authority = the MARKET PDA (one signer for the Gold CPIs and the vault
 *  moves). The create mints straight into it. */
export function deriveMarketingVault(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("marketing_vault"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** ["mclaim", allocation, claimant] — one wallet's cumulative claim (81
 *  bytes). Takes the ALLOCATION address, not the mint, matching the seeds. */
export function deriveMarketingClaim(allocation: PublicKey, claimant: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("mclaim"), allocation.toBuffer(), claimant.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** ["marketing_authority"] — the one wallet that may publish snapshots, set
 *  once by the launchpad Config.authority (set_marketing_authority). */
export function deriveMarketingAuthority(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("marketing_authority")], SIGMA_PROGRAM_ID);
}

/** ["mgate", allocation] — the allocation's Open ↔ Whitelist switch (58
 *  bytes, 2026-10-17). Absent ⇔ open, version 0. Takes the ALLOCATION, as the
 *  claim row's derivation does. */
export function deriveMarketingGate(allocation: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("mgate"), allocation.toBuffer()], SIGMA_PROGRAM_ID);
}

/** ["mmember", allocation, wallet] — one wallet's standing on the founder's
 *  list (82 bytes). Absent ⇔ cleared. */
export function deriveMarketingMember(allocation: PublicKey, wallet: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("mmember"), allocation.toBuffer(), wallet.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the prediction-market PDA. The market_id is a freshly
 *  generated 32-byte seed (any keypair pubkey works) so admin can
 *  create multiple markets without colliding. */
export function derivePredictionMarket(marketId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("prediction"), marketId.toBuffer()],
    SIGMA_PREDICTIONS_PROGRAM_ID
  );
}

/** Derive the per-user, per-market Position PDA used by
 *  sigma-predictions. Stores yes_balance + no_balance for that user
 *  on that market. */
export function derivePosition(
  market: PublicKey,
  owner: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), owner.toBuffer()],
    SIGMA_PREDICTIONS_PROGRAM_ID
  );
}

/* ── Anchor wire format ──────────────────────────────────────── */

/** Compute the 8-byte instruction discriminator Anchor expects on
 *  the wire: SHA-256("global:<instruction_name>")[..8].
 *
 *  We compute discriminators lazily (once per name, cached) so we
 *  don't ship a static map that drifts from the on-chain program
 *  when an instruction is renamed. Caller passes the same snake_case
 *  name as the Rust `#[anchor_instruction]` declaration. */
const discriminatorCache = new Map<string, Uint8Array>();

export function instructionDiscriminator(name: string): Uint8Array {
  const cached = discriminatorCache.get(name);
  if (cached) return cached;
  // Use the Web Crypto API in the browser; Node's createHash for SSR.
  // We synchronously hash via a tiny inline SHA-256 if neither is
  // available — but in practice this only runs in the browser hook
  // (where SubtleCrypto exists) or in API routes (Node 18+).
  const result = sha256(`global:${name}`).slice(0, 8);
  discriminatorCache.set(name, result);
  return result;
}

/** Compute the 8-byte account discriminator Anchor stamps at the
 *  start of every persisted account: SHA-256("account:<Name>")[..8].
 *  The indexer worker uses this to identify Market/Position accounts
 *  by their first 8 bytes without an Anchor IDL parser. */
const accountDiscriminatorCache = new Map<string, Uint8Array>();

export function accountDiscriminator(name: string): Uint8Array {
  const cached = accountDiscriminatorCache.get(name);
  if (cached) return cached;
  const result = sha256(`account:${name}`).slice(0, 8);
  accountDiscriminatorCache.set(name, result);
  return result;
}

/** Compute the 8-byte event discriminator Anchor prefixes onto every
 *  `emit!`-ed event payload: SHA-256("event:<Name>")[..8]. Distinct
 *  namespace from accounts — an event and an account with the same
 *  name hash to different discriminators. Caller passes the same
 *  PascalCase name as the Rust `#[event]` struct. */
const eventDiscriminatorCache = new Map<string, Uint8Array>();

export function eventDiscriminator(name: string): Uint8Array {
  const cached = eventDiscriminatorCache.get(name);
  if (cached) return cached;
  const result = sha256(`event:${name}`).slice(0, 8);
  eventDiscriminatorCache.set(name, result);
  return result;
}

/* ── Borsh primitives ────────────────────────────────────────── */
//
// We hand-roll the encoding for sigma's tiny instruction set rather
// than pulling `@coral-xyz/borsh` (which itself depends on
// `@coral-xyz/anchor`). Every encoder writes little-endian, which
// is what Anchor's borsh emits.

/** Encode a `u64` as 8 little-endian bytes. Accepts `number | bigint`
 *  — `number` works fine up to Number.MAX_SAFE_INTEGER (~9e15), which
 *  covers every SOL lamport amount we'll ever need (max supply *
 *  decimals < 10^15 for any reasonable token). bigint for SPL token
 *  amounts at 6 decimals on 1B supply == 10^15 — also safe. */
export function encodeU64(value: number | bigint): Uint8Array {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  // setBigUint64 is the only safe way to handle the full u64 range.
  view.setBigUint64(0, BigInt(value), true /* little-endian */);
  return buf;
}

export function encodeU8(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff);
}

/** Encode a `u16` as 2 little-endian bytes (`marketing_bps` on
 *  create_launch_marketing). Refuses anything outside 0..65535 rather than
 *  truncating: a silently wrapped bps would pass the client's range check
 *  and reach the program as a different number. */
export function encodeU16(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new Error(`u16 out of range: ${value}`);
  }
  const buf = new Uint8Array(2);
  new DataView(buf.buffer).setUint16(0, value, true);
  return buf;
}

/** Encode a `u32` as 4 little-endian bytes (borsh Vec length prefix). */
export function encodeU32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, value >>> 0, true);
  return buf;
}

/** Borsh `Vec<[u8; 32]>` — u32 LE element count + raw 32-byte items.
 *  Throws when an element isn't exactly 32 bytes so a malformed merkle
 *  proof never silently corrupts the instruction data. */
export function encodeProofVec(proof: Uint8Array[]): Uint8Array {
  for (const node of proof) {
    if (node.length !== 32) {
      throw new Error(
        `merkle proof node must be 32 bytes, got ${node.length}`
      );
    }
  }
  return concatBytes(encodeU32(proof.length), ...proof);
}

/** Concat multiple Uint8Arrays into one contiguous buffer. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/* ── sigma_launchpad instruction builders ────────────────────── */
//
// Each builder returns a complete TransactionInstruction — account
// metas in the EXACT order of the program's #[derive(Accounts)]
// context structs (programs/sigma-launchpad/src/lib.rs), data =
// 8-byte discriminator + borsh-encoded args.
//
// The discriminators are copied VERBATIM from the canonical IDL,
// target/idl/sigma_launchpad.json (instructions[].discriminator).
// Each is verified equal to sha256("global:<snake_name>")[..8] —
// Anchor's standard scheme — so the bytes can be cross-checked.

const IX_CREATE_LAUNCH_DISCRIMINATOR = Uint8Array.from([
  239, 223, 255, 134, 39, 121, 127, 62,
]);
const IX_BUY_DISCRIMINATOR = Uint8Array.from([
  102, 6, 61, 18, 1, 218, 235, 234,
]);
const IX_SELL_DISCRIMINATOR = Uint8Array.from([
  51, 230, 133, 164, 1, 127, 131, 173,
]);
const IX_CLAIM_PRESALE_DISCRIMINATOR = Uint8Array.from([
  82, 240, 122, 5, 109, 66, 86, 190,
]);
// create_launch_marketing is RETIRED (MarketingRetiredUseSplit, 6090): the
// allocation rides create_launch_split's optional accounts now, on the same
// composite hook as every launch. No client builds it.

/** LaunchMode enum bytes (state.rs / IDL types.LaunchMode). */
export const LAUNCH_MODE_FAIR_LAUNCH = 0;
export const LAUNCH_MODE_PRESALE_FIXED = 1;
export const LAUNCH_MODE_PRESALE_WHITELIST = 2;

/** All-zero whitelist root — what `create_launch` expects for
 *  non-whitelist modes (the program zeroes it anyway for those). */
export const ZERO_WHITELIST_ROOT: Uint8Array = new Uint8Array(32);

/** MAX_LAUNCH_DELAY_SECONDS (constants.rs). The program refuses anything
 *  above this with `DelayTooLong`, and the bound is lifted twice over from
 *  the same product decision: /api/launchpad/metadata rejects
 *  launchTimerHours outside 0..24, and EVM's MAX_LAUNCH_DELAY is 24 hours. */
export const MAX_LAUNCH_DELAY_SECONDS = 86_400;

/** sigma_launchpad::create_launch(mode: LaunchMode, whitelist_root: [u8;32],
 *  delay_seconds: u32).
 *  NOTE: `mint` and `creator` are both SIGNERS — the transaction must be
 *  partial-signed with the fresh mint Keypair before the wallet signs. */
export function buildCreateLaunchInstruction(args: {
  mint: PublicKey;
  creator: PublicKey;
  /** LAUNCH_MODE_* byte. */
  mode: number;
  /** 32 raw bytes; ZERO_WHITELIST_ROOT for non-whitelist launches. */
  whitelistRoot: Uint8Array;
  /** ⚠️ REQUIRED, AND NOT OPTIONAL-WITH-A-ZERO-DEFAULT ON PURPOSE.
   *
   *  `delay_seconds` was appended to `create_launch` and this builder was not
   *  moved, so it emitted 41 bytes of instruction data against a program that
   *  wanted 45: disc(8) + mode(1) + root(32) vs + u32(4). Anchor deserialises
   *  args with borsh `try_from_slice`, which needs the EXACT arg bytes, so
   *  every launch from the web client failed on chain — the same shape as the
   *  Big Red slot regression that verify-client-ordinals was written for, one
   *  dimension across. That gate compared ACCOUNTS and never ARGS; it does
   *  both now (§ARGS).
   *
   *  A default of 0 would have compiled every call site silently and made the
   *  creator's launch timer a no-op on Solana while the UI still offered it.
   *  Required means the compiler names every site that has to decide. */
  delaySeconds: number;
  /** Token program that will OWN the newly created mint — TOKEN_PROGRAM_ID
   *  (legacy, the default) or TOKEN_2022_PROGRAM_ID. This is the single switch
   *  that makes a launch a Token-2022 launch. */
  tokenProgram?: PublicKey;
}): TransactionInstruction {
  if (args.whitelistRoot.length !== 32) {
    throw new Error(
      `whitelist_root must be 32 bytes, got ${args.whitelistRoot.length}`
    );
  }
  // Refused HERE as well as on chain. The program's `DelayTooLong` costs a
  // signature and a round trip to say the same thing, and a non-integer would
  // be silently truncated by encodeU32 rather than rejected.
  if (
    !Number.isInteger(args.delaySeconds) ||
    args.delaySeconds < 0 ||
    args.delaySeconds > MAX_LAUNCH_DELAY_SECONDS
  ) {
    throw new Error(
      `delaySeconds must be an integer in 0..${MAX_LAUNCH_DELAY_SECONDS}, got ${args.delaySeconds}`
    );
  }
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: args.mint, isSigner: true, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: args.creator, isSigner: true, isWritable: true },
      // CreateLaunch initialises the ["bigred_state", mint] sibling here,
      // immediately after `creator` — ordinal 6 of 10. Anchor matches
      // positionally, and this slot is REQUIRED by the deployed program, so it
      // is unconditional. It was behind LAUNCHPAD_BIGRED, which was never
      // turned on after Phase C deployed the merged binary; see the top of file.
      {
        pubkey: deriveBigRedState(args.mint)[0],
        isSigner: false,
        isWritable: true,
      },
      // ⚠️ THIS SLOT DECIDES WHICH PROGRAM OWNS THE NEW MINT. `create_launch`
      // inits the mint with `mint::decimals` and no extension clauses, so
      // whatever is passed here becomes its owner — this is the single switch
      // that would make a launch a Token-2022 launch. Default legacy.
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        IX_CREATE_LAUNCH_DISCRIMINATOR,
        encodeU8(args.mode),
        args.whitelistRoot,
        // u32 LE, matching `delay_seconds: u32` in create_launch's signature.
        encodeU32(args.delaySeconds)
      )
    ),
  });
}

/** The mint the client creates for a marketing launch must carry exactly
 *  this, or the program refuses it as MarketingMintNotFresh. The trailing
 *  marker is what verify:token-decimals classifies on — a docblock alone
 *  leaves the const unclassified and the gate red. */
export const LAUNCH_TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

/** The optional `big_red_vault` account slot for buy/sell on the Big Red V2
 *  fork, in the exact ordinal position the fork's `#[derive(Accounts)]`
 *  expects (buy: after `contribution`; sell: after `creator`).
 *
 *  ⚠️ ORDINALS MOVED on the 1.30%-split rewrite: both contexts gained a
 *  `creator` account immediately after `treasury`. verify-client-ordinals.ts
 *  now pins every slot in this file against the built IDL, so a repeat of that
 *  move fails `verify:all` instead of failing on chain.
 *
 *  ALWAYS returns two keys. It used to return [] when the flag was off, for a
 *  program that no longer exists; see the note at the top of this file.
 *
 *  Returns:
 *    • [ Some(PDA, writable), state ] — this launch has Big Red enabled: the
 *      real ["bigred", mint] vault the handler credits the redirected creator
 *      slice into.
 *    • [ None (program-id), state ]   — Big Red disabled (every launch until a
 *      creator turns it on): Anchor encodes an absent optional account as the
 *      program id itself.
 *
 *  A false negative (None for an actually-enabled launch) fails the tx cleanly
 *  with `BigRedVaultMissing` rather than losing funds. */
function bigRedVaultKeys(
  mint: PublicKey,
  bigRedEnabled: boolean | undefined
): { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] {
  const [state] = deriveBigRedState(mint);
  // ⚠️ TWO SLOTS NOW, IN THIS ORDER: the OPTIONAL vault, then the REQUIRED
  // state. The fork declares big_red_state immediately after big_red_vault, and
  // Anchor matches positionally.
  //
  // big_red_state is NOT optional, deliberately. It decides whether the
  // creator's fee slice goes to their buyback vault or their wallet, and an
  // optional account can be omitted by any caller — which would make that a
  // trader's choice. create_launch creates it for every launch, Big Red on or
  // off, so it always exists to be passed.
  const stateKey = { pubkey: state, isSigner: false, isWritable: true };
  if (bigRedEnabled) {
    const [vault] = deriveBigRedVault(mint);
    return [{ pubkey: vault, isSigner: false, isWritable: true }, stateKey];
  }
  return [{ pubkey: SIGMA_PROGRAM_ID, isSigner: false, isWritable: false }, stateKey];
}

/** A buy's or sell's keys for a HANDED-OVER market (fee sharing). `keys` is
 *  the list the builder assembled for an ordinary market; with no handoff it
 *  is returned untouched, so every market that was never handed over goes out
 *  byte for byte as before.
 *
 *  Handed over (`BigRedState.buyback_bps` is the sentinel), the program pays
 *  the WHOLE creator leg to the launchpad's ["fee_vault", handoff.recipient]
 *  and decides that before the split arm and the legacy arm, so:
 *    • APPENDED: the ["creator_handoff", mint] record, read-only (the program
 *      finds it by content, `find_creator_handoff`), and the recipient's fee
 *      vault, writable (`find_fee_vault`) — without both the trade is refused
 *      (HandoffAccountsMissing, 6119 / FeeVaultMissing, 6103);
 *    • DROPPED: the creator's own fee vault — always the list's last key — and
 *      the team's, which no arm of a handed-over trade credits. Sending them
 *      would be harmless; leaving them out keeps a handed-over trade the same
 *      size as the trade it replaces, or one key larger.
 *  KEPT: the split record and the Gold pair. `find_gold_route` and the
 *  SplitMissing check run before the handed-over arm, the mint's hook needs
 *  the Gold accounts on every transfer regardless of who is paid, and the
 *  handed-over arm reads the Golden Hour off that same Gold route: inside
 *  the hour it waives the whole creator leg (founder, 2026-11-15). */
function withCreatorHandoff(
  args: {
    mint: PublicKey;
    creator: PublicKey;
    split?: LaunchSplitSnapshot | null;
    handoff?: CreatorHandoffSnapshot | null;
  },
  keys: AccountMeta[]
): AccountMeta[] {
  if (!args.handoff) return keys;
  const dropped = new Set<string>([deriveFeeVault(args.creator)[0].toBase58()]);
  if (args.split && args.split.teamBps > 0) {
    dropped.add(deriveFeeVault(args.split.teamWallet)[0].toBase58());
  }
  // Filtering the whole list cannot move a named slot: none of them is a
  // ["fee_vault", …] PDA (the named `creator` is the wallet itself), so only
  // remaining accounts ever match.
  return [
    ...keys.filter((k) => !dropped.has(k.pubkey.toBase58())),
    { pubkey: deriveCreatorHandoff(args.mint)[0], isSigner: false, isWritable: false },
    feeVaultMeta(args.handoff.recipient),
  ];
}

/** sigma_launchpad::buy(sol_in: u64, min_tokens_out: u64, proof: Vec<[u8;32]>).
 *  Curve buy (FairLaunch / PresaleWhitelist) or fixed-raise contribution
 *  (PresaleFixed). `proof` is only consumed for PresaleWhitelist — pass
 *  [] for the other modes. `treasury` must equal Config.platform_treasury
 *  (the program enforces the address). */
export function buildBuyInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  /** User's token ATA for `mint`. `buy` creates it idempotently on chain
   *  before the tokens move, so no separate create-ATA instruction is needed. */
  userToken: PublicKey;
  treasury: PublicKey;
  /** The launch creator, which MUST equal `Market.creator` — the program pins
   *  it with an `address =` constraint, so a wrong value fails the tx rather
   *  than misrouting the 0.50% creator leg. Read it off the market snapshot
   *  (`fetchMarket().creator`), never from user input. */
  creator: PublicKey;
  solIn: bigint;
  minTokensOut: bigint;
  proof?: Uint8Array[];
  /** Token program that owns `mint` — TOKEN_PROGRAM_ID (legacy, the default)
   *  or TOKEN_2022_PROGRAM_ID. Read it off the mint account's owner; never
   *  guess. See LEGACY_TOKEN_PROGRAM_ID above. */
  tokenProgram?: PublicKey;
  /** Does THIS launch have Big Red enabled? When true a writable
   *  ["bigred", mint] vault is passed; when false the optional slot is encoded
   *  as the program id (Anchor's "None"). Defaults to disabled. */
  bigRedEnabled?: boolean;
  /** This launch's referral partner (spec §1.6), from `readLaunchReferral` —
   *  never from user input, and never from a database row: the account the
   *  program pays is the one the chain stores, so the client reads the chain.
   *  Omitted/null sends no referral accounts, which is how the creator keeps
   *  their whole leg. */
  referralWallet?: PublicKey | null;
  /** This launch's fee split (pivot §6.2), from `readLaunchSplit` — the
   *  chain, never a database row. Present ⇒ `launchSplitKeys` rides as
   *  remaining accounts (the ["split", mint] record, the team wallet when
   *  the team has a share, the Gold config + vault the hooked mint needs) and
   *  the program routes three cuts by ratio. Omitted/null ⇒ a LEGACY market:
   *  the referral keys above are the whole tail, exactly as before. A split
   *  market traded WITHOUT these is refused (TeamWalletMissing /
   *  GoldAccountsMissing) before any lamport moves — the split is locked and
   *  cannot be routed around. */
  split?: LaunchSplitSnapshot | null;
  /** This market's creator handoff (fee sharing), from `readCreatorLegRoute`
   *  — the chain, read fresh per trade. Present ⇒ the market's whole creator
   *  leg goes to the sharing config: `withCreatorHandoff` appends the
   *  ["creator_handoff", mint] record and the recipient's fee vault, and
   *  drops the creator's and the team's vaults, which a handed-over trade
   *  never credits. Omitted/null ⇒ every key exactly as before. A handed-over
   *  market traded WITHOUT them is refused (HandoffAccountsMissing, 6119)
   *  before any lamport moves. Inside the mint's Golden Hour (read by the
   *  program off the Gold pair the split already sends — nothing more is
   *  passed for it) the whole leg is not charged to the buyer at all. */
  handoff?: CreatorHandoffSnapshot | null;
}): TransactionInstruction {
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  const [contribution] = deriveSigmaContribution(market, args.user);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: withCreatorHandoff(args, [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.treasury, isSigner: false, isWritable: true },
      { pubkey: args.creator, isSigner: false, isWritable: true },
      { pubkey: contribution, isSigner: false, isWritable: true },
      ...bigRedVaultKeys(args.mint, args.bigRedEnabled),
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      // ── TOKEN-2022 MINT SLOT, APPENDED LAST ──────────────────────────────
      // Optional on chain. The program falls back to the unchecked legacy
      // transfer when it is absent, but ONLY for a legacy SPL mint — a
      // Token-2022 mint with no mint account returns MintAccountRequired.
      // Emitting it is what puts this client on `transfer_checked`. It goes
      // after every pre-existing account, so the ordinals above are unmoved.
      { pubkey: args.mint, isSigner: false, isWritable: false },
      // ── QUOTE-CONFIG PROBE, APPENDED LAST ────────────────────────────────
      // REQUIRED on chain, existence-only. A market with a QuoteConfig is
      // quote-denominated: `buy` would credit LAMPORTS to counters the curve
      // reads as quote base units, so the program refuses with
      // QuoteMarketUseV2. Always emitted — the PDA is a valid address whether
      // or not an account exists there, and omitting it is precisely the
      // bypass the gate exists to prevent.
      { pubkey: deriveSigmaQuoteConfig(args.mint)[0], isSigner: false, isWritable: false },
      // ── ATA PROGRAM, APPENDED LAST (named) ────────────────────────────────
      // REQUIRED on chain: `buy` creates `user_token` (the buyer's ATA)
      // idempotently right before the tokens move, so a first buy needs no
      // separate create-ATA instruction. Read-only; loaded from the shared
      // lookup table on a v0 send. After quote_config: no ordinal moves.
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      // ── THE LAUNCH REFERRAL, AS REMAINING ACCOUNTS (spec §1.6) ───────────
      // Two entries or none; the program finds them by content, not position,
      // so they sit after every named slot and before whatever a hooked mint
      // appends at send time. `buy` is the lamport path by construction (a
      // quote market is refused with QuoteMarketUseV2 by the probe above), so
      // the destination is the partner's ["fee_vault", partner] PDA (review
      // 2026-11-01; the program no longer credits the wallet itself).
      ...launchReferralKeys(args.mint, args.referralWallet),
      // ── THE FEE SPLIT, AS REMAINING ACCOUNTS (pivot §6.2) ─────────────
      // Found by content like the referral (find_launch_split, then the team
      // wallet by key and the Gold route by key). Appended AFTER the referral
      // pair so neither shifts the other; nothing on a legacy market.
      ...(args.split ? launchSplitKeys(args.mint, args.split) : []),
      // ── THE CREATOR'S FEE VAULT (review 2026-11-01) ─────────────────────
      // The creator / dev leg is credited to ["fee_vault", market.creator]
      // under this program id, never to the creator's wallet, and the
      // program refuses a trade that owes the leg without it
      // (FeeVaultMissing, 6103). Always sent, writable: a market where the
      // leg is redirected (Big Red) or routed elsewhere (legacy Gold) simply
      // leaves it untouched, and sending it unconditionally means a stale
      // `bigRedEnabled` read can never strand a trade.
      feeVaultMeta(args.creator),
    ]),
    data: Buffer.from(
      concatBytes(
        IX_BUY_DISCRIMINATOR,
        encodeU64(args.solIn),
        encodeU64(args.minTokensOut),
        encodeProofVec(args.proof ?? [])
      )
    ),
  });
}

/** sigma_launchpad::sell(tokens_in: u64, min_sol_out: u64). */
export function buildSellInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  treasury: PublicKey;
  /** See buildBuyInstruction — pinned to `Market.creator` on chain. */
  creator: PublicKey;
  tokensIn: bigint;
  minSolOut: bigint;
  /** Token program that owns `mint` — TOKEN_PROGRAM_ID (legacy, the default)
   *  or TOKEN_2022_PROGRAM_ID. Read it off the mint account's owner; never
   *  guess. See LEGACY_TOKEN_PROGRAM_ID above. */
  tokenProgram?: PublicKey;
  /** Big Red V2 fork only — see buildBuyInstruction. Defaults to disabled. */
  bigRedEnabled?: boolean;
  /** This launch's referral partner (spec §1.6) — see buildBuyInstruction. */
  referralWallet?: PublicKey | null;
  /** This launch's fee split (pivot §6.2) — see buildBuyInstruction. On a
   *  sell the holders cut is waived back to the seller inside the hour. */
  split?: LaunchSplitSnapshot | null;
  /** This market's creator handoff (fee sharing) — see buildBuyInstruction.
   *  On a sell the curve pays the whole leg to the config's vault — except
   *  inside the mint's Golden Hour (a handed-over market whose Gold config
   *  carries an hour, 0–23), where the WHOLE leg is returned to the seller
   *  and the config receives nothing. A market with no hour never waives. */
  handoff?: CreatorHandoffSnapshot | null;
}): TransactionInstruction {
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: withCreatorHandoff(args, [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.treasury, isSigner: false, isWritable: true },
      { pubkey: args.creator, isSigner: false, isWritable: true },
      ...bigRedVaultKeys(args.mint, args.bigRedEnabled),
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      // ── TOKEN-2022 MINT SLOT, APPENDED LAST ──────────────────────────────
      // Optional on chain. The program falls back to the unchecked legacy
      // transfer when it is absent, but ONLY for a legacy SPL mint — a
      // Token-2022 mint with no mint account returns MintAccountRequired.
      // Emitting it is what puts this client on `transfer_checked`. It goes
      // after every pre-existing account, so the ordinals above are unmoved.
      { pubkey: args.mint, isSigner: false, isWritable: false },
      // ── QUOTE-CONFIG PROBE, APPENDED LAST ────────────────────────────────
      // See buildBuyInstruction. `sell` is the symmetric hole: it pays out
      // LAMPORTS against `real_sol_reserves`, which a quote market counts in
      // pair-asset base units. Required, existence-only, always emitted.
      { pubkey: deriveSigmaQuoteConfig(args.mint)[0], isSigner: false, isWritable: false },
      // The launch referral — see buildBuyInstruction. Same two entries, same
      // lamport destination: `sell` is the SOL path for the same reason.
      ...launchReferralKeys(args.mint, args.referralWallet),
      // The fee split — see buildBuyInstruction. Same tail, after the referral.
      ...(args.split ? launchSplitKeys(args.mint, args.split) : []),
      // The creator's fee vault — see buildBuyInstruction. On a sell the
      // one-time rent top-up of a fresh vault comes out of the seller's
      // proceeds (FeeVaultTopUpExceedsProceeds, 6112, if they cannot cover it).
      feeVaultMeta(args.creator),
    ]),
    data: Buffer.from(
      concatBytes(
        IX_SELL_DISCRIMINATOR,
        encodeU64(args.tokensIn),
        encodeU64(args.minSolOut)
      )
    ),
  });
}

/** sigma_launchpad::claim_presale() — PRESALE_FIXED contributor claims
 *  pro-rata tokens after graduation. No args. */
export function buildClaimPresaleInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  /** Token program that owns `mint` — TOKEN_PROGRAM_ID (legacy, the default)
   *  or TOKEN_2022_PROGRAM_ID. Read it off the mint account's owner; never
   *  guess. See LEGACY_TOKEN_PROGRAM_ID above. */
  tokenProgram?: PublicKey;
}): TransactionInstruction {
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  const [contribution] = deriveSigmaContribution(market, args.user);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: contribution, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      // ── TOKEN-2022 MINT SLOT, APPENDED LAST ──────────────────────────────
      // Optional on chain. The program falls back to the unchecked legacy
      // transfer when it is absent, but ONLY for a legacy SPL mint — a
      // Token-2022 mint with no mint account returns MintAccountRequired.
      // Emitting it is what puts this client on `transfer_checked`. It goes
      // after every pre-existing account, so the ordinals above are unmoved.
      { pubkey: args.mint, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(IX_CLAIM_PRESALE_DISCRIMINATOR),
  });
}

/* ── Review 2026-11-01 instructions (no UI yet; builders for tests/scripts) ──
 * sha256("global:<name>")[..8], checked against programs/sigma-launchpad by
 * scripts/verify-ix-accounts.ts. */
const IX_CLAIM_FEE_VAULT_DISCRIMINATOR = Uint8Array.from([52, 126, 35, 115, 252, 208, 154, 237]);
const IX_REFUND_PRESALE_DISCRIMINATOR = Uint8Array.from([70, 192, 242, 198, 106, 202, 142, 48]);
const IX_CLOSE_CONTRIBUTION_DISCRIMINATOR = Uint8Array.from([212, 162, 137, 29, 10, 95, 186, 129]);

/** claim_fee_vault() — the recipient (signer) drains their ["fee_vault",
 *  recipient] PDA down to its rent floor (FeeVaultEmpty, 6104, when there is
 *  nothing above it). `programId` picks the venue: the launchpad (default)
 *  or the DEX id, whose ClaimFeeVault struct is identical. */
export function buildClaimFeeVaultInstruction(args: {
  recipient: PublicKey;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = args.programId ?? SIGMA_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: args.recipient, isSigner: true, isWritable: true },
      { pubkey: deriveFeeVault(args.recipient, programId)[0], isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(IX_CLAIM_FEE_VAULT_DISCRIMINATOR),
  });
}

/** refund_presale() — a PRESALE_FIXED contributor takes their lamports back
 *  after the deadline when the target was missed (PresaleNotRefundable, 6107,
 *  otherwise). Closes the contribution row to the user. */
export function buildRefundPresaleInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
}): TransactionInstruction {
  const [market] = deriveSigmaMarket(args.mint);
  const [contribution] = deriveSigmaContribution(market, args.user);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: contribution, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
    ],
    data: Buffer.from(IX_REFUND_PRESALE_DISCRIMINATOR),
  });
}

/** close_contribution() — reclaim the rent of a spent contribution row
 *  (amount 0 or claimed; ContributionNotClosable, 6108, otherwise). The
 *  market is read-only here. */
export function buildCloseContributionInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
}): TransactionInstruction {
  const [market] = deriveSigmaMarket(args.mint);
  const [contribution] = deriveSigmaContribution(market, args.user);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: market, isSigner: false, isWritable: false },
      { pubkey: contribution, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
    ],
    data: Buffer.from(IX_CLOSE_CONTRIBUTION_DISCRIMINATOR),
  });
}

/* ── The launch referral (spec §1.6) ──────────────────────────────────────────
 *
 * At creation the creator may delegate 10 bps of their OWN 50-bps leg to one
 * partner wallet for the life of the bonding curve. Three pieces live here:
 *
 *   1. `buildSetLaunchReferralInstruction` — the creator-signed one-shot that
 *      creates ["referral", mint]. The launch pipeline sends it right after
 *      the create confirms, beside configure_big_red.
 *   2. `readLaunchReferral` — one cached chain read per market, so a trade
 *      path can know whether to pass the accounts.
 *   3. `launchReferralKeys` — the two REMAINING accounts buy/sell append.
 *
 * ⚠️ REMAINING ACCOUNTS, NOT NAMED SLOTS, AND THAT IS NOT A STYLE CHOICE.
 * All four trade instructions are live on devnet and the launchpad builds
 * WITHOUT anchor's `allow-missing-optionals`, so a trailing Option<T> returns
 * AccountNotEnoughKeys rather than Ok(None) on a short account slice — an
 * appended Option slot would break every deployed caller on its next trade
 * (spec §10a, the failure Gold hit). The program therefore finds both accounts
 * BY CONTENT in `remaining_accounts` (find_launch_referral in lib.rs):
 * owner + discriminator + the stored `mint` matching `market.mint`, then the
 * destination by key (SOL) or by mint+authority (quote). Order among the
 * remaining accounts is irrelevant, so these go last — after the Token-2022
 * hook rows a hooked mint appends — and every existing builder's ordinals are
 * untouched, which is what keeps the IDL-parity gate green.
 *
 * ⚠️ BOTH OR NEITHER. Passing the PDA without the destination fails the trade
 * with ReferralWalletMismatch, deliberately: that is the shape a caller would
 * use to hand over the config and quietly keep the partner's slice. Passing
 * neither is a legitimate trade in which the creator takes the whole leg.
 */

// set_launch_referral — target/idl/sigma_launchpad.json, and equal to
// sha256("global:set_launch_referral")[..8] like every discriminator above.
const IX_SET_LAUNCH_REFERRAL_DISCRIMINATOR = Uint8Array.from([
  130, 134, 27, 183, 140, 177, 241, 74,
]);

/** `account:LaunchReferral` — the 8 bytes the runtime stamps on the PDA.
 *  Verbatim from the IDL's accounts[] entry; `accountDiscriminator` computes
 *  the same value, and the decoder below compares against this constant so a
 *  foreign account cannot be read as a referral. */
const LAUNCH_REFERRAL_ACCOUNT_DISCRIMINATOR = Uint8Array.from([
  121, 190, 190, 159, 32, 172, 203, 153,
]);

/** LaunchReferral's exact size: 8 discriminator + 32 mint + 32 wallet + 1 bump. */
export const LAUNCH_REFERRAL_ACCOUNT_SIZE = 73;

/** `sigma_launchpad::set_launch_referral(wallet: Pubkey)` — creator-signed,
 *  ONE SHOT (the program uses `init`, so a second call fails in the runtime on
 *  the account already existing; there is no setter and no close).
 *
 *  Refusals, before any of this matters to a user: `SelfReferral` when
 *  `wallet` is the creator, `ReferralWalletMismatch` when it is the all-zero
 *  pubkey. The BADGE rule — who may be named — is a product rule enforced by
 *  GET /api/launchpad/referral/check and re-checked by the metadata route; a
 *  program cannot read a Sigma profile, and this instruction is honest about
 *  storing whatever wallet it is handed. */
export function buildSetLaunchReferralInstruction(args: {
  mint: PublicKey;
  /** Must equal `Market.creator` — the program's `has_one = creator`, so a
   *  wrong value fails the tx rather than delegating someone else's cut. */
  creator: PublicKey;
  /** The partner. On a SOL market the lamport destination itself; on a quote
   *  market the AUTHORITY of the token account the slice is paid into (an ATA
   *  is derivable from its owner, not the reverse). */
  wallet: PublicKey;
}): TransactionInstruction {
  const [market] = deriveSigmaMarket(args.mint);
  const [launchReferral] = deriveLaunchReferral(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: market, isSigner: false, isWritable: false },
      { pubkey: launchReferral, isSigner: false, isWritable: true },
      { pubkey: args.creator, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(IX_SET_LAUNCH_REFERRAL_DISCRIMINATOR, args.wallet.toBytes())
    ),
  });
}

/** A decoded LaunchReferral. `mint` is redundant with the seed and kept
 *  because the program re-checks it against `market.mint` on the trade path —
 *  so this decoder checks it too rather than trusting the address. */
export interface LaunchReferralSnapshot {
  mint: PublicKey;
  wallet: PublicKey;
  bump: number;
}

/** Decode a LaunchReferral account, or null when the bytes are not one
 *  (wrong length, wrong discriminator). Null is never "no partner" — that is
 *  the ABSENCE of the account; see readLaunchReferral. */
export function decodeLaunchReferralAccount(
  data: Uint8Array
): LaunchReferralSnapshot | null {
  if (data.length < LAUNCH_REFERRAL_ACCOUNT_SIZE) return null;
  for (let i = 0; i < 8; i++) {
    if (data[i] !== LAUNCH_REFERRAL_ACCOUNT_DISCRIMINATOR[i]) return null;
  }
  return {
    mint: new PublicKey(data.slice(8, 40)),
    wallet: new PublicKey(data.slice(40, 72)),
    bump: data[72],
  };
}

/* The per-market cache behind readLaunchReferral.
 *
 * ASYMMETRIC TTLs, AND THE ASYMMETRY IS THE POINT. A partner is one-shot and
 * immutable once set — no instruction can change or clear it — so a POSITIVE
 * answer is a permanent fact and is cached for the session. A NEGATIVE answer
 * is only "not yet": the set transaction is a SECOND transaction sent moments
 * after the launch, so a market read during that window has no partner and
 * will have one shortly. Caching that forever would mean a trade built on a
 * stale miss omits the accounts — the creator keeps the slice and the partner
 * is silently never paid, with nothing failing to signal it. A short TTL keeps
 * the miss cheap and self-correcting. */
const LAUNCH_REFERRAL_MISS_TTL_MS = 30_000;
const launchReferralCache = new Map<
  string,
  { wallet: PublicKey | null; fetchedAt: number }
>();

/** The launch's referral partner, or null when it has none. ONE chain read per
 *  market (see the cache note above), so every trade path can ask.
 *
 *  ⚠️ AN RPC FAILURE ANSWERS `null` AND IS NOT CACHED. The honest answer is
 *  "could not tell", and the two candidate behaviours are: send the trade
 *  without the accounts (the partner misses that trade's 10 bps, which stays
 *  with the creator the partner was delegated by) or refuse to trade at all.
 *  Blocking every buy on a launch because one read failed is far worse for
 *  everyone including the partner, and the trader pays the same 1.30% either
 *  way. Not cached so the next trade asks again rather than inheriting it. */
export async function readLaunchReferral(
  connection: Connection,
  mint: PublicKey
): Promise<PublicKey | null> {
  const key = mint.toBase58();
  const hit = launchReferralCache.get(key);
  if (hit && (hit.wallet !== null || Date.now() - hit.fetchedAt < LAUNCH_REFERRAL_MISS_TTL_MS)) {
    return hit.wallet;
  }
  const [pda] = deriveLaunchReferral(mint);
  let wallet: PublicKey | null = null;
  try {
    const account = await connection.getAccountInfo(pda, "confirmed");
    if (account) {
      const decoded = decodeLaunchReferralAccount(account.data);
      // The stored mint must be this market's. A mismatch cannot happen for a
      // correctly seeded PDA, and is exactly what the program refuses, so it
      // reads as "no partner" here rather than as a wallet to pay.
      if (decoded && decoded.mint.equals(mint)) wallet = decoded.wallet;
    }
  } catch {
    return null;
  }
  launchReferralCache.set(key, { wallet, fetchedAt: Date.now() });
  return wallet;
}

/** The two remaining accounts a referred trade appends: the config PDA and the
 *  partner's destination. Empty when the launch has no partner — BOTH OR
 *  NEITHER, never one (see the section note).
 *
 *  `quote` names the pair market's quote mint and token program; passing it
 *  switches the destination from the partner's own address to their token
 *  account of that mint. The launchpad checks that account by mint + authority
 *  (not by re-deriving an ATA), matching its own `creator_quote` constraints,
 *  so the canonical ATA is what this derives and a non-canonical one the
 *  partner owns would also be accepted. */
export function launchReferralKeys(
  mint: PublicKey,
  referralWallet: PublicKey | null | undefined,
  quote?: { quoteMint: PublicKey; quoteTokenProgram: PublicKey },
  /** Which program's ["fee_vault", partner] PDA is the lamport destination:
   *  the launchpad (default) for buy/sell, the DEX id for a swap. Ignored on
   *  a quote market, where the destination is the partner's token account. */
  feeVaultProgramId: PublicKey = SIGMA_PROGRAM_ID
): AccountMeta[] {
  if (!referralWallet) return [];
  const [pda] = deriveLaunchReferral(mint);
  // The destination MUST be writable — it is credited. The config is only
  // read, so it stays readonly: a trade never writes it. On the lamport path
  // it is the partner's FEE VAULT (review 2026-11-01): the program refuses a
  // partner leg aimed at the wallet itself (ReferralWalletMismatch on the
  // launchpad; the DEX folds the leg back to the creator).
  const destination = quote
    ? getAssociatedTokenAddressSync(
        quote.quoteMint,
        referralWallet,
        true,
        quote.quoteTokenProgram
      )
    : deriveFeeVault(referralWallet, feeVaultProgramId)[0];
  return [META(pda, false), META(destination, true)];
}

/* ── The fee split — the creator leg divided at creation (pivot §6.2) ─────────
 *
 * Since 2026-10-11 every new launch divides its creator leg (50 bps on
 * Solana) across three destinations the creator fixes ONCE, at creation, in
 * whole bps summing to the leg: the TEAM wallet (the partner — the referral
 * system became this), the DEV (the creator), and HOLDERS (paid through the
 * Gold vault, waived inside the creator's Golden Hour). Locked: no setter, no
 * admin key. Four pieces live here:
 *
 *   1. `buildCreateLaunchSplitInstruction` — create_launch_split, the ONE
 *      create for every new launch: the CreateLaunchGold wire plus the
 *      ["split", mint] record and the two OPTIONAL marketing accounts (the
 *      allocation + its vault, Anchor None when marketing_bps == 0). The mint
 *      is created client-side in the same transaction with the sigma-gold
 *      TransferHook (useSigma.createSplitLaunch) — every launch is hooked.
 *   2. `readLaunchSplit` — one cached chain read per market (the referral's
 *      asymmetric TTLs), so a trade path knows whether to pass the keys.
 *   3. `launchSplitKeys` — the REMAINING accounts buy/sell (and the DEX
 *      swap) append on a split market.
 *   4. `decodeLaunchSplitAccount` — the 79-byte layout at the contract's
 *      offsets, which the DEX reads by the same offsets.
 *
 * ⚠️ REMAINING ACCOUNTS, NOT NAMED SLOTS — the launch referral's reason, one
 * section up: every trading instruction's account list is wire. The program
 * finds the record BY CONTENT (owner + discriminator + stored mint + the
 * address re-derived from the stored bump → SplitConfigMismatch on a posing
 * account), the team wallet by key (TeamWalletMissing when team_bps > 0 and
 * it is absent — O2: the split cannot be routed around), and the Gold route
 * by key (GoldAccountsMissing). Order among the remaining accounts is
 * irrelevant, so these go after the referral pair, before the hook rows.
 *
 * NO split ⇒ a LEGACY market: the program takes the pre-pivot path (the
 * fixed 10-bps LaunchReferral slice, the Gold whole-leg route, Big Red, the
 * creator) and this client sends exactly what it sent before.
 */

/** `account:LaunchSplit` — sha256("account:LaunchSplit")[..8], verbatim from
 *  the IDL and the contract (§6.2); the decoder compares against it so a
 *  foreign account cannot be read as a split. */
const LAUNCH_SPLIT_ACCOUNT_DISCRIMINATOR = Uint8Array.from([22, 202, 94, 61, 172, 64, 92, 193]);

/** LaunchSplit's exact size: 8 disc + 32 mint + 32 team_wallet + 2 + 2 + 2 + 1 bump. */
export const LAUNCH_SPLIT_ACCOUNT_SIZE = 79;
/** Field offsets INCLUDING the discriminator — the contract's (§6.2) and the
 *  DEX's (programs/sigma-dex/src/constants.rs). */
export const LAUNCH_SPLIT_OFFSETS = {
  mint: 8,
  teamWallet: 40,
  teamBps: 72,
  devBps: 74,
  holdersBps: 76,
  bump: 78,
} as const;
/** The denominator of every ratio on Solana — CREATOR_FEE_BPS. */
export const SPLIT_LEG_BPS = SPLIT_LEG_BPS_SOLANA;

/** A decoded LaunchSplit. `teamWallet` is PublicKey.default when team_bps is
 *  0 (the program stores whatever it was handed; the create refuses a share
 *  without a wallet, never the reverse). */
export interface LaunchSplitSnapshot {
  mint: PublicKey;
  teamWallet: PublicKey;
  teamBps: number;
  devBps: number;
  holdersBps: number;
  bump: number;
}

/** Decode a LaunchSplit account, or null when the bytes are not one (wrong
 *  length, wrong discriminator, or three figures that do not make a leg — a
 *  record the program could never have written). Null is never "no split" —
 *  that is the ABSENCE of the account; see readLaunchSplit. */
export function decodeLaunchSplitAccount(data: Uint8Array): LaunchSplitSnapshot | null {
  if (data.length < LAUNCH_SPLIT_ACCOUNT_SIZE) return null;
  for (let i = 0; i < 8; i++) {
    if (data[i] !== LAUNCH_SPLIT_ACCOUNT_DISCRIMINATOR[i]) return null;
  }
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const o = LAUNCH_SPLIT_OFFSETS;
  const teamBps = b.readUInt16LE(o.teamBps);
  const devBps = b.readUInt16LE(o.devBps);
  const holdersBps = b.readUInt16LE(o.holdersBps);
  if (teamBps + devBps + holdersBps !== SPLIT_LEG_BPS) return null;
  return {
    mint: new PublicKey(b.subarray(o.mint, o.mint + 32)),
    teamWallet: new PublicKey(b.subarray(o.teamWallet, o.teamWallet + 32)),
    teamBps,
    devBps,
    holdersBps,
    bump: b[o.bump]!,
  };
}

/* The per-market cache behind readLaunchSplit — the launch referral's
 * asymmetric TTLs, for the same reason. A POSITIVE answer is permanent: the
 * record is written once, in the same transaction as the mint, and nothing
 * writes or closes it. A NEGATIVE answer is almost always permanent too (a
 * legacy market never gains a split), but a read against a node that has not
 * yet seen the launch slot would miss, and a trade built on a cached miss
 * would omit the keys — refused on chain, not misrouted (O2), but refused.
 * A short TTL keeps the miss cheap and self-correcting. */
const LAUNCH_SPLIT_MISS_TTL_MS = 30_000;
const launchSplitCache = new Map<string, { split: LaunchSplitSnapshot | null; fetchedAt: number }>();

/** The launch's fee split, or null when it has none (a LEGACY market). ONE
 *  chain read per market (see the cache note), so every trade path can ask.
 *
 *  ⚠️ AN RPC FAILURE ANSWERS `null` AND IS NOT CACHED — the referral's rule,
 *  with one difference in consequence: on a split market a trade sent
 *  without the keys is REFUSED by the program (TeamWalletMissing /
 *  GoldAccountsMissing), never misrouted, so the trader loses a retry and
 *  nobody loses money. Not cached so the next trade asks again. */
export async function readLaunchSplit(
  connection: Connection,
  mint: PublicKey
): Promise<LaunchSplitSnapshot | null> {
  const key = mint.toBase58();
  const hit = launchSplitCache.get(key);
  if (hit && (hit.split !== null || Date.now() - hit.fetchedAt < LAUNCH_SPLIT_MISS_TTL_MS)) {
    return hit.split;
  }
  const [pda] = deriveLaunchSplit(mint);
  let split: LaunchSplitSnapshot | null = null;
  try {
    const account = await connection.getAccountInfo(pda, "confirmed");
    if (account && account.owner.equals(SIGMA_PROGRAM_ID)) {
      const decoded = decodeLaunchSplitAccount(account.data);
      // The stored mint must be this market's — the program's own check.
      if (decoded && decoded.mint.equals(mint)) split = decoded;
    }
  } catch {
    return null;
  }
  launchSplitCache.set(key, { split, fetchedAt: Date.now() });
  return split;
}

/** The remaining accounts a trade on a SPLIT market appends, in this order:
 *    • the ["split", mint] record, read-only (the program only reads it);
 *    • the team wallet's DESTINATION, writable, iff `teamBps > 0` — the
 *      team's ["fee_vault", team] PDA on a SOL market (under the launchpad id
 *      for buy/sell, the DEX id for a swap), or its token account of
 *      the quote mint on a pair market (`quote` names that mint and token
 *      program; the launchpad checks it by mint + authority, as it does the
 *      referral's);
 *    • the Gold config and vault, writable — every split mint carries the
 *      composite hook, so the hook needs them on every transfer and the
 *      launchpad routes the holders cut through them (`find_gold_route`);
 *      with `holdersBps == 0` the route is simply unused.
 *  Never doubled: appendGoldHookAccounts merges a key already present, so a
 *  path that appends both lists carries each account once. The Gold pair is
 *  omitted when the Gold program is unconfigured — such a deployment cannot
 *  move a hooked mint at all, and requireKnownHook says so before the prompt. */
export function launchSplitKeys(
  mint: PublicKey,
  split: LaunchSplitSnapshot,
  quote?: { quoteMint: PublicKey; quoteTokenProgram: PublicKey },
  /** Which program's ["fee_vault", team] PDA receives the team leg on a SOL
   *  market: the launchpad (default) for buy/sell, the DEX id for a swap or a
   *  Big Red fire (its inner swaps are the DEX's). */
  feeVaultProgramId: PublicKey = SIGMA_PROGRAM_ID
): AccountMeta[] {
  const keys: AccountMeta[] = [META(deriveLaunchSplit(mint)[0], false)];
  if (split.teamBps > 0) {
    // Lamport path: the team's ["fee_vault", team] PDA (review 2026-11-01),
    // REQUIRED by both venues when the team has a share (FeeVaultMissing).
    const destination = quote
      ? getAssociatedTokenAddressSync(quote.quoteMint, split.teamWallet, true, quote.quoteTokenProgram)
      : deriveFeeVault(split.teamWallet, feeVaultProgramId)[0];
    keys.push(META(destination, true));
  }
  if (isGoldProgramConfigured()) {
    keys.push(META(goldConfigPda(mint), true), META(goldVaultPda(mint), true));
  }
  return keys;
}

// create_launch_split — target/idl/sigma_launchpad.json, verbatim (the gate
// compares these eight bytes against the IDL; a pasted constant can be
// pasted wrong, and InstructionFallbackNotFound names none of this).
const IX_CREATE_LAUNCH_SPLIT_DISCRIMINATOR = Uint8Array.from([147, 136, 33, 198, 139, 84, 125, 52]);
// create_launch_split_v2 — the same accounts and ten args, then the
// pre-launch marketing mode byte (2026-10-17). Verbatim from the IDL.
const IX_CREATE_LAUNCH_SPLIT_V2_DISCRIMINATOR = Uint8Array.from([117, 36, 42, 177, 238, 149, 147, 190]);

/** Named accounts of create_launch_split, in IDL order (two of them optional). */
export const CREATE_LAUNCH_SPLIT_ACCOUNT_COUNT = 17;
/** disc 8 + mode u8 + root [u8;32] + delay u32 + hour u8 + team_wallet pubkey
 *  + team u16 + dev u16 + holders u16 + marketing_bps u16 + window u32. */
export const CREATE_LAUNCH_SPLIT_DATA_BYTES = 8 + 1 + 32 + 4 + 1 + 32 + 2 + 2 + 2 + 2 + 4;
/** create_launch_split_v2: v1's 90 bytes + `marketing_mode: u8`. */
export const CREATE_LAUNCH_SPLIT_V2_DATA_BYTES = CREATE_LAUNCH_SPLIT_DATA_BYTES + 1;
// create_launch_split_v3 (t35u) — v2's eleven args and accounts, but the
// PROGRAM creates the hooked Token-2022 mint (create_v2 style), so the mint
// SIGNS this instruction and the Rent sysvar is gone. sha256("global:
// create_launch_split_v3")[..8].
const IX_CREATE_LAUNCH_SPLIT_V3_DISCRIMINATOR = Uint8Array.from([78, 146, 57, 173, 178, 67, 64, 195]);
/** create_launch_split_v3: v2's accounts minus the Rent sysvar. */
export const CREATE_LAUNCH_SPLIT_V3_ACCOUNT_COUNT = 16;
/** create_launch_split_v3: v2's 91 bytes — the mode byte is ALWAYS sent (0 farmed, 1 curated). */
export const CREATE_LAUNCH_SPLIT_V3_DATA_BYTES = CREATE_LAUNCH_SPLIT_V2_DATA_BYTES;

export interface CreateLaunchSplitInstructionArgs {
  mint: PublicKey;
  creator: PublicKey;
  /** LAUNCH_MODE_* byte. PresaleFixed is refused when holders or marketing > 0. */
  mode: number;
  /** 32 raw bytes; ZERO_WHITELIST_ROOT for non-whitelist launches. */
  whitelistRoot: Uint8Array;
  /** Launch timer in seconds, 0..MAX_LAUNCH_DELAY_SECONDS. */
  delaySeconds: number;
  /** 0..23 when holdersBps > 0; NO_GOLD_HOUR (255) when holdersBps == 0. */
  hourUtc: number;
  /** The partner. REQUIRED (and not the creator) when teamBps > 0; null
   *  otherwise — encoded as the all-zero pubkey. */
  teamWallet: PublicKey | null;
  teamBps: number;
  devBps: number;
  holdersBps: number;
  /** 0 = no allocation; else 100..2000 in steps of 100 (whole percents). */
  marketingBps: number;
  /** 86_400..=1_814_400 when marketingBps > 0; ignored (sent as 0) otherwise. */
  marketingWindowSeconds: number;
  /** Pre-launch marketing's mode (default OPEN). OPEN and WHITELIST are the
   *  farmed allocation and keep v1's 90-byte wire; CURATED is
   *  `create_launch_split_v2` with marketing_mode 1 (threshold 0, cap
   *  10,000), refused without an allocation (MARKETING_MODE). */
  marketingMode?: MarketingMode;
  /** True when the market will be quoted in a pair asset: a holders share is
   *  refused (SplitHoldersOnQuoteMarket, O6). The create itself takes no
   *  quote mint; init_quote_config follows and re-refuses. */
  pairMarket?: boolean;
}

/** sigma_launchpad::create_launch_split(mode, whitelist_root, delay_seconds,
 *  hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps,
 *  marketing_window_seconds) — 90 data bytes. THE one create. With
 *  `marketingMode: "CURATED"` it is create_launch_split_v2 instead: the same
 *  seventeen accounts and ten args, then marketing_mode 1 — 91 bytes. The
 *  farmed modes stay on v1 so a farmed launch's wire is the deployed one.
 *
 *  ⚠️ THE MINT IS NOT A SIGNER HERE, UNLIKE create_launch. The program does
 *  not `init` the mint: it must already exist as a Token-2022 mint carrying
 *  EXACTLY the sigma-gold TransferHook extension (authority None) with
 *  `market` as its mint authority, created by the client three instructions
 *  earlier in the SAME transaction — see useSigma.createSplitLaunch. The
 *  program checks the mint is fresh and hooked by the right program
 *  (SplitMintNotFresh / SplitMintExtensions), CPIs sigma_gold::initialize
 *  with the hour (the composite validation list is written there), writes
 *  the split, inits the allocation + vault and mints `reserved` into it when
 *  marketing_bps > 0, mints the curve's supply and revokes the authority.
 *
 *  ⚠️ THE TWO MARKETING SLOTS ARE ANCHOR OPTIONALS: the program id in their
 *  place when marketing_bps == 0, the real PDAs (writable, `init`) when it is
 *  not. verify-client-ordinals §2f′ pins both branches by CONTENT.
 *
 *  Every refusal the program makes on its arguments is made HERE first, by
 *  the same rule the form and the routes apply (validateLaunchSplit): a bad
 *  sum, a share without a wallet (or the creator's own), a wrong hour, a
 *  holders share on a pair market, a fixed raise with something to reflect,
 *  a marketing figure outside the slider or the window — before a signature. */
export function buildCreateLaunchSplitInstruction(args: CreateLaunchSplitInstructionArgs): TransactionInstruction {
  const { keys, argBytes, curated } = prepareCreateLaunchSplit(args);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys,
    data: Buffer.from(
      concatBytes(
        curated ? IX_CREATE_LAUNCH_SPLIT_V2_DISCRIMINATOR : IX_CREATE_LAUNCH_SPLIT_DISCRIMINATOR,
        argBytes,
        // v2 only: the mode byte (1 = founder-curated). Never sent on v1 — an
        // extra byte there would be ignored by Anchor's dispatch and the
        // allocation silently farmed.
        curated ? encodeU8(MARKETING_MODE_CURATED) : new Uint8Array(0)
      )
    ),
  });
}

/** The split create's shared preparation — the input rule, the Gold gate,
 *  the seventeen CreateLaunchSplit accounts in IDL order and the ten
 *  arguments' 82 bytes (everything after the discriminator, before the v2
 *  mode byte). Factored out so create_launch_zerocap, which is "the split
 *  create plus four accounts", builds from the SAME list and the SAME bytes
 *  rather than a copy that could drift; the v1/v2 builder above is unchanged
 *  on the wire (verify-client-ordinals pins it by content). */
function prepareCreateLaunchSplit(args: CreateLaunchSplitInstructionArgs): {
  keys: AccountMeta[];
  argBytes: Uint8Array;
  curated: boolean;
  marketing: { bps: number; windowSeconds: number } | null;
} {
  if (args.whitelistRoot.length !== 32) {
    throw new Error(`whitelist_root must be 32 bytes, got ${args.whitelistRoot.length}`);
  }
  if (
    !Number.isInteger(args.delaySeconds) ||
    args.delaySeconds < 0 ||
    args.delaySeconds > MAX_LAUNCH_DELAY_SECONDS
  ) {
    throw new Error(
      `delaySeconds must be an integer in 0..${MAX_LAUNCH_DELAY_SECONDS}, got ${args.delaySeconds}`
    );
  }
  const marketingMode: MarketingMode = args.marketingMode ?? "OPEN";
  const curated = marketingMode === "CURATED";
  const marketing = args.marketingBps > 0 ? { bps: args.marketingBps, windowSeconds: args.marketingWindowSeconds } : null;
  // "chain" scope: the hashtag and the slices are not create arguments, so
  // the builder is handed neither; a curated request with no allocation is
  // still refused here (MARKETING_MODE — the program's MarketingModeInvalid).
  const refusal = validateLaunchSplit({
    chain: "solana",
    split: { teamBps: args.teamBps, devBps: args.devBps, holdersBps: args.holdersBps },
    teamWallet: args.teamWallet ? args.teamWallet.toBase58() : null,
    creatorWallet: args.creator.toBase58(),
    hourUtc: args.hourUtc,
    pairMarket: !!args.pairMarket,
    presaleFixed: args.mode === LAUNCH_MODE_PRESALE_FIXED,
    marketing:
      marketing || curated
        ? { bps: args.marketingBps, windowSeconds: args.marketingWindowSeconds, mode: marketingMode, hashtag: null, slices: null }
        : null,
    scope: "chain",
  });
  if (refusal) throw new Error(`${refusal.code}: ${refusal.message}`);
  // The Gold program id is named as an account and seeds three PDAs. A
  // sentinel would hand Anchor the System Program as `Program<SigmaGold>`
  // and fail after the wallet prompt.
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  const teamWallet = args.teamWallet ?? PublicKey.default;
  const keys: AccountMeta[] = [
    // 0-6: the create_launch prefix, one difference — the mint does not sign.
    { pubkey: config, isSigner: false, isWritable: true },
    { pubkey: market, isSigner: false, isWritable: true },
    { pubkey: args.mint, isSigner: false, isWritable: true },
    { pubkey: vaultToken, isSigner: false, isWritable: true },
    { pubkey: vault, isSigner: false, isWritable: false },
    { pubkey: args.creator, isSigner: true, isWritable: true },
    { pubkey: deriveBigRedState(args.mint)[0], isSigner: false, isWritable: true },
    // 7-9: the Gold program's PDAs, derived under ITS id — all created by
    // the initialize CPI (rent from `creator`), so all writable.
    { pubkey: goldConfigPda(args.mint), isSigner: false, isWritable: true },
    { pubkey: goldVaultPda(args.mint), isSigner: false, isWritable: true },
    { pubkey: goldExtraAccountMetasPda(args.mint), isSigner: false, isWritable: true },
    // 10: the split record, `init` here and never written again.
    { pubkey: deriveLaunchSplit(args.mint)[0], isSigner: false, isWritable: true },
    // 11-12: the marketing allocation and its vault — Anchor Optionals.
    marketing ? META(deriveMarketingAllocation(args.mint)[0], true) : META(SIGMA_PROGRAM_ID, false),
    marketing ? META(deriveMarketingVault(args.mint)[0], true) : META(SIGMA_PROGRAM_ID, false),
    // 13: the program the handler CPIs, pinned by address on chain.
    { pubkey: goldProgramId(), isSigner: false, isWritable: false },
    // 14-16: Token-2022 (the only program a hooked mint can live under).
    { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
  ];
  const argBytes = concatBytes(
    encodeU8(args.mode),
    args.whitelistRoot,
    encodeU32(args.delaySeconds),
    encodeU8(args.hourUtc),
    teamWallet.toBytes(),
    encodeU16(args.teamBps),
    encodeU16(args.devBps),
    encodeU16(args.holdersBps),
    encodeU16(marketing ? marketing.bps : 0),
    encodeU32(marketing ? marketing.windowSeconds : 0)
  );
  return { keys, argBytes, curated, marketing };
}

/* ── Zero Capital — create_launch_zerocap and the grant's claim ──────────────
 *
 * docs/zero-capital-launch-2026-11-06.md §8 "FINALIZED", §8.1. A Zero Capital
 * launch is the Gold Standard create plus one extra mint-to: on top of the
 * curve's billion the launchpad mints exactly 3% of the FINAL supply —
 * 30,927,835.05… tokens (founder change 3) — into a vault owned by
 * sigma-zerocap, and the creator claims it once the curve's FDV has HELD the
 * unlock stamped into the grant for the stamped window (≈ $30K; the chain's
 * figure is lamports from ZeroCapConfig; founder change 2: an `arm` starts
 * the window, a `challenge` resets it on a dip). No SOL up front, no opening
 * buy: the creator is paid in tokens. Curve math, fee split, hook and DEX
 * admission are untouched — a Zero Capital market IS a split market.
 *
 * ON THE WIRE the create is create_launch_split_v2's seventeen accounts and
 * eleven arguments — ALWAYS the v2 shape, marketing_mode included (0 farmed /
 * 1 curated), because the new instruction has one wire, not two — then four
 * appended accounts: zerocap_config (read), zerocap_grant (writable, created
 * by the record_grant CPI), zerocap_vault (writable, created by the same CPI),
 * zerocap_program, and a fifth — the native-SOL quote lock at ["quote_vault",
 * mint] (writable, `init` by the launchpad), which keeps the market
 * lamport-denominated for life. The grant size is NOT an argument: it is the
 * program's constant, so there is nothing to tune and nothing to mis-send.
 *
 * The claim is sigma_zerocap::claim(): the creator signs, the program reads
 * the launchpad's Market by offset, and the vault → creator transfer is a
 * hooked transfer_checked whose extras ride as REMAINING accounts — the Gold
 * composite list for (source owner = the grant PDA, destination owner = the
 * creator), exactly the derivation the marketing claim appends.
 */

/** sha256("global:create_launch_zerocap")[..8]. Computed here rather than
 *  pasted: the instruction is not in a deployed IDL yet, and
 *  verify-client-ordinals compares the builder's bytes against the IDL once
 *  the program append lands. */
const IX_CREATE_LAUNCH_ZEROCAP_DISCRIMINATOR = instructionDiscriminator("create_launch_zerocap");
/** sha256("global:claim")[..8] on sigma_zerocap — [62, 198, 214, 193, 213, 159, 108, 210]. */
const IX_ZEROCAP_CLAIM_DISCRIMINATOR = instructionDiscriminator("claim");
/** sha256("global:arm")[..8] on sigma_zerocap — [230, 51, 249, 116, 166, 65, 21, 70],
 *  pinned by the program's unit test alongside the event discriminators. */
const IX_ZEROCAP_ARM_DISCRIMINATOR = instructionDiscriminator("arm");
/** sha256("global:challenge")[..8] on sigma_zerocap — [16, 107, 14, 39, 244, 150, 81, 187]. */
const IX_ZEROCAP_CHALLENGE_DISCRIMINATOR = instructionDiscriminator("challenge");

/** create_launch_zerocap: CreateLaunchSplit's 17 + the four Zero Capital
 *  slots + the native-SOL quote lock (slot 21, see the builder). */
export const CREATE_LAUNCH_ZEROCAP_ACCOUNT_COUNT = CREATE_LAUNCH_SPLIT_ACCOUNT_COUNT + 5;

/** ["quote_vault", mint] on the launchpad — the address `init_quote_config`
 *  must `init` its quote vault at. `create_launch_zerocap` (like the Bagwork
 *  create) creates a `NativeQuoteLock` there, so the instruction can never
 *  re-denominate a Zero Capital market: the grant's unlock is a LAMPORT
 *  figure, and a quote-denominated `virtual_sol` would be compared against
 *  it in another asset's units. */
export function deriveZerocapQuoteLock(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("quote_vault"), mint.toBuffer()], SIGMA_PROGRAM_ID)[0];
}
/** The same address under its general name. Three instructions leave a
 *  `NativeQuoteLock` at ["quote_vault", mint]: the Bagwork create, the Zero
 *  Capital create, and `hand_over_creator_fees` (fee sharing — the config
 *  holds SOL only, so the market must stay on SOL). `init_quote_config`'s own
 *  account list is deployed and frozen; occupying the account it must `init`
 *  is how each of them closes it. */
export function deriveNativeQuoteLock(mint: PublicKey): PublicKey {
  return deriveZerocapQuoteLock(mint);
}
/** `NativeQuoteLock { mint, bump }` under its discriminator: 8 + 32 + 1. */
export const NATIVE_QUOTE_LOCK_ACCOUNT_SIZE = 41;
/** Always the v2 data shape: 91 bytes. */
export const CREATE_LAUNCH_ZEROCAP_DATA_BYTES = CREATE_LAUNCH_SPLIT_V2_DATA_BYTES;

/** sigma_launchpad::create_launch_zerocap(<the eleven args of
 *  create_launch_split_v2>) — the SAME arguments as the split builder (one
 *  input type, one input rule), the SAME seventeen accounts in the SAME order,
 *  then zerocap_config · zerocap_grant · zerocap_vault · zerocap_program ·
 *  quote_lock.
 *
 *  ⚠️ THE MINT IS NOT A SIGNER, as for the split create: the client creates it
 *  three instructions earlier in the same transaction with exactly the
 *  sigma-gold TransferHook and `market` as its mint authority
 *  (useSigma.createZerocapLaunch). The program runs the split create's checks
 *  and body, and between the LaunchSplit write and the curve mint CPIs
 *  sigma_zerocap::record_grant (market PDA signing, creator paying), which
 *  creates the grant row and the vault; it then mints the grant into that
 *  vault before revoking the mint authority. Supply after: 1.03e9 tokens
 *  (plus any marketing allocation), fixed forever.
 *
 *  Refuses here, before any signature, what the split builder refuses, plus
 *  ZEROCAP_NOT_CONFIGURED when the program id is unset — a sentinel would
 *  hand Anchor the System Program as `Program<SigmaZerocap>`. */
export function buildCreateLaunchZerocapInstruction(args: CreateLaunchSplitInstructionArgs): TransactionInstruction {
  if (!isZerocapProgramConfigured()) throw new ZerocapProgramNotConfiguredError();
  const { keys, argBytes, curated } = prepareCreateLaunchSplit(args);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      ...keys,
      // 17: the unlock threshold the CPI stamps into the grant — read only.
      META(zerocapConfigPda(), false),
      // 18-19: created by the record_grant CPI (rent from `creator`), then
      // the vault is minted into — both writable.
      META(zerocapGrantPda(args.mint), true),
      META(zerocapVaultPda(args.mint), true),
      // 20: the program the handler CPIs, pinned by address on chain.
      META(zerocapProgramId(), false),
      // 21: the native-SOL quote lock, `init` by the launchpad (rent from
      // `creator`) — writable. Squats the address init_quote_config needs.
      META(deriveZerocapQuoteLock(args.mint), true),
    ],
    data: Buffer.from(
      concatBytes(
        IX_CREATE_LAUNCH_ZEROCAP_DISCRIMINATOR,
        argBytes,
        // The eleventh argument, always present: the v2 mode byte.
        encodeU8(curated ? MARKETING_MODE_CURATED : MARKETING_MODE_FARMED)
      )
    ),
  });
}

/** sigma_launchpad::create_launch_split_v3 (t35u) — the create of the
 *  ATOMIC launch: the program `init`s the Token-2022 mint (TransferHook →
 *  sigma_gold, authority None; mint authority the market PDA), so the
 *  client sends NO createAccount / initializeTransferHook / initializeMint2.
 *  Built from the v1/v2 builder — same validation, same accounts in the same
 *  order — then: the mint signs (Anchor `init` without seeds needs the
 *  keypair), the Rent sysvar is dropped (the program has none), and the data
 *  is v2's: the v3 discriminator, the ten v1 args, the mode byte always
 *  (0 = farmed OPEN/WHITELIST, 1 = founder-curated). The caller must pass the
 *  mint keypair as an extra signer. */
export function buildCreateLaunchSplitV3Instruction(args: CreateLaunchSplitInstructionArgs): TransactionInstruction {
  const base = buildCreateLaunchSplitInstruction(args);
  const curated = (args.marketingMode ?? "OPEN") === "CURATED";
  const keys = base.keys
    .filter((k) => !k.pubkey.equals(SYSVAR_RENT_PUBKEY))
    .map((k) => (k.pubkey.equals(args.mint) ? { ...k, isSigner: true, isWritable: true } : k));
  if (keys.length !== CREATE_LAUNCH_SPLIT_V3_ACCOUNT_COUNT) {
    throw new Error(`create_launch_split_v3: expected ${CREATE_LAUNCH_SPLIT_V3_ACCOUNT_COUNT} accounts, built ${keys.length}`);
  }
  // v1/v2 data minus their discriminator (and v2's trailing mode byte).
  const argsBytes = base.data.subarray(8, CREATE_LAUNCH_SPLIT_DATA_BYTES);
  const data = Buffer.from(
    concatBytes(
      IX_CREATE_LAUNCH_SPLIT_V3_DISCRIMINATOR,
      argsBytes,
      encodeU8(curated ? MARKETING_MODE_CURATED : MARKETING_MODE_FARMED)
    )
  );
  if (data.length !== CREATE_LAUNCH_SPLIT_V3_DATA_BYTES) {
    throw new Error(`create_launch_split_v3: expected ${CREATE_LAUNCH_SPLIT_V3_DATA_BYTES} data bytes, built ${data.length}`);
  }
  return new TransactionInstruction({ programId: SIGMA_PROGRAM_ID, keys, data });
}

/** The hold's two permissionless instructions share one account list (the
 *  program's `Arm` struct): caller (signer, NOT writable — it pays nothing
 *  but the fee, and is named only so the arm or challenge is attributable)
 *  · grant (writable) · mint (read, for its supply) · market (the launchpad's,
 *  read by offset). Four slots, no args. */
function zerocapHoldKeys(caller: PublicKey, mint: PublicKey) {
  return [
    { pubkey: caller, isSigner: true, isWritable: false },
    META(zerocapGrantPda(mint), true),
    META(mint, false),
    META(deriveSigmaMarket(mint)[0], false),
  ];
}

/** sigma_zerocap::arm() — start the hold (founder change 2). Anyone may
 *  send it while the curve's FDV is at or above the grant's unlock and the
 *  market is Active; the program stamps `armed_at` from its Clock and the FDV
 *  it read. Refused with Locked (FDV below the unlock), AlreadyArmed,
 *  AlreadyClaimed or MarketNotActive — the card reads the grant and the
 *  market first and only offers the button when the chain would accept. */
export function buildZerocapArmInstruction(args: { caller: PublicKey; mint: PublicKey }): TransactionInstruction {
  if (!isZerocapProgramConfigured()) throw new ZerocapProgramNotConfiguredError();
  return new TransactionInstruction({
    programId: zerocapProgramId(),
    keys: zerocapHoldKeys(args.caller, args.mint),
    data: Buffer.from(IX_ZEROCAP_ARM_DISCRIMINATOR),
  });
}

/** sigma_zerocap::challenge() — reset an armed hold whose curve has fallen
 *  below the challenge level (the unlock less the grant's band). The crank's
 *  instruction (scripts/sigma-indexer.ts fires it off every launchpad trade
 *  on an armed mint); the app never sends it, but the builder lives beside
 *  the arm so the two wires are measured by the same gate. Refused with
 *  NotBelowUnlock, NotArmed, AlreadyClaimed or MarketNotActive, and a refusal
 *  writes nothing. */
export function buildZerocapChallengeInstruction(args: { caller: PublicKey; mint: PublicKey }): TransactionInstruction {
  if (!isZerocapProgramConfigured()) throw new ZerocapProgramNotConfiguredError();
  return new TransactionInstruction({
    programId: zerocapProgramId(),
    keys: zerocapHoldKeys(args.caller, args.mint),
    data: Buffer.from(IX_ZEROCAP_CHALLENGE_DISCRIMINATOR),
  });
}

/** sigma_zerocap::claim() — the creator takes the grant once it is liquid
 *  (the market's FDV ≥ the stamped unlock NOW and the window has elapsed
 *  since an un-challenged arm, or the market has graduated).
 *  Nine NAMED accounts in the program's order — creator (signer, payer of the
 *  ATA when it does not exist yet) · grant · mint · vault · creator_token ·
 *  market (the launchpad's, read by offset) · token_program (Token-2022) ·
 *  associated_token_program · system_program — and a bare discriminator.
 *
 *  ⚠️ HOOKED: the vault → creator_token transfer runs the composite Gold hook,
 *  so the caller MUST append `appendZerocapClaimHookAccounts` before sending
 *  (the marketing claim's shape: the builder emits the named list the IDL
 *  pins, the client layer appends the REMAINING accounts). Refused by the
 *  program with Locked / NotArmed / WindowNotElapsed / AlreadyClaimed /
 *  NotCreator; nothing here pre-empts
 *  those, because the dashboard reads the grant and the market first and
 *  shows the state. */
export function buildZerocapClaimInstruction(args: { mint: PublicKey; creator: PublicKey }): TransactionInstruction {
  if (!isZerocapProgramConfigured()) throw new ZerocapProgramNotConfiguredError();
  const creatorToken = getAssociatedTokenAddressSync(args.mint, args.creator, false, TOKEN_2022_PROGRAM_ID);
  return new TransactionInstruction({
    programId: zerocapProgramId(),
    keys: [
      { pubkey: args.creator, isSigner: true, isWritable: true },
      META(zerocapGrantPda(args.mint), true),
      META(args.mint, false),
      META(zerocapVaultPda(args.mint), true),
      META(creatorToken, true),
      META(deriveSigmaMarket(args.mint)[0], false),
      META(TOKEN_2022_PROGRAM_ID, false),
      META(ASSOCIATED_TOKEN_PROGRAM_ID, false),
      META(SystemProgram.programId, false),
    ],
    data: Buffer.from(IX_ZEROCAP_CLAIM_DISCRIMINATOR),
  });
}

/** The claim's REMAINING accounts: the composite hook's seven metas for the
 *  vault → creator_token transfer — source owner = the GRANT PDA (it has no
 *  holder row and no paper-hands row; the hook tolerates both absent, so the
 *  grant moves untracked and untaxed — the founder's call), destination owner
 *  = the creator. The same derivation the marketing claim appends
 *  (goldHookAccountMetas), so the on-chain resolver finds every account by
 *  key whatever order Token-2022 expects. Appends in place and returns `ix`. */
export function appendZerocapClaimHookAccounts(
  ix: TransactionInstruction,
  mint: PublicKey,
  creator: PublicKey
): TransactionInstruction {
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
  for (const meta of goldHookAccountMetas(mint, zerocapGrantPda(mint), creator)) {
    const existing = ix.keys.find((k) => k.pubkey.equals(meta.pubkey));
    if (existing) existing.isWritable = existing.isWritable || meta.isWritable;
    else ix.keys.push(meta);
  }
  return ix;
}

/* ── The marketing bolt-on, on the launchpad (pivot §6.2; Stream M) ─────────
 *
 * sigma_marketing is retired. The allocation ledger, its vault, the claim
 * rows and the snapshot authority are launchpad-owned PDAs now, and the five
 * instructions below are launchpad instructions; the paper-hands rule itself
 * runs inside the composite sigma-gold hook, which measures a claimant's
 * outflows against its ["ph", mint, wallet] row (gold/pda.ts). Account order
 * is the IDL's, pinned slot by slot by verify-client-ordinals.
 *
 * HOOKED TRANSFERS. `claim_marketing` ends in a transfer vault → claimant and
 * `pay_paper_hands_tax` in up to two transfers payer → team / payer → founder
 * (the holders' leg is BURNED, which no hook sees). Their extras travel as
 * REMAINING accounts after the named list — the composite list for each
 * (source owner, destination owner) pair, derived locally by
 * goldHookAccountMetas and appended by the client layer
 * (src/lib/marketing/client). The builders here emit the named list only.
 */

/** `account:MarketingAllocation` — [66, 95, 177, 36, 105, 45, 65, 157]. */
const MARKETING_ALLOCATION_DISCRIMINATOR = Uint8Array.from([66, 95, 177, 36, 105, 45, 65, 157]);
/** `account:MarketingClaim` — [35, 129, 154, 98, 226, 23, 90, 19]. */
const MARKETING_CLAIM_DISCRIMINATOR = Uint8Array.from([35, 129, 154, 98, 226, 23, 90, 19]);
/** `account:MarketingAuthority` — [164, 58, 212, 178, 197, 232, 9, 143]. */
const MARKETING_AUTHORITY_DISCRIMINATOR = Uint8Array.from([164, 58, 212, 178, 197, 232, 9, 143]);

/** MarketingAllocation is 178 bytes; FIELD ORDER IS THE WIRE (Stream M §2). */
export const MARKETING_ALLOCATION_ACCOUNT_SIZE = 178;
export const MARKETING_ALLOCATION_OFFSETS = {
  mint: 8, //               [32]
  founder: 40, //           [32]
  allocationBps: 72, //     u16
  reserved: 74, //          u64
  launchAt: 82, //          i64
  claimEnd: 90, //          i64
  windowSeconds: 98, //     u32
  walletCapBps: 102, //     u16
  thresholdWallets: 104, // u16
  thresholdMet: 106, //     bool
  snapshotRoot: 107, //     [32]
  totalPoints: 139, //      u64
  participantCount: 147, // u32
  snapshotVersion: 151, //  u32
  snapshotAt: 155, //       i64
  totalClaimed: 163, //     u64
  claimantCount: 171, //    u32
  settled: 175, //          bool
  vaultBump: 176, //        u8
  bump: 177, //             u8
} as const;
/** MarketingClaim: 8 + 32 allocation + 32 claimant + 8 claimed + 1 bump. */
export const MARKETING_CLAIM_ACCOUNT_SIZE = 81;
/** MarketingAuthority: 8 + 32 authority + 1 bump. */
export const MARKETING_AUTHORITY_ACCOUNT_SIZE = 41;

/** A decoded MarketingAllocation — base58 pubkeys and bigint for every u64/i64
 *  so a 2e14-base-unit reserve survives untouched; the u16/u32 fields are
 *  plain numbers. */
export interface MarketingAllocationSnapshot {
  mint: string;
  /** The launch creator — where the dev leg of the paper-hands tax goes; it
   *  can never claim (MarketingFounderCannotClaim). */
  founder: string;
  allocationBps: number;
  /** TOTAL_SUPPLY × bps / 10_000, minted into the vault at creation. */
  reserved: bigint;
  launchAt: bigint;
  /** launch_at + window_seconds: the threshold deadline and the publish cutoff. */
  claimEnd: bigint;
  /** The creator's window, 86_400..=1_814_400. */
  windowSeconds: number;
  walletCapBps: number;
  /** (bps / 100) × 5 — five real wallets per percent; 0 when curated. */
  thresholdWallets: number;
  /** Founder-curated ⇔ `thresholdWallets === 0` (the layout has no mode
   *  field; a farmed threshold is ≥ 5 on every legal bps — 2026-10-17). */
  curated: boolean;
  thresholdMet: boolean;
  /** 64 hex chars; all zeros until the first publish. */
  snapshotRoot: string;
  totalPoints: bigint;
  participantCount: number;
  snapshotVersion: number;
  snapshotAt: bigint;
  totalClaimed: bigint;
  claimantCount: number;
  /** The vault's remainder was BURNED (settle_marketing) — both paths burn. */
  settled: boolean;
  vaultBump: number;
  bump: number;
}

function hasDisc(b: Buffer, d: Uint8Array): boolean {
  if (b.length < 8) return false;
  for (let i = 0; i < 8; i++) if (b[i] !== d[i]) return false;
  return true;
}
function asBuffer(data: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

/** Decode a MarketingAllocation, or null for a wrong-length / wrong-type
 *  buffer (a layout drift must decode to null, never to stale bytes). */
export function decodeMarketingAllocationAccount(data: Buffer | Uint8Array): MarketingAllocationSnapshot | null {
  const b = asBuffer(data);
  if (b.length !== MARKETING_ALLOCATION_ACCOUNT_SIZE || !hasDisc(b, MARKETING_ALLOCATION_DISCRIMINATOR)) return null;
  const o = MARKETING_ALLOCATION_OFFSETS;
  return {
    mint: new PublicKey(b.subarray(o.mint, o.mint + 32)).toBase58(),
    founder: new PublicKey(b.subarray(o.founder, o.founder + 32)).toBase58(),
    allocationBps: b.readUInt16LE(o.allocationBps),
    reserved: b.readBigUInt64LE(o.reserved),
    launchAt: b.readBigInt64LE(o.launchAt),
    claimEnd: b.readBigInt64LE(o.claimEnd),
    windowSeconds: b.readUInt32LE(o.windowSeconds),
    walletCapBps: b.readUInt16LE(o.walletCapBps),
    thresholdWallets: b.readUInt16LE(o.thresholdWallets),
    curated: b.readUInt16LE(o.thresholdWallets) === 0,
    thresholdMet: b[o.thresholdMet] === 1,
    snapshotRoot: b.subarray(o.snapshotRoot, o.snapshotRoot + 32).toString("hex"),
    totalPoints: b.readBigUInt64LE(o.totalPoints),
    participantCount: b.readUInt32LE(o.participantCount),
    snapshotVersion: b.readUInt32LE(o.snapshotVersion),
    snapshotAt: b.readBigInt64LE(o.snapshotAt),
    totalClaimed: b.readBigUInt64LE(o.totalClaimed),
    claimantCount: b.readUInt32LE(o.claimantCount),
    settled: b[o.settled] === 1,
    vaultBump: b[o.vaultBump]!,
    bump: b[o.bump]!,
  };
}

/** The launch's MarketingAllocation, or null when the coin launched without
 *  one. NOT cached: snapshots, claims and the settle all write it. An RPC
 *  failure THROWS — "could not read" is not "no allocation". */
export async function readMarketingAllocation(
  connection: Connection,
  mint: PublicKey
): Promise<MarketingAllocationSnapshot | null> {
  const info = await connection.getAccountInfo(deriveMarketingAllocation(mint)[0], "confirmed");
  if (!info || !info.owner.equals(SIGMA_PROGRAM_ID)) return null;
  const decoded = decodeMarketingAllocationAccount(info.data);
  if (!decoded) {
    throw new Error(`MarketingAllocation for ${mint.toBase58()} has an unexpected layout (${info.data.length} bytes).`);
  }
  return decoded;
}

export interface MarketingClaimSnapshot {
  allocation: string;
  claimant: string;
  /** Cumulative base units paid to this wallet. */
  claimed: bigint;
  bump: number;
}

export function decodeMarketingClaimAccount(data: Buffer | Uint8Array): MarketingClaimSnapshot | null {
  const b = asBuffer(data);
  if (b.length !== MARKETING_CLAIM_ACCOUNT_SIZE || !hasDisc(b, MARKETING_CLAIM_DISCRIMINATOR)) return null;
  return {
    allocation: new PublicKey(b.subarray(8, 40)).toBase58(),
    claimant: new PublicKey(b.subarray(40, 72)).toBase58(),
    claimed: b.readBigUInt64LE(72),
    bump: b[80]!,
  };
}

/** A wallet's claim row, or null when it never claimed from this launch's
 *  allocation — the signal the sell path's disclosure acknowledgement (P8)
 *  keys on. */
export async function readMarketingClaim(
  connection: Connection,
  mint: PublicKey,
  claimant: PublicKey
): Promise<MarketingClaimSnapshot | null> {
  const [allocation] = deriveMarketingAllocation(mint);
  const info = await connection.getAccountInfo(deriveMarketingClaim(allocation, claimant)[0], "confirmed");
  if (!info || !info.owner.equals(SIGMA_PROGRAM_ID)) return null;
  return decodeMarketingClaimAccount(info.data);
}

export interface MarketingAuthoritySnapshot {
  authority: string;
  bump: number;
}

export function decodeMarketingAuthorityAccount(data: Buffer | Uint8Array): MarketingAuthoritySnapshot | null {
  const b = asBuffer(data);
  if (b.length !== MARKETING_AUTHORITY_ACCOUNT_SIZE || !hasDisc(b, MARKETING_AUTHORITY_DISCRIMINATOR)) return null;
  return { authority: new PublicKey(b.subarray(8, 40)).toBase58(), bump: b[40]! };
}

/* ── Pre-launch marketing's switch and list (founder, 2026-10-17;
 *    docs/pre-launch-marketing-2026-10-17.md §3.3) ───────────────────────
 * Two launchpad accounts the founder alone writes, read by
 * claim_marketing_v2 and nothing else: the gate (Open ↔ Whitelist, with a
 * program-maintained approved count and a compare-and-swap version) and one
 * member per listed wallet (cleared / approved / removed). Both ABSENT is the
 * common case — open, cleared — and every reader here returns that state for
 * a missing account, never an error. */

/** `account:MarketingGate` / `account:MarketingMember` (state.rs pins both). */
const MARKETING_GATE_DISCRIMINATOR = Uint8Array.from([62, 88, 245, 181, 226, 249, 231, 98]);
const MARKETING_MEMBER_DISCRIMINATOR = Uint8Array.from([98, 152, 20, 87, 117, 205, 94, 204]);
/** 8 + allocation 32 + mode 1 + approved_count 4 + version 4 + updated_at 8 + bump 1. */
export const MARKETING_GATE_ACCOUNT_SIZE = 58;
export const MARKETING_GATE_OFFSETS = { allocation: 8, mode: 40, approvedCount: 41, version: 45, updatedAt: 49, bump: 57 } as const;
/** 8 + allocation 32 + wallet 32 + status 1 + updated_at 8 + bump 1 — also the
 *  getProgramAccounts dataSize filter the member reader uses. */
export const MARKETING_MEMBER_ACCOUNT_SIZE = 82;
export const MARKETING_MEMBER_OFFSETS = { allocation: 8, wallet: 40, status: 72, updatedAt: 73, bump: 81 } as const;

export type MarketingGateModeName = "OPEN" | "WHITELIST";
export type MarketingMemberStatusName = "CLEARED" | "APPROVED" | "REMOVED";

export interface MarketingGateSnapshot {
  allocation: string;
  mode: MarketingGateModeName;
  /** Program-maintained count of APPROVED members. */
  approvedCount: number;
  /** The value the next set_marketing_mode must name as `expected_version`. */
  version: number;
  updatedAt: bigint;
  bump: number;
}

export interface MarketingMemberSnapshot {
  allocation: string;
  wallet: string;
  status: MarketingMemberStatusName;
  updatedAt: bigint;
  bump: number;
}

/** The gate the chain reads when there is none: open, nothing approved, version 0. */
export function absentMarketingGate(allocation: PublicKey | string): MarketingGateSnapshot {
  return {
    allocation: typeof allocation === "string" ? allocation : allocation.toBase58(),
    mode: "OPEN",
    approvedCount: 0,
    version: 0,
    updatedAt: 0n,
    bump: 0,
  };
}

/** Decode a MarketingGate, or null for a wrong-length / wrong-type buffer or a
 *  mode byte the program never writes (a drift must not read as "open"). */
export function decodeMarketingGateAccount(data: Buffer | Uint8Array): MarketingGateSnapshot | null {
  const b = asBuffer(data);
  if (b.length !== MARKETING_GATE_ACCOUNT_SIZE || !hasDisc(b, MARKETING_GATE_DISCRIMINATOR)) return null;
  const o = MARKETING_GATE_OFFSETS;
  const modeByte = b[o.mode];
  const mode: MarketingGateModeName | null =
    modeByte === GATE_MODE_OPEN ? "OPEN" : modeByte === GATE_MODE_WHITELIST ? "WHITELIST" : null;
  if (mode === null) return null;
  return {
    allocation: new PublicKey(b.subarray(o.allocation, o.allocation + 32)).toBase58(),
    mode,
    approvedCount: b.readUInt32LE(o.approvedCount),
    version: b.readUInt32LE(o.version),
    updatedAt: b.readBigInt64LE(o.updatedAt),
    bump: b[o.bump]!,
  };
}

/** Decode a MarketingMember, or null (same stance as the gate). */
export function decodeMarketingMemberAccount(data: Buffer | Uint8Array): MarketingMemberSnapshot | null {
  const b = asBuffer(data);
  if (b.length !== MARKETING_MEMBER_ACCOUNT_SIZE || !hasDisc(b, MARKETING_MEMBER_DISCRIMINATOR)) return null;
  const o = MARKETING_MEMBER_OFFSETS;
  const statusByte = b[o.status];
  const status: MarketingMemberStatusName | null =
    statusByte === MEMBER_STATUS_CLEARED
      ? "CLEARED"
      : statusByte === MEMBER_STATUS_APPROVED
        ? "APPROVED"
        : statusByte === MEMBER_STATUS_REMOVED
          ? "REMOVED"
          : null;
  if (status === null) return null;
  return {
    allocation: new PublicKey(b.subarray(o.allocation, o.allocation + 32)).toBase58(),
    wallet: new PublicKey(b.subarray(o.wallet, o.wallet + 32)).toBase58(),
    status,
    updatedAt: b.readBigInt64LE(o.updatedAt),
    bump: b[o.bump]!,
  };
}

/** The on-chain byte for a member status word. */
export function memberStatusByte(status: MarketingMemberStatusName): number {
  return status === "APPROVED" ? MEMBER_STATUS_APPROVED : status === "REMOVED" ? MEMBER_STATUS_REMOVED : MEMBER_STATUS_CLEARED;
}

// Discriminators, VERBATIM from target/idl/sigma_launchpad.json (pinned by
// verify-client-ordinals §2c against the IDL).
const IX_CLAIM_MARKETING_DISCRIMINATOR = Uint8Array.from([160, 136, 12, 157, 28, 199, 50, 252]);
// The pre-launch appends (2026-10-17), verbatim from the IDL.
const IX_CLAIM_MARKETING_V2_DISCRIMINATOR = Uint8Array.from([183, 223, 248, 98, 215, 52, 40, 158]);
const IX_SET_MARKETING_MODE_DISCRIMINATOR = Uint8Array.from([250, 153, 46, 17, 73, 76, 108, 85]);
const IX_SET_MARKETING_MEMBER_DISCRIMINATOR = Uint8Array.from([110, 36, 186, 172, 221, 130, 27, 216]);
const IX_PUBLISH_CURATED_SNAPSHOT_DISCRIMINATOR = Uint8Array.from([210, 71, 105, 201, 113, 78, 243, 196]);
const IX_SETTLE_MARKETING_DISCRIMINATOR = Uint8Array.from([78, 223, 40, 229, 39, 187, 196, 141]);
const IX_PAY_PAPER_HANDS_TAX_DISCRIMINATOR = Uint8Array.from([118, 174, 146, 174, 129, 11, 9, 210]);
const IX_PUBLISH_MARKETING_SNAPSHOT_DISCRIMINATOR = Uint8Array.from([144, 163, 3, 132, 136, 55, 145, 78]);
const IX_SET_MARKETING_AUTHORITY_DISCRIMINATOR = Uint8Array.from([196, 68, 99, 127, 99, 131, 246, 173]);

/** The hooked marketing instructions name the Gold program as an account and
 *  derive the claimant's row under it; a sentinel there would hand Anchor the
 *  System Program as `Program<SigmaGold>` after the wallet prompt. */
function requireGoldForMarketing(): void {
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
}

/** The ATA of `owner` for `mint`. Off-curve owners allowed: the program's
 *  associated_token constraint validates the address, and a PDA-owned
 *  founder wallet must not make the client throw before the chain says so. */
function marketingAta(mint: PublicKey, owner: PublicKey, tokenProgram: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
}

/** v1's twelve named accounts, shared by both claim builders (v2 appends two):
 *  allocation · market · claim · mint · vault · claimant · claimant_token ·
 *  row · gold_program · token_program · associated_token_program ·
 *  system_program. `claim` and the claimant's `row` are created on the first
 *  claim (rent from the claimant), hence writable even when absent. */
function claimMarketingKeys(mint: PublicKey, claimant: PublicKey, tp: PublicKey): AccountMeta[] {
  const [allocation] = deriveMarketingAllocation(mint);
  const [market] = deriveSigmaMarket(mint);
  return [
    META(allocation, true),
    META(market, false),
    META(deriveMarketingClaim(allocation, claimant)[0], true),
    META(mint, false),
    META(deriveMarketingVault(mint)[0], true),
    { pubkey: claimant, isSigner: true, isWritable: true },
    META(marketingAta(mint, claimant, tp), true),
    META(paperHandsRowPda(mint, claimant), true),
    META(goldProgramId(), false),
    META(tp, false),
    META(ASSOCIATED_TOKEN_PROGRAM_ID, false),
    META(SystemProgram.programId, false),
  ];
}

interface ClaimMarketingBuildArgs {
  mint: PublicKey;
  claimant: PublicKey;
  /** The snapshot leaf's points (millipoints farmed; bps of supply curated); > 0. */
  points: bigint;
  /** Sibling hashes bottom-up; empty for a single-participant snapshot. */
  proof: Uint8Array[];
  /** Token-2022 unless a test says otherwise — every split mint is. */
  tokenProgram?: PublicKey;
}

function claimMarketingData(disc: Uint8Array, args: ClaimMarketingBuildArgs): Buffer {
  if (args.points <= 0n) throw new Error("points must be > 0 (program: MarketingInvalidPoints)");
  args.proof.forEach((n, i) => {
    if (n.length !== 32) throw new Error(`proof[${i}] must be 32 bytes, got ${n.length}`);
  });
  return Buffer.from(concatBytes(disc, encodeU64(args.points), encodeProofVec(args.proof)));
}

/** sigma_launchpad::claim_marketing — RETIRED 2026-10-17: the program refuses
 *  it (MarketingClaimUseV2, 6097) before any write. Kept, renamed, ONLY so the
 *  retirement can be pinned (verify-client-ordinals keeps one case on the
 *  deployed wire); no app surface may send it — every claim is
 *  buildClaimMarketingV2Instruction. Twelve named accounts, 8 + 8 + 4 + 32·n
 *  data bytes. */
export function buildClaimMarketingInstructionRetiredV1(args: ClaimMarketingBuildArgs): TransactionInstruction {
  requireGoldForMarketing();
  const tp = args.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: claimMarketingKeys(args.mint, args.claimant, tp),
    data: claimMarketingData(IX_CLAIM_MARKETING_DISCRIMINATOR, args),
  });
}

/** sigma_launchpad::claim_marketing_v2(points: u64, proof: Vec<[u8;32]>) —
 *  THE claim since 2026-10-17. v1's twelve named accounts, then the
 *  allocation's ["mgate", allocation] and the claimant's ["mmember",
 *  allocation, claimant], both READ-ONLY and both usually absent (open,
 *  cleared) — the program reads each only as a well-formed launchpad account
 *  and refuses a REMOVED member (6096) in either mode and an unlisted wallet
 *  in whitelist mode (6095). 66 bytes over v1 on the wire, no second proof.
 *  REMAINING accounts: the composite hook's extras for the vault → claimant
 *  transfer, source owner = the MARKET PDA, destination owner = the claimant
 *  (goldHookAccountMetas(mint, market, claimant)) — appended by the caller. */
export function buildClaimMarketingV2Instruction(args: ClaimMarketingBuildArgs): TransactionInstruction {
  requireGoldForMarketing();
  const tp = args.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const [allocation] = deriveMarketingAllocation(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      ...claimMarketingKeys(args.mint, args.claimant, tp),
      META(deriveMarketingGate(allocation)[0], false),
      META(deriveMarketingMember(allocation, args.claimant)[0], false),
    ],
    data: claimMarketingData(IX_CLAIM_MARKETING_V2_DISCRIMINATOR, args),
  });
}

/** sigma_launchpad::settle_marketing() — the bare discriminator; five named
 *  accounts: allocation · market · mint · vault · token_program. PERMISSIONLESS
 *  (no signer but the fee payer): once claim_end has passed unmet, or the
 *  7-day grace after a met window has run out, anyone may burn the vault's
 *  remainder — both paths burn (O11). No remaining accounts: a burn is not a
 *  transfer, so the hook does not run. */
export function buildSettleMarketingInstruction(args: { mint: PublicKey; tokenProgram?: PublicKey }): TransactionInstruction {
  const tp = args.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(deriveMarketingAllocation(args.mint)[0], true),
      META(deriveSigmaMarket(args.mint)[0], false),
      META(args.mint, true),
      META(deriveMarketingVault(args.mint)[0], true),
      META(tp, false),
    ],
    data: Buffer.from(IX_SETTLE_MARKETING_DISCRIMINATOR),
  });
}

/** sigma_launchpad::pay_paper_hands_tax(excess: u64) — 16 data bytes; fifteen
 *  named accounts (Stream M §3): allocation · market · split · mint · claim ·
 *  payer · payer_token · founder · founder_token · team_token (OPTIONAL) ·
 *  row · gold_program · token_program · associated_token_program ·
 *  system_program.
 *
 *  THE THREE-WAY TAX (O5): `tax = ceil(excess × 33%)` leaves the payer's
 *  account by the launch's split — `team = tax × team_bps / 50` to the team
 *  wallet's ATA (REQUIRED iff team_bps > 0, else TeamWalletMissing; Anchor
 *  None when the launch has no team share), `holders = tax × holders_bps /
 *  50` BURNED (the token-denominated reflection: every holder's share of
 *  supply rises), `dev` = the remainder to the founder's ATA. The program
 *  CPIs sigma_gold::grant_excess FIRST, so the two transfers land inside the
 *  window the grant anchors.
 *
 *  `excess` is the amount ABOVE the free allowance being bought, never the
 *  tax. REMAINING accounts: the composite extras for payer → founder AND
 *  (when team_bps > 0) payer → team wallet, deduped — appended by the caller
 *  (src/lib/marketing/client/paperHands.ts). */
export function buildPayPaperHandsTaxInstruction(args: {
  mint: PublicKey;
  /** The claimant paying — signs; its ["mclaim", allocation, payer] must exist. */
  payer: PublicKey;
  /** allocation.founder — read from the decoded allocation, never from input. */
  founder: PublicKey;
  /** split.team_wallet when split.team_bps > 0, else null (Anchor None). */
  teamWallet: PublicKey | null;
  /** The account the tax leaves; defaults to the payer's ATA, which is also
   *  where a sell moves from, so one allowance covers both. */
  payerToken?: PublicKey;
  excess: bigint;
  tokenProgram?: PublicKey;
}): TransactionInstruction {
  requireGoldForMarketing();
  if (args.excess <= 0n) throw new Error("excess must be > 0 (program: MarketingNothingDue)");
  const tp = args.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const [allocation] = deriveMarketingAllocation(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(allocation, false),
      META(deriveSigmaMarket(args.mint)[0], false),
      META(deriveLaunchSplit(args.mint)[0], false),
      META(args.mint, true),
      META(deriveMarketingClaim(allocation, args.payer)[0], false),
      { pubkey: args.payer, isSigner: true, isWritable: true },
      META(args.payerToken ?? marketingAta(args.mint, args.payer, tp), true),
      META(args.founder, false),
      META(marketingAta(args.mint, args.founder, tp), true),
      args.teamWallet ? META(marketingAta(args.mint, args.teamWallet, tp), true) : META(SIGMA_PROGRAM_ID, false),
      META(paperHandsRowPda(args.mint, args.payer), true),
      META(goldProgramId(), false),
      META(tp, false),
      META(ASSOCIATED_TOKEN_PROGRAM_ID, false),
      META(SystemProgram.programId, false),
    ],
    data: Buffer.from(concatBytes(IX_PAY_PAPER_HANDS_TAX_DISCRIMINATOR, encodeU64(args.excess))),
  });
}

/** sigma_launchpad::publish_marketing_snapshot(root: [u8;32], total_points:
 *  u64, participant_count: u32) — 52 data bytes; three named accounts:
 *  marketing_authority · authority (signer) · allocation. Only while now <
 *  claim_end (MarketingSnapshotClosed); total_points monotonic
 *  (MarketingSnapshotNotMonotonic); `threshold_met |= participant_count >=
 *  threshold_wallets` — the founder's wallet is excluded from the count
 *  SERVER-side (O11), before this is built. */
export function buildPublishMarketingSnapshotInstruction(args: {
  authority: PublicKey;
  mint: PublicKey;
  /** 32 bytes, non-zero — the zero root is the program's "no snapshot". */
  root: Uint8Array;
  totalPoints: bigint;
  participantCount: number;
}): TransactionInstruction {
  if (args.root.length !== 32) throw new Error(`root must be 32 bytes, got ${args.root.length}`);
  if (args.root.every((b) => b === 0)) throw new Error("root must not be all zeros (program: MarketingInvalidSnapshot)");
  if (args.totalPoints <= 0n) throw new Error("totalPoints must be > 0 (program: MarketingInvalidSnapshot)");
  if (!Number.isInteger(args.participantCount) || args.participantCount < 1 || args.participantCount > 0xffff_ffff) {
    throw new Error(`participantCount must be an integer in 1..4294967295, got ${args.participantCount}`);
  }
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(deriveMarketingAuthority()[0], false),
      { pubkey: args.authority, isSigner: true, isWritable: false },
      META(deriveMarketingAllocation(args.mint)[0], true),
    ],
    data: Buffer.from(
      concatBytes(
        IX_PUBLISH_MARKETING_SNAPSHOT_DISCRIMINATOR,
        args.root,
        encodeU64(args.totalPoints),
        encodeU32(args.participantCount)
      )
    ),
  });
}

/** sigma_launchpad::set_marketing_authority(new_authority: Pubkey) — 40 data
 *  bytes; four named accounts: config · authority (the launchpad
 *  Config.authority, signer, pays rent) · marketing_authority (init_if_needed)
 *  · system_program. Only the launchpad config authority may call it
 *  (MarketingUnauthorized). */
export function buildSetMarketingAuthorityInstruction(args: {
  authority: PublicKey;
  newAuthority: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(deriveSigmaConfig()[0], false),
      { pubkey: args.authority, isSigner: true, isWritable: true },
      META(deriveMarketingAuthority()[0], true),
      META(SystemProgram.programId, false),
    ],
    data: Buffer.from(concatBytes(IX_SET_MARKETING_AUTHORITY_DISCRIMINATOR, args.newAuthority.toBytes())),
  });
}

/** sigma_launchpad::set_marketing_mode(expected_version: u32, mode: u8) — 13
 *  data bytes; four named accounts: allocation · marketing_gate (writable,
 *  init_if_needed) · founder (signer, pays the gate's rent) · system_program.
 *  Founder-signed (MarketingUnauthorized otherwise). COMPARE-AND-SWAP:
 *  `expectedVersion` is the gate's current version (0 when absent) or the
 *  program refuses MarketingGateStale (6098); WHITELIST with no approved
 *  member on chain is MarketingWhitelistEmpty (6099); a curated allocation has
 *  no switch (6094); from claim_end the list is frozen (6073). */
export function buildSetMarketingModeInstruction(args: {
  founder: PublicKey;
  mint: PublicKey;
  expectedVersion: number;
  mode: MarketingGateModeName;
}): TransactionInstruction {
  if (!Number.isInteger(args.expectedVersion) || args.expectedVersion < 0 || args.expectedVersion > 0xffff_ffff) {
    throw new Error(`expectedVersion must be a u32, got ${args.expectedVersion}`);
  }
  if (args.mode !== "OPEN" && args.mode !== "WHITELIST") throw new Error(`mode must be OPEN or WHITELIST, got ${String(args.mode)}`);
  const [allocation] = deriveMarketingAllocation(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(allocation, false),
      META(deriveMarketingGate(allocation)[0], true),
      { pubkey: args.founder, isSigner: true, isWritable: true },
      META(SystemProgram.programId, false),
    ],
    data: Buffer.from(
      concatBytes(
        IX_SET_MARKETING_MODE_DISCRIMINATOR,
        encodeU32(args.expectedVersion),
        encodeU8(args.mode === "WHITELIST" ? GATE_MODE_WHITELIST : GATE_MODE_OPEN)
      )
    ),
  });
}

/** sigma_launchpad::set_marketing_member(wallet: Pubkey, status: u8) — 41 data
 *  bytes; five named accounts: allocation · marketing_gate (writable,
 *  init_if_needed) · marketing_member (writable, init_if_needed) · founder
 *  (signer, pays both rents) · system_program. The wallet travels as an ARG in
 *  the founder's own signed transaction — a server cannot add a payee. The
 *  founder's own key is refused (MarketingFounderCannotClaim); several of
 *  these share one transaction (MEMBER_WRITES_PER_TX, pinned by
 *  verify-marketing §6 against the 1,232-byte packet). */
export function buildSetMarketingMemberInstruction(args: {
  founder: PublicKey;
  mint: PublicKey;
  wallet: PublicKey;
  status: MarketingMemberStatusName;
}): TransactionInstruction {
  if (args.status !== "CLEARED" && args.status !== "APPROVED" && args.status !== "REMOVED") {
    throw new Error(`status must be CLEARED, APPROVED or REMOVED, got ${String(args.status)}`);
  }
  if (args.wallet.equals(args.founder)) {
    throw new Error("MARKETING_FOUNDER_MEMBER: the founder's own wallet cannot be on its list (program: MarketingFounderCannotClaim)");
  }
  const [allocation] = deriveMarketingAllocation(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(allocation, false),
      META(deriveMarketingGate(allocation)[0], true),
      META(deriveMarketingMember(allocation, args.wallet)[0], true),
      { pubkey: args.founder, isSigner: true, isWritable: true },
      META(SystemProgram.programId, false),
    ],
    data: Buffer.from(
      concatBytes(IX_SET_MARKETING_MEMBER_DISCRIMINATOR, args.wallet.toBytes(), encodeU8(memberStatusByte(args.status)))
    ),
  });
}

/** sigma_launchpad::publish_curated_snapshot(root: [u8;32], participant_count:
 *  u32, expected_total_claimed: u64) — 52 data bytes; two named accounts:
 *  allocation (writable) · founder (signer). The founder publishes its OWN
 *  slices (2026-10-17): the leaves are snapshot leaves (wallet, slice in bps
 *  of supply), the program fixes total_points at the allocation's bps, and
 *  the threshold (0) latches on the first publish. Curated only
 *  (MarketingNotCurated, 6101); the root is built in the browser from the
 *  slices on screen (src/lib/marketing/snapshotTree.ts).
 *
 *  `expectedTotalClaimed` is the allocation's `total_claimed` exactly as the
 *  plan read it beside the claims (planCuratedPublish's
 *  `expectedTotalClaimed`) — a compare-and-swap: a claim that lands between
 *  that read and this publish moves it, and the program refuses
 *  (MarketingCuratedClaimsMoved, 6102) rather than publish slices planned
 *  without that claim. Never a value fetched separately at send time — that
 *  would compare the chain against itself. */
export function buildPublishCuratedSnapshotInstruction(args: {
  founder: PublicKey;
  mint: PublicKey;
  root: Uint8Array;
  participantCount: number;
  expectedTotalClaimed: bigint;
}): TransactionInstruction {
  if (args.root.length !== 32) throw new Error(`root must be 32 bytes, got ${args.root.length}`);
  if (args.root.every((b) => b === 0)) throw new Error("root must not be all zeros (program: MarketingInvalidSnapshot)");
  if (!Number.isInteger(args.participantCount) || args.participantCount < 1 || args.participantCount > 0xffff_ffff) {
    throw new Error(`participantCount must be an integer in 1..4294967295, got ${args.participantCount}`);
  }
  if (typeof args.expectedTotalClaimed !== "bigint" || args.expectedTotalClaimed < 0n || args.expectedTotalClaimed > 0xffff_ffff_ffff_ffffn) {
    throw new Error(`expectedTotalClaimed must be a bigint in 0..2^64-1, got ${String(args.expectedTotalClaimed)}`);
  }
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(deriveMarketingAllocation(args.mint)[0], true),
      { pubkey: args.founder, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        IX_PUBLISH_CURATED_SNAPSHOT_DISCRIMINATOR,
        args.root,
        encodeU32(args.participantCount),
        encodeU64(args.expectedTotalClaimed)
      )
    ),
  });
}

/* ── Big Red — the creator's buyback, wired to the chain ───────────────────
 *
 * Four instructions on the deployed launchpad, hand-rolled like everything
 * above so the client bundle stays Anchor-free. Account orders are copied
 * from target/idl/sigma_launchpad.json and pinned by verify-client-ordinals
 * (length, roles, discriminator, arg bytes). The runtime proof for the hooked
 * fire is tests/marketing-allocation.test.ts (the graduation describe): a
 * paper-hands launch graduates and `execute_big_red` fires MANUALLY twice,
 * which is where the two-row rule below was learned the expensive way.
 *
 * ⚠️ THE DEX PDAs ARE DERIVED HERE, NOT IMPORTED FROM ./dexPrograms.
 * dexPrograms.ts imports this module (discriminators, encoders, the launchpad
 * id), so importing it back would make a cycle whose module-level consts hit
 * the TDZ depending on which file a bundle evaluates first. The DEX id is
 * resolved from the same env var dexPrograms reads, through the same
 * pickProgramId rule, and the seeds are the DEX's own constants — the gate
 * pins both modules' program ids to the IDLs' addresses before measuring.
 */

/** The DEX program id, as src/lib/solana/dexPrograms.ts resolves it. Sentinel
 *  when unset; isBigRedConfigured() says whether a fire can be built. */
const PARSED_DEX_FOR_BIGRED = (() => {
  const raw = pickProgramId(
    "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET
  );
  if (!raw) return null; // dexPrograms.ts already warns once for this key
  try {
    const pk = new PublicKey(raw);
    return pk.toBytes().length === 32 ? pk : null;
  } catch {
    return null;
  }
})();
export const BIG_RED_DEX_PROGRAM_ID = PARSED_DEX_FOR_BIGRED ?? SENTINEL_PUBKEY;

/** True when both ids a Big Red fire names as accounts are configured. The
 *  configure / top-up / reclaim builders need only the launchpad. */
export function isBigRedConfigured(): boolean {
  return isSigmaConfigured() && PARSED_DEX_FOR_BIGRED !== null;
}

// Discriminators, VERBATIM from target/idl/sigma_launchpad.json. Pasted rather
// than hashed so a renamed instruction fails the gate's byte comparison here
// instead of InstructionFallbackNotFound on chain.
const IX_CONFIGURE_BIG_RED_DISCRIMINATOR = Uint8Array.from([
  138, 227, 245, 59, 47, 203, 155, 178,
]);
const IX_TOP_UP_BIG_RED_DISCRIMINATOR = Uint8Array.from([
  207, 91, 32, 115, 46, 72, 44, 17,
]);
const IX_EXECUTE_BIG_RED_DISCRIMINATOR = Uint8Array.from([
  187, 61, 253, 151, 221, 4, 47, 247,
]);
const IX_RECLAIM_BIG_RED_DISCRIMINATOR = Uint8Array.from([
  239, 10, 73, 232, 102, 214, 106, 186,
]);

/** The product's split slider, in steps of 100 bps, default 50/50.
 *
 *  UP TO THE WHOLE POT ON THE CHART. Founder, 2026-12-25: the pot "can be used
 *  and slammed all at once on the chart or they can divert it however they want
 *  with a sliding scale for % between injecting liquidity and the buy back on
 *  the chart". Both contracts take any split, and this replaces the 20/80 to
 *  80/20 of 2026-10-03 (spec §1.3, D5).
 *
 *  FROM 1%, NOT 0: a buyback share of 0 is how both chains write "no Big Red"
 *  (BigRedState before it is armed; createLaunch on Robinhood Chain deploys no
 *  vault for it), and the buyback always goes first. The PROGRAM accepts
 *  0..=10_000, so the builder enforces the chain's rule and the hook enforces
 *  this one before the wallet prompt. */
export const BIG_RED_BUYBACK_BPS_MIN = 100;
export const BIG_RED_BUYBACK_BPS_MAX = 10_000;
export const BIG_RED_BUYBACK_BPS_DEFAULT = 5_000;
export const BIG_RED_BUYBACK_BPS_STEP = 100;

/** Mirrors of programs/sigma-launchpad/src/constants.rs — the fire gates the
 *  panel and the keeper decide on BEFORE sending, so a disabled button names
 *  the real reason instead of the program's error after a signature. Move
 *  them with the program, in the same commit. */
/** MAX_BIGRED_POOL_FRACTION_BPS — one fire deploys at most this fraction of the
 *  pool's SOL reserves; the rest carries forward. The MEV bound. */
export const MAX_BIGRED_POOL_FRACTION_BPS = 50;
/** MIN_BIGRED_POT_LAMPORTS — the floor for ANY fire (0.01 SOL). AUTO fails
 *  closed below it so the one-shot latch is never burned on dust. */
export const MIN_BIGRED_POT_LAMPORTS = 10_000_000n;
/** MIN_BIGRED_MANUAL_REFIRE_LAMPORTS — the MANUAL anti-spam floor (0.1 SOL),
 *  capped by the depth clamp on chain so the two are jointly satisfiable. */
export const MIN_BIGRED_MANUAL_REFIRE_LAMPORTS = 100_000_000n;

/** ["bigred_vault", mint] — Big Red's QUOTE token vault on a pair-asset
 *  market (BIG_RED_VAULT_SEED). The lamport vault is ["bigred", mint]. */
export function deriveBigRedQuoteVault(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bigred_vault"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** DEX PDAs the fire names — seeds mirror programs/sigma-dex/src/constants.rs
 *  (the same derivations dexPrograms.ts exports; see the header for why they
 *  are repeated rather than imported). */
function bigRedDexConfig(): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("config")], BIG_RED_DEX_PROGRAM_ID)[0];
}
function bigRedDexPool(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool"), mint.toBuffer()],
    BIG_RED_DEX_PROGRAM_ID
  )[0];
}
function bigRedDexLpMint(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("lp_mint"), mint.toBuffer()],
    BIG_RED_DEX_PROGRAM_ID
  )[0];
}
function bigRedDexPoolQuote(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_quote"), mint.toBuffer()],
    BIG_RED_DEX_PROGRAM_ID
  )[0];
}
/** ["pool_quote_vault", mint] on the DEX — where a quote pool holds its pair
 *  asset. Required in the fire's quote leg; derived so a caller cannot hand the
 *  program a vault belonging to another pool. */
export function deriveBigRedDexPoolQuoteVault(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_quote_vault"), mint.toBuffer()],
    BIG_RED_DEX_PROGRAM_ID
  )[0];
}

/** Anchor's "None" for an optional account: the program id, never writable. */
const BIG_RED_NONE = (): AccountMeta => ({
  pubkey: SIGMA_PROGRAM_ID,
  isSigner: false,
  isWritable: false,
});
const META = (pubkey: PublicKey, isWritable: boolean): AccountMeta => ({
  pubkey,
  isSigner: false,
  isWritable,
});

/**
 * The quote leg of a Big Red instruction on a PAIR-ASSET market (Phase I).
 *
 * ONE OBJECT, NOT SEVERAL OPTIONAL ARGUMENTS, for the reason dexPrograms'
 * DexQuoteLeg gives: a caller cannot supply half a leg. Omit it on a SOL market
 * and every optional quote slot is Anchor None. `quoteMint` and
 * `quoteTokenProgram` come from the market's QuoteConfig (readQuoteConfig
 * below) — read, never assumed. The wallet-side token accounts are the ATAs of
 * the wallets in the matching slots.
 */
export interface BigRedQuoteLeg {
  quoteMint: PublicKey;
  quoteTokenProgram: PublicKey;
}

/** sigma_launchpad::configure_big_red(enabled: bool, buyback_bps: u16,
 *  target_sol: u64) — creator-signed. 8 + 1 + 2 + 8 = 19 data bytes.
 *
 *  `targetSol` is the AUTO trigger in LAMPORTS of pool reserves (0 = MANUAL
 *  only). The product's TARGET_MCAP is a USD figure; the launch pipeline
 *  converts it at the launch-time SOL rate it already holds (spec §1.3).
 *  The AUTO latch is terminal: once fired, the program refuses a non-zero
 *  target here (BigRedAutoAlreadyFired) — MANUAL stays available.
 *
 *  ⚠️ `enabled=true` APPENDS TWO REMAINING ACCOUNTS: the MINT and the
 *  ["split", mint] record (pivot §6.2). ConfigureBigRed cannot name either
 *  without moving a deployed program's wire, so lib.rs reads both off
 *  `remaining_accounts`. With a split present, enabling requires `dev_bps >
 *  0` (BigRedNothingToRedirect, 6067) — Big Red redirects the DEV share only
 *  (O3); the team share is the partner's by contract and the holders share
 *  is Gold's. With NO split (a legacy market) the pre-pivot rule applies:
 *  `refuse_gold_mint_if_passed` refuses a sigma-gold-hooked mint with
 *  `GoldMarket`. Both read-only; sent unconditionally on enable (a legacy
 *  market's split address holds no account and the probe skips it), so the
 *  honest wire is SEVEN keys when enabling and the bare five on disable
 *  (nothing to refuse on the way off). useSigma.configureBigRed mirrors
 *  both refusals before the prompt. */
export function buildConfigureBigRedInstruction(args: {
  mint: PublicKey;
  creator: PublicKey;
  enabled: boolean;
  /** 0..=10_000 on chain; the product slider is BIG_RED_BUYBACK_BPS_MIN..MAX. */
  buybackBps: number;
  targetSol: bigint;
}): TransactionInstruction {
  // The program's BigRedBadConfig, refused before a signature.
  if (!Number.isInteger(args.buybackBps) || args.buybackBps < 0 || args.buybackBps > 10_000) {
    throw new Error(`buybackBps must be an integer in 0..10000, got ${args.buybackBps}`);
  }
  if (args.targetSol < 0n) throw new Error("targetSol cannot be negative");
  const [market] = deriveSigmaMarket(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: deriveBigRedVault(args.mint)[0], isSigner: false, isWritable: true },
      { pubkey: deriveBigRedState(args.mint)[0], isSigner: false, isWritable: true },
      { pubkey: args.creator, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      // Remaining accounts, both read-only, enabling only — the disable path
      // has no Gold rule and no split rule. First the mint, the program's
      // only sight of a Gold hook on a legacy market (docblock above); then
      // the ["split", mint] record, its only sight of the dev share.
      // verify-client-ordinals §2d pins both tails and the bare five on disable.
      ...(args.enabled
        ? [{ pubkey: args.mint, isSigner: false, isWritable: false }, META(deriveLaunchSplit(args.mint)[0], false)]
        : []),
    ],
    data: Buffer.from(
      concatBytes(
        IX_CONFIGURE_BIG_RED_DISCRIMINATOR,
        encodeU8(args.enabled ? 1 : 0),
        encodeU16(args.buybackBps),
        encodeU64(args.targetSol)
      )
    ),
  });
}

/** sigma_launchpad::top_up_big_red(amount: u64) — permissionless refuel of
 *  the pot. 8 + 8 = 16 data bytes.
 *
 *  `amount` is lamports on a SOL market and the pair asset's base units on a
 *  quote market — where it lands in ["bigred_vault", mint] as tokens, which is
 *  the account the fire actually spends from (the program gates the branch on
 *  the REQUIRED quote_config, so the branch cannot be skipped by omission). */
export function buildTopUpBigRedInstruction(args: {
  mint: PublicKey;
  payer: PublicKey;
  amount: bigint;
  /** Present on a quote market; the payer's token account of the quote mint
   *  is derived as their ATA. */
  quote?: BigRedQuoteLeg | null;
}): TransactionInstruction {
  if (args.amount <= 0n) throw new Error("amount must be greater than zero");
  const [market] = deriveSigmaMarket(args.mint);
  const q = args.quote ?? null;
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(market, false),
      META(deriveBigRedVault(args.mint)[0], true),
      { pubkey: args.payer, isSigner: true, isWritable: true },
      META(SystemProgram.programId, false),
      // ── Phase I, appended after every pre-existing slot ──
      META(deriveSigmaQuoteConfig(args.mint)[0], false),
      q ? META(deriveBigRedQuoteVault(args.mint)[0], true) : BIG_RED_NONE(),
      q
        ? META(getAssociatedTokenAddressSync(q.quoteMint, args.payer, false, q.quoteTokenProgram), true)
        : BIG_RED_NONE(),
      q ? META(q.quoteMint, false) : BIG_RED_NONE(),
      q ? META(q.quoteTokenProgram, false) : BIG_RED_NONE(),
    ],
    data: Buffer.from(concatBytes(IX_TOP_UP_BIG_RED_DISCRIMINATOR, encodeU64(args.amount))),
  });
}

/**
 * sigma_launchpad::execute_big_red() — the fire. No args; 29 accounts.
 *
 * `cranker` signs and pays the output ATAs' rent. AUTO is permissionless
 * (anyone may crank once the pool's reserves meet `target_sol`, once per
 * token, STANDARD-tier pools only); MANUAL requires the creator or the config
 * authority — the program decides which path from state, not from the caller.
 *
 * `tokenProgram` is the LAUNCH MINT's owner and governs every ATA here,
 * INCLUDING the LP ones: init_pool creates the LP mint under the same program
 * as the pool token, so a Token-2022 launch has a Token-2022 LP mint. Read it
 * off the mint account (readMintTransferInfo); never guess.
 *
 * `dexTreasury` is the DEX Config's `treasury` field (the swap pins it by
 * address) — decodeDexConfigAccount in ./dexPoolDecode, with the owner check.
 *
 * ⚠️ HOOKED MINTS: the bare instruction is NOT sendable. Call
 * appendBigRedFireHookAccounts after building — it forwards BOTH the pool's
 * row (LEG A's swap and LEG B's buy are sourced from pool_token) AND the Big
 * Red vault's row (LEG B's add_liquidity deposit is sourced from vault_token).
 * Forwarding only the pool's row passes both swaps and fails the deposit with
 * AccountResolutionError::IncorrectAccount (0xa261c2c0) — measured in
 * tests/marketing-allocation.test.ts.
 */
export function buildExecuteBigRedInstruction(args: {
  mint: PublicKey;
  /** Market.creator — pinned on chain with has_one. Read it off the market. */
  creator: PublicKey;
  cranker: PublicKey;
  dexTreasury: PublicKey;
  tokenProgram: PublicKey;
  /** Present on a quote market. The DEX treasury's and the creator's quote
   *  accounts are their ATAs; the referrer slot stays None (the fire names no
   *  referrer, exactly as the program passes `referrer: None`). */
  quote?: BigRedQuoteLeg | null;
}): TransactionInstruction {
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vault] = deriveBigRedVault(args.mint);
  const pool = bigRedDexPool(args.mint);
  const lpMint = bigRedDexLpMint(args.mint);
  const tp = args.tokenProgram;
  const q = args.quote ?? null;
  const ata = (m: PublicKey, owner: PublicKey, program: PublicKey) =>
    getAssociatedTokenAddressSync(m, owner, true, program);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      // 0-6: launchpad side
      META(config, false),
      META(market, true),
      META(args.mint, false),
      META(args.creator, true),
      META(vault, true),
      META(deriveBigRedState(args.mint)[0], true),
      { pubkey: args.cranker, isSigner: true, isWritable: true },
      // 7-12: the DEX, every account bound to market.mint by seeds on chain
      META(BIG_RED_DEX_PROGRAM_ID, false),
      META(bigRedDexConfig(), false),
      META(pool, true),
      META(ata(args.mint, pool, tp), true),
      META(lpMint, true),
      META(args.dexTreasury, true),
      // 13-16: output ATAs, init_if_needed by the cranker
      META(ata(args.mint, args.creator, tp), true),
      META(ata(args.mint, vault, tp), true),
      META(ata(lpMint, vault, tp), true),
      META(ata(lpMint, args.creator, tp), true),
      // 17-19
      META(tp, false),
      META(ASSOCIATED_TOKEN_PROGRAM_ID, false),
      META(SystemProgram.programId, false),
      // 20-21: the two REQUIRED existence probes (quote-ness of the pool and
      // the market); valid addresses whether or not an account lives there.
      META(bigRedDexPoolQuote(args.mint), false),
      META(deriveSigmaQuoteConfig(args.mint)[0], false),
      // 22-28: the quote leg, None on a SOL market
      q ? META(deriveBigRedQuoteVault(args.mint)[0], true) : BIG_RED_NONE(),
      q ? META(deriveBigRedDexPoolQuoteVault(args.mint), true) : BIG_RED_NONE(),
      q ? META(q.quoteMint, false) : BIG_RED_NONE(),
      q ? META(ata(q.quoteMint, args.dexTreasury, q.quoteTokenProgram), true) : BIG_RED_NONE(),
      q ? META(ata(q.quoteMint, args.creator, q.quoteTokenProgram), true) : BIG_RED_NONE(),
      BIG_RED_NONE(), // referrer_quote — the fire never names a referrer
      q ? META(q.quoteTokenProgram, false) : BIG_RED_NONE(),
      // ── REMAINING: the creator's DEX fee vault (review 2026-11-01) ──────
      // The fire's inner swaps are DEX swaps on a Sigma pool, and the DEX
      // pays the creator leg into ["fee_vault", creator] under the DEX id,
      // refusing a SOL swap that owes it without the vault (FeeVaultMissing,
      // DEX 6030). execute_big_red forwards its remaining accounts to every
      // inner CPI, so it rides here. A quote pool pays creator_quote instead.
      // A split market's TEAM vault comes from launchSplitKeys(mint, split,
      // undefined, BIG_RED_DEX_PROGRAM_ID), appended by the caller.
      ...(q ? [] : [feeVaultMeta(args.creator, BIG_RED_DEX_PROGRAM_ID)]),
    ],
    data: Buffer.from(IX_EXECUTE_BIG_RED_DISCRIMINATOR),
  });
}

/** Merge a split market's keys into a Big Red fire (review 2026-11-01): the
 *  ["split", mint] record, the TEAM's fee vault under the DEX id when the
 *  team has a share (the inner swaps are the DEX's and refuse a team leg
 *  without it — FeeVaultMissing, DEX 6030) and the Gold pair. One chain read
 *  (cached); a legacy market with no record appends nothing. Keys already on
 *  the instruction are merged, never doubled. */
export async function appendBigRedSplitKeys(
  connection: Connection,
  ix: TransactionInstruction,
  mint: PublicKey
): Promise<void> {
  const split = await readLaunchSplit(connection, mint);
  if (!split) return;
  for (const k of launchSplitKeys(mint, split, undefined, BIG_RED_DEX_PROGRAM_ID)) {
    const existing = ix.keys.find((m) => m.pubkey.equals(k.pubkey));
    if (existing) existing.isWritable = existing.isWritable || k.isWritable;
    else ix.keys.push(k);
  }
}

/**
 * sigma_launchpad::reclaim_big_red() — the creator's escape hatch. No args.
 *
 * Returns the vault's spendable lamports (and, when asked, SPL/LP residue)
 * while Big Red is disabled OR the market has no live pool (not graduated, or
 * graduated but not yet migrated); the program refuses otherwise with
 * BigRedNotReclaimable.
 *
 * `residue` decides the optional sweep slots, and it has to be read from the
 * chain by the caller: the token slots are `associated_token::` accounts that
 * must EXIST to deserialize, so passing them for a vault whose ATA was never
 * created fails with AccountNotInitialized on an otherwise legitimate reclaim.
 * Pass `tokens` when the vault's token ATA exists, `lp` when its LP ATA
 * exists — `lp` also supplies lp_mint, which the program requires in exactly
 * that case (LpMintRequired).
 *
 * The token sweep is a transfer of the launch mint (vault_token →
 * creator_token, authority the vault), so on a hooked mint call
 * appendBigRedReclaimHookAccounts after building when `residue.tokens` is set.
 */
export function buildReclaimBigRedInstruction(args: {
  mint: PublicKey;
  creator: PublicKey;
  tokenProgram: PublicKey;
  residue?: { tokens: boolean; lp: boolean } | null;
  quote?: BigRedQuoteLeg | null;
}): TransactionInstruction {
  const [market] = deriveSigmaMarket(args.mint);
  const [vault] = deriveBigRedVault(args.mint);
  const tp = args.tokenProgram;
  const lpMint = bigRedDexLpMint(args.mint);
  const r = args.residue ?? { tokens: false, lp: false };
  const q = args.quote ?? null;
  const ata = (m: PublicKey, owner: PublicKey, program: PublicKey) =>
    getAssociatedTokenAddressSync(m, owner, true, program);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      META(market, false),
      META(args.mint, false),
      META(vault, true),
      META(deriveBigRedState(args.mint)[0], true),
      { pubkey: args.creator, isSigner: true, isWritable: true },
      // 5-8: optional residue sweep
      r.tokens ? META(ata(args.mint, vault, tp), true) : BIG_RED_NONE(),
      r.tokens ? META(ata(args.mint, args.creator, tp), true) : BIG_RED_NONE(),
      r.lp ? META(ata(lpMint, vault, tp), true) : BIG_RED_NONE(),
      r.lp ? META(ata(lpMint, args.creator, tp), true) : BIG_RED_NONE(),
      // 9-11
      META(tp, false),
      META(ASSOCIATED_TOKEN_PROGRAM_ID, false),
      META(SystemProgram.programId, false),
      // 12: lp_mint, required by the program exactly when the LP leg runs
      r.lp ? META(lpMint, false) : BIG_RED_NONE(),
      // 13-17: Phase I — the quote pot
      META(deriveSigmaQuoteConfig(args.mint)[0], false),
      q ? META(deriveBigRedQuoteVault(args.mint)[0], true) : BIG_RED_NONE(),
      q ? META(ata(q.quoteMint, args.creator, q.quoteTokenProgram), true) : BIG_RED_NONE(),
      q ? META(q.quoteMint, false) : BIG_RED_NONE(),
      q ? META(q.quoteTokenProgram, false) : BIG_RED_NONE(),
    ],
    data: Buffer.from(IX_RECLAIM_BIG_RED_DISCRIMINATOR),
  });
}

/* ── Hook accounts on a Big Red transfer of a hooked mint ─────────────── */

/** Collapse the metas each resolver call appended after the named list into
 *  one occurrence per key, merging writability. spl-token appends the hook
 *  program and the validation account on every call, and the on-chain
 *  resolver looks accounts up by key, so a duplicate is only wasted bytes —
 *  but a transaction has a size limit and a fire is already 29 accounts. */
function dedupeAppendedKeys(ix: TransactionInstruction, named: number): void {
  const seen = new Map<string, AccountMeta>();
  const extras: AccountMeta[] = [];
  for (const k of ix.keys.slice(named)) {
    const prev = seen.get(k.pubkey.toBase58());
    if (prev) {
      prev.isWritable = prev.isWritable || k.isWritable;
      continue;
    }
    seen.set(k.pubkey.toBase58(), k);
    extras.push(k);
  }
  ix.keys = [...ix.keys.slice(0, named), ...extras];
}

/**
 * Append the paper-hands hook's accounts for every hooked transfer a fire
 * makes, in place — BOTH rows:
 *   • "swaps":   pool_token → creator_token, source owner the POOL (LEG A's
 *                buyback; LEG B's buy into vault_token shares this row).
 *   • "deposit": vault_token → pool_token, source owner the BIG RED VAULT
 *                (LEG B's add_liquidity).
 * Each leg goes through the same resolver every other hooked transfer uses,
 * so the row addresses are read off the real source accounts. Call only for a
 * mint readMintTransferInfo reports as hooked; a legacy fire appends nothing.
 */
export async function appendBigRedFireHookAccounts(
  connection: Connection,
  ix: TransactionInstruction,
  args: { mint: PublicKey; creator: PublicKey; tokenProgram: PublicKey }
): Promise<TransactionInstruction> {
  const pool = bigRedDexPool(args.mint);
  const [vault] = deriveBigRedVault(args.mint);
  const tp = args.tokenProgram;
  const poolToken = getAssociatedTokenAddressSync(args.mint, pool, true, tp);
  const creatorToken = getAssociatedTokenAddressSync(args.mint, args.creator, true, tp);
  const vaultToken = getAssociatedTokenAddressSync(args.mint, vault, true, tp);
  const named = ix.keys.length;
  await appendHookAccounts(connection, ix, args.mint, poolToken, creatorToken, pool);
  await appendHookAccounts(connection, ix, args.mint, vaultToken, poolToken, vault);
  dedupeAppendedKeys(ix, named);
  return ix;
}

/** The reclaim's one hooked transfer: vault_token → creator_token, authorised
 *  by the vault. Only when the instruction carries the token residue slots. */
export async function appendBigRedReclaimHookAccounts(
  connection: Connection,
  ix: TransactionInstruction,
  args: { mint: PublicKey; creator: PublicKey; tokenProgram: PublicKey }
): Promise<TransactionInstruction> {
  const [vault] = deriveBigRedVault(args.mint);
  const tp = args.tokenProgram;
  const vaultToken = getAssociatedTokenAddressSync(args.mint, vault, true, tp);
  const creatorToken = getAssociatedTokenAddressSync(args.mint, args.creator, true, tp);
  const named = ix.keys.length;
  await appendHookAccounts(connection, ix, args.mint, vaultToken, creatorToken, vault);
  dedupeAppendedKeys(ix, named);
  return ix;
}

/* ── Big Red reads: BigRedState, QuoteConfig, and the fire plan ────────── */

/** Decode of the `BigRedState` sibling PDA (8 + 45 bytes — state.rs field
 *  order: mint, enabled, buyback_bps, target_sol, auto_fired, bump). */
export interface BigRedStateSnapshot {
  mint: string;
  enabled: boolean;
  /** The chain's split: share of each fire spent on the pure buyback, bps.
   *  ⚠️ NOT a share when `handedOver` is true: the field then holds the
   *  handed-over sentinel (65535) and must never be rendered or computed
   *  with — read `handedOver` first. */
  buybackBps: number;
  /** The creator handed this market's whole creator leg to a fee sharing
   *  config (`buyback_bps` is the sentinel). One-way: `enabled` is false and
   *  `configure_big_red` refuses every call from then on, so Big Red is
   *  unavailable on this market for good. */
  handedOver: boolean;
  /** AUTO trigger in lamports of pool reserves; 0 = MANUAL only. */
  targetSol: bigint;
  /** The terminal one-shot latch. */
  autoFired: boolean;
  bump: number;
}

const BIG_RED_STATE_ACCOUNT_LEN = 8 + 32 + 1 + 2 + 8 + 1 + 1;

export function decodeBigRedStateAccount(data: Buffer | Uint8Array): BigRedStateSnapshot | null {
  const bytes = data instanceof Buffer ? data : Buffer.from(data);
  // Exact length: Anchor allocates exactly 8 + INIT_SPACE, so a layout drift
  // fails loudly rather than reading stale trailing bytes as a latch.
  if (bytes.length !== BIG_RED_STATE_ACCOUNT_LEN) return null;
  const disc = accountDiscriminator("BigRedState");
  for (let i = 0; i < 8; i++) if (bytes[i] !== disc[i]) return null;
  const buybackBps = bytes.readUInt16LE(41);
  return {
    mint: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    enabled: bytes[40] === 1,
    buybackBps,
    handedOver: isCreatorFeesHandedOver(buybackBps),
    targetSol: bytes.readBigUInt64LE(43),
    autoFired: bytes[51] === 1,
    bump: bytes[52]!,
  };
}

/** Whether the creator has Big Red ON for this market — the one fact a trade
 *  needs before it is built. `buildBuyInstruction` / `buildSellInstruction`
 *  encode the optional `big_red_vault` slot from `bigRedEnabled`
 *  (bigRedVaultKeys): None when false, and the program then REFUSES every
 *  trade on an enabled market with BigRedVaultMissing (lib.rs, the split
 *  path and the sell path alike). The trade paths in useSigma used to omit
 *  the flag entirely, so no Big Red market could be bought or sold from the
 *  app at all (found on devnet 2026-11-07, mint GgwAgQzp…).
 *
 *  Read FRESH on every trade, never cached: `configure_big_red` can flip
 *  `enabled` at any time, unlike the split record. An unreadable or
 *  undecodable state reads as false — the program then fails the trade
 *  cleanly (BigRedVaultMissing) rather than this client guessing a vault. */
export async function readBigRedEnabled(connection: Connection, mint: PublicKey): Promise<boolean> {
  try {
    const [state] = deriveBigRedState(mint);
    const account = await connection.getAccountInfo(state, "confirmed");
    if (!account || !account.owner.equals(SIGMA_PROGRAM_ID)) return false;
    const decoded = decodeBigRedStateAccount(account.data);
    return decoded !== null && decoded.mint === mint.toBase58() && decoded.enabled;
  } catch {
    return false;
  }
}

/* ── The creator handoff (fee sharing) ─────────────────────────────────── */

/** `account:CreatorHandoff` — sha256("account:CreatorHandoff")[..8]. */
const CREATOR_HANDOFF_ACCOUNT_DISCRIMINATOR = accountDiscriminator("CreatorHandoff");
/** CreatorHandoff: 8 disc + 32 mint + 32 recipient + 1 bump (state.rs; the
 *  launchpad's unit test pins the 73 bytes and the offsets). */
export const CREATOR_HANDOFF_ACCOUNT_SIZE = 73;

/** The decoded record. `recipient` is the fee-sharing program's config for
 *  the mint: the fee recipient every venue pays from the handover on. */
export interface CreatorHandoffSnapshot {
  mint: PublicKey;
  recipient: PublicKey;
  bump: number;
}

/** Null when the bytes are not a handoff record (wrong length, wrong
 *  discriminator) — never "not handed over": the caller decides what an
 *  absent account means. */
export function decodeCreatorHandoffAccount(data: Buffer | Uint8Array): CreatorHandoffSnapshot | null {
  if (data.length !== CREATOR_HANDOFF_ACCOUNT_SIZE) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== CREATOR_HANDOFF_ACCOUNT_DISCRIMINATOR[i]) return null;
  const bytes = data instanceof Buffer ? data : Buffer.from(data);
  return {
    mint: new PublicKey(bytes.subarray(8, 40)),
    recipient: new PublicKey(bytes.subarray(40, 72)),
    bump: bytes[72]!,
  };
}

/** Where a curve trade's creator leg goes — the two facts a buy or a sell
 *  needs before it is built, from ONE batched read of the BigRedState the
 *  trade paths already read and the handoff record beside it. */
export interface CreatorLegRoute {
  /** Big Red is ON: the optional `big_red_vault` slot carries the vault. */
  bigRedEnabled: boolean;
  /** Non-null ⇔ the market was handed over AND its record was read: pass it
   *  to the builder as `handoff`. */
  handoff: CreatorHandoffSnapshot | null;
}

/** Raised by `readCreatorLegRoute` when the chain says the market IS handed
 *  over and the read could not produce its handoff record. The trade is then
 *  known to be refused on chain (HandoffAccountsMissing, 6119), so the caller
 *  must stop BEFORE the wallet prompt rather than send it. */
export class CreatorHandoffUnreadableError extends Error {
  code = "HANDOFF_RECORD_UNREADABLE" as const;
  constructor(
    msg = "This launch's creator fees are shared through a fee sharing config, and its record could not be read from the network just now. Nothing was sent — try again in a moment."
  ) {
    super(msg);
    this.name = "CreatorHandoffUnreadableError";
  }
}

/** `readBigRedEnabled`, plus the handoff. The program decides "handed over"
 *  from `BigRedState.buyback_bps` alone (the sentinel), so this does too; the
 *  record is read only for its `recipient`, in the same round trip, rather
 *  than re-deriving the config under a fee-program id this client might not
 *  have configured.
 *
 *  Read FRESH on every trade, never cached, for readBigRedEnabled's reason
 *  and one more: the handover can land between two trades. A trade built on
 *  the earlier read is refused (HandoffAccountsMissing) and the retry reads
 *  the record.
 *
 *  NEVER GUESSES "not handed over". Every handed-over market's trade depends
 *  on this read, and a trade sent without the record is refused on chain
 *  after the wallet has prompted (and, on a skip-preflight plan, after the
 *  fee is paid). So the two failures this client can know about stop the
 *  trade here instead:
 *    • an RPC failure THROWS (the caller surfaces RPC_FAILED);
 *    • the sentinel set with its record missing, foreign-owned, undecodable
 *      or for another mint (written in the same instruction, so only a
 *      lagging node shows that) throws CreatorHandoffUnreadableError.
 *  A market with NO BigRedState account (or one that is not this market's)
 *  is the legitimate "no Big Red, not handed over" answer and stays one. */
export async function readCreatorLegRoute(connection: Connection, mint: PublicKey): Promise<CreatorLegRoute> {
  const none: CreatorLegRoute = { bigRedEnabled: false, handoff: null };
  const [stateAcc, handoffAcc] = await connection.getMultipleAccountsInfo(
    [deriveBigRedState(mint)[0], deriveCreatorHandoff(mint)[0]],
    "confirmed"
  );
  if (!stateAcc || !stateAcc.owner.equals(SIGMA_PROGRAM_ID)) return none;
  const state = decodeBigRedStateAccount(stateAcc.data);
  if (!state || state.mint !== mint.toBase58()) return none;
  if (!state.handedOver) return { bigRedEnabled: state.enabled, handoff: null };
  const handoff =
    handoffAcc && handoffAcc.owner.equals(SIGMA_PROGRAM_ID) ? decodeCreatorHandoffAccount(handoffAcc.data) : null;
  // The stored mint must be this market's — the program's own check.
  if (!handoff || !handoff.mint.equals(mint)) throw new CreatorHandoffUnreadableError();
  return { bigRedEnabled: false, handoff };
}

/** Decode of the `QuoteConfig` sibling PDA (8 + 100 bytes): mint, quote_mint,
 *  quote_decimals, quote_token_program, vault_bump, big_red_vault_bump, bump.
 *  Its ABSENCE means a SOL market; a decode failure on a present account is a
 *  real problem the caller must not read as "SOL". */
export interface QuoteConfigSnapshot {
  mint: string;
  quoteMint: string;
  quoteDecimals: number;
  quoteTokenProgram: string;
}

const QUOTE_CONFIG_ACCOUNT_LEN = 8 + 32 + 32 + 1 + 32 + 1 + 1 + 1;

export function decodeQuoteConfigAccount(data: Buffer | Uint8Array): QuoteConfigSnapshot | null {
  const bytes = data instanceof Buffer ? data : Buffer.from(data);
  if (bytes.length !== QUOTE_CONFIG_ACCOUNT_LEN) return null;
  const disc = accountDiscriminator("QuoteConfig");
  for (let i = 0; i < 8; i++) if (bytes[i] !== disc[i]) return null;
  return {
    mint: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    quoteMint: new PublicKey(bytes.subarray(40, 72)).toBase58(),
    quoteDecimals: bytes[72]!,
    quoteTokenProgram: new PublicKey(bytes.subarray(73, 105)).toBase58(),
  };
}

/** Why a fire is not possible right now — the program's gate, named before
 *  a signature. The panel renders these as button titles; the keeper logs them. */
export type BigRedBlocker =
  | "DISABLED"
  | "POOL_NOT_READY"
  | "NO_TARGET"
  | "THRESHOLD_NOT_MET"
  | "AUTO_ALREADY_FIRED"
  | "LARGE_CAP"
  | "POT_BELOW_FLOOR";

/** The sentence for a blocker — shared by the hook's refusals, the panel's
 *  disabled-button titles and the keeper's log so all three say the same thing.
 *  Lives beside the plan (not in a UI module) because the keeper is Node. */
export function describeBigRedBlocker(b: BigRedBlocker): string {
  switch (b) {
    case "DISABLED":
      return "Big Red is not enabled on this launch.";
    case "POOL_NOT_READY":
      return "The token has not graduated to a DEX pool yet — Big Red fires against the pool.";
    case "NO_TARGET":
      return "No automatic trigger is set (manual only).";
    case "THRESHOLD_NOT_MET":
      return "The pool's reserves have not reached the automatic trigger.";
    case "AUTO_ALREADY_FIRED":
      return "The automatic trigger already fired — it is one-shot.";
    case "LARGE_CAP":
      return "This pool is in the LARGE fee tier right now, so only the creator may fire it (the size cap cannot protect a thin-fee pool from a permissionless crank).";
    case "POT_BELOW_FLOOR":
      return "The pot is below the minimum for a fire; top it up or wait for fees to accrue.";
  }
}

export interface BigRedFirePlan {
  /** The vault's balance above its rent floor (lamports), or the quote vault's
   *  token amount on a quote market — before the depth clamp. */
  rawPot: bigint;
  /** MAX_BIGRED_POOL_FRACTION_BPS of the pool's SOL reserves. */
  depthCap: bigint;
  /** What one fire would deploy: min(rawPot, depthCap). */
  pot: bigint;
  thresholdMet: boolean;
  /** AUTO — permissionless, one-shot, STANDARD-tier only. */
  canAutoFire: boolean;
  autoBlockers: BigRedBlocker[];
  /** MANUAL — creator or config authority; the floor yields to the clamp. */
  manualFloor: bigint;
  canManualFire: boolean;
  manualBlockers: BigRedBlocker[];
  /** reclaim_big_red's gate: disabled, or no live (migrated) pool. */
  reclaimable: boolean;
}

/**
 * The exact gate sequence of `execute_big_red` (lib.rs) and the gate of
 * `reclaim_big_red`, as a pure function over decoded chain state — shared by
 * the /api/launchpad/[mint]/bigred route, the dashboard panel and the keeper
 * so all three agree about why a fire can or cannot happen. Authorization is
 * NOT decided here: MANUAL additionally needs the cranker to be the creator or
 * the config authority, which is the caller's wallet to know.
 */
export function planBigRedFire(input: {
  state: BigRedStateSnapshot | null;
  market: { status: "active" | "graduated"; migrated: boolean } | null;
  /** `largeTier` is the tier COMPUTED from the pool's reserves and the mint's
   *  supply (dexPoolDecode.poolIsLargeCap) — what the fire's own DEX buys are
   *  charged. Never the pool account's stored `largeCap` byte, which is inert. */
  pool: { graduated: boolean; largeTier: boolean; solReserves: bigint } | null;
  rawPot: bigint;
}): BigRedFirePlan {
  const { state, market, pool, rawPot } = input;
  const poolReady = !!pool && pool.graduated;
  const depthCap = pool
    ? (pool.solReserves * BigInt(MAX_BIGRED_POOL_FRACTION_BPS)) / 10_000n
    : 0n;
  const pot = rawPot < depthCap ? rawPot : depthCap;
  const targetSol = state?.targetSol ?? 0n;
  const thresholdMet = !!pool && targetSol > 0n && pool.solReserves >= targetSol;

  const autoBlockers: BigRedBlocker[] = [];
  if (!state?.enabled) autoBlockers.push("DISABLED");
  if (!poolReady) autoBlockers.push("POOL_NOT_READY");
  if (targetSol === 0n) autoBlockers.push("NO_TARGET");
  else if (!thresholdMet) autoBlockers.push("THRESHOLD_NOT_MET");
  if (state?.autoFired) autoBlockers.push("AUTO_ALREADY_FIRED");
  if (pool?.largeTier) autoBlockers.push("LARGE_CAP");
  if (pot < MIN_BIGRED_POT_LAMPORTS) autoBlockers.push("POT_BELOW_FLOOR");

  // MANUAL: the clamp wins and the floor yields to it (lib.rs), so a pool that
  // traded down past 20 SOL can still be fired by its creator.
  const manualFloor =
    MIN_BIGRED_MANUAL_REFIRE_LAMPORTS < depthCap ? MIN_BIGRED_MANUAL_REFIRE_LAMPORTS : depthCap;
  const manualBlockers: BigRedBlocker[] = [];
  if (!state?.enabled) manualBlockers.push("DISABLED");
  if (!poolReady) manualBlockers.push("POOL_NOT_READY");
  if (pot < manualFloor || pot === 0n) manualBlockers.push("POT_BELOW_FLOOR");

  // reclaim_big_red: `!enabled || status != Graduated || !migrated`. No market
  // (or no state) is not reclaimable — there is nothing on chain to sign for.
  const reclaimable =
    !!state &&
    !!market &&
    (!state.enabled || market.status !== "graduated" || !market.migrated);

  return {
    rawPot,
    depthCap,
    pot,
    thresholdMet,
    canAutoFire: autoBlockers.length === 0,
    autoBlockers,
    manualFloor,
    canManualFire: manualBlockers.length === 0,
    manualBlockers,
    reclaimable,
  };
}

/** What every Big Red surface reads before it acts or renders — one batched
 *  RPC round trip, decoded, with the fire plan attached. */
export interface BigRedChainView {
  market: SigmaMarketSnapshot;
  state: BigRedStateSnapshot;
  /** null on a SOL market. */
  quote: BigRedQuoteLeg | null;
  /** The quote asset's decimals, for display; null on a SOL market. */
  quoteDecimals: number | null;
  pool: DexPoolSnapshot | null;
  /** The pool's fee tier, computed from its reserves and the mint's live
   *  supply as the DEX does on every swap. False with no pool. Use this — not
   *  `pool.largeCap`, the inert stored byte — for anything about the tier. */
  poolLargeTier: boolean;
  dexConfig: DexConfigSnapshot | null;
  plan: BigRedFirePlan;
  /** Lamports the dataless vault must keep (rent); the pot is what sits above. */
  rentFloor: bigint;
  vaultLamports: bigint;
}

export type BigRedChainRead =
  | { ok: true; view: BigRedChainView }
  | { ok: false; reason: "MARKET_NOT_FOUND" | "BIG_RED_STATE_MISSING" | "QUOTE_CONFIG_UNREADABLE" };

/**
 * The chain's view of a launch's Big Red — the dashboard route, the hook, the
 * keeper and the cron all read through this one function so they cannot
 * disagree about the pot or about why a fire is blocked. RPC failures THROW
 * (the callers decide whether that is a 503 or a TxError); a missing market
 * or state is a RESULT, not an exception, because "this launch has no Big
 * Red" is an answer the panel renders.
 *
 * The DEX decoders are imported lazily: dexPoolDecode.ts imports this module
 * for its discriminators, so a static import back would be a load-order cycle
 * whose module-level consts hit the TDZ. The dynamic import resolves after
 * both modules have evaluated, which is the only time this is called anyway.
 */
export async function readBigRedChainView(
  connection: Connection,
  mint: PublicKey
): Promise<BigRedChainRead> {
  const { decodePoolAccount, decodeDexConfigAccount, decodeMintSupply, poolIsLargeCap } = await import(
    "./dexPoolDecode"
  );
  const [marketPda] = deriveSigmaMarket(mint);
  const [statePda] = deriveBigRedState(mint);
  const [vaultPda] = deriveBigRedVault(mint);
  const [quoteConfigPda] = deriveSigmaQuoteConfig(mint);
  const poolPda = bigRedDexPool(mint);
  const dexConfigPda = bigRedDexConfig();
  const [infos, rentFloor] = await Promise.all([
    connection.getMultipleAccountsInfo(
      // The mint and the DEX's pool_quote ride in the same read: the pool's
      // fee tier is decided from its reserves, the mint's live supply and
      // whether it is a pair pool, all as of one slot.
      [marketPda, statePda, vaultPda, quoteConfigPda, poolPda, dexConfigPda, mint, bigRedDexPoolQuote(mint)],
      "confirmed"
    ),
    connection.getMinimumBalanceForRentExemption(0, "confirmed").then(BigInt),
  ]);
  const [marketAcc, stateAcc, vaultAcc, quoteAcc, poolAcc, dexCfgAcc, mintAcc, dexPoolQuoteAcc] = infos;
  const market = marketAcc ? decodeMarketAccount(marketAcc.data) : null;
  if (!market) return { ok: false, reason: "MARKET_NOT_FOUND" };
  // create_launch initialises the sibling for every launch, Big Red on or off,
  // so a market with none predates the merged program.
  const state = stateAcc ? decodeBigRedStateAccount(stateAcc.data) : null;
  if (!state) return { ok: false, reason: "BIG_RED_STATE_MISSING" };
  // Denomination: ABSENCE of the QuoteConfig is SOL. A present account that
  // does not decode is a real problem, not SOL — guessing would send a SOL
  // top-up at a market whose fire spends tokens.
  let quote: BigRedQuoteLeg | null = null;
  let quoteDecimals: number | null = null;
  if (quoteAcc) {
    const qc = decodeQuoteConfigAccount(quoteAcc.data);
    if (!qc) return { ok: false, reason: "QUOTE_CONFIG_UNREADABLE" };
    quote = {
      quoteMint: new PublicKey(qc.quoteMint),
      quoteTokenProgram: new PublicKey(qc.quoteTokenProgram),
    };
    quoteDecimals = qc.quoteDecimals;
  }
  // Owner checks: the DEX Config shares its discriminator with the launchpad's,
  // and a Pool-sized stranger would decode just as happily.
  const pool =
    poolAcc && poolAcc.owner.equals(BIG_RED_DEX_PROGRAM_ID) ? decodePoolAccount(poolAcc.data) : null;
  const dexConfig =
    dexCfgAcc && dexCfgAcc.owner.equals(BIG_RED_DEX_PROGRAM_ID)
      ? decodeDexConfigAccount(dexCfgAcc.data)
      : null;
  // The pot lives where the fee leg accrued: lamports above rent on the
  // SystemAccount vault, or the quote token vault's balance.
  const vaultLamports = vaultAcc ? BigInt(vaultAcc.lamports) : 0n;
  let rawPot = 0n;
  if (quote) {
    const [qv] = deriveBigRedQuoteVault(mint);
    const qvAcc = await connection.getAccountInfo(qv, "confirmed");
    // SPL token account layout: mint[32] owner[32] amount[8] — shared by legacy
    // and Token-2022 (extensions follow the base 165 bytes).
    rawPot = qvAcc && qvAcc.data.length >= 72 ? qvAcc.data.readBigUInt64LE(64) : 0n;
  } else {
    const above = vaultLamports - rentFloor;
    rawPot = above > 0n ? above : 0n;
  }
  // The tier the fire's DEX buys would be charged: graduated, not a pair pool
  // (the program's own test is a non-empty pool_quote), and at or above the
  // lamport line by reserves × supply. An unreadable mint reads as STANDARD.
  const poolLargeTier = pool
    ? poolIsLargeCap(
        pool,
        decodeMintSupply(mintAcc?.data),
        !!dexPoolQuoteAcc && dexPoolQuoteAcc.data.length > 0
      )
    : false;
  const plan = planBigRedFire({
    state,
    market: { status: market.status, migrated: market.migrated },
    pool: pool
      ? { graduated: pool.graduated, largeTier: poolLargeTier, solReserves: pool.solReserves }
      : null,
    rawPot,
  });
  return {
    ok: true,
    view: { market, state, quote, quoteDecimals, pool, poolLargeTier, dexConfig, plan, rentFloor, vaultLamports },
  };
}

/** sigma_predictions::create_market — no args. The market_id is
 *  passed as an account so the PDA derivation is deterministic. */
export function buildCreatePredictionMarketData(): Uint8Array {
  return instructionDiscriminator("create_market");
}

/** sigma_predictions::buy — args: `side: u8, sol_in: u64`. */
export function buildPredictionBuyData(side: number, solInLamports: bigint): Uint8Array {
  return concatBytes(
    instructionDiscriminator("buy"),
    encodeU8(side),
    encodeU64(solInLamports)
  );
}

/** sigma_predictions::sell — args: `side: u8, tokens_in: u64`. */
export function buildPredictionSellData(side: number, tokensIn: bigint): Uint8Array {
  return concatBytes(
    instructionDiscriminator("sell"),
    encodeU8(side),
    encodeU64(tokensIn)
  );
}

/* ── Re-exports the rest of the codebase pulls in ────────────── */
export { SystemProgram, SYSVAR_RENT_PUBKEY };

/* ── Internal SHA-256 ─────────────────────────────────────────
 *
 * We use Node's `crypto` when available (API routes + indexer worker)
 * and fall back to a pure-JS SHA-256 when the module is bundled into
 * the browser. The pure-JS path is loaded lazily so the bundle stays
 * tiny when the browser side never actually hashes (cached
 * discriminators from the lazy first call cover every browser
 * roundtrip).
 *
 * The implementation is the standard FIPS 180-4 algorithm. Vetted
 * against test vectors at build-time by the tsc compile step (the
 * cache assert in `instructionDiscriminator` would explode if the
 * hashes ever drifted).
 */
function sha256(input: string): Uint8Array {
  // Server-side fast path — Node ≥18 has `crypto.subtle` AND `crypto.
  // createHash`. We prefer createHash (synchronous, no Promise).
  if (typeof window === "undefined") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const crypto = require("crypto");
    return Uint8Array.from(crypto.createHash("sha256").update(input).digest());
  }
  // Browser path — pure-JS implementation. Inlined so we don't ship
  // an extra dependency. The k constants + initial hash are the
  // standard SHA-256 ones from the FIPS spec.
  return sha256Pure(new TextEncoder().encode(input));
}

function sha256Pure(msg: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  // Padding: append 0x80, fill with 0x00 until length ≡ 56 mod 64,
  // then append the 64-bit big-endian message length in bits.
  const bitLen = BigInt(msg.length) * 8n;
  const padLen = (msg.length + 9 + 63) & ~63;
  const padded = new Uint8Array(padLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padLen - 8, bitLen, false /* big-endian */);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);

  const W = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) W[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15]!, 7) ^ rotr(W[t - 15]!, 18) ^ (W[t - 15]! >>> 3);
      const s1 = rotr(W[t - 2]!, 17) ^ rotr(W[t - 2]!, 19) ^ (W[t - 2]! >>> 10);
      W[t] = (W[t - 16]! + s0 + W[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (h! + S1 + ch + K[t]! + W[t]!) >>> 0;
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const mj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e;
      e = (d! + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0]! + a!) >>> 0;
    H[1] = (H[1]! + b!) >>> 0;
    H[2] = (H[2]! + c!) >>> 0;
    H[3] = (H[3]! + d!) >>> 0;
    H[4] = (H[4]! + e!) >>> 0;
    H[5] = (H[5]! + f!) >>> 0;
    H[6] = (H[6]! + g!) >>> 0;
    H[7] = (H[7]! + h!) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i]!, false);
  return out;
}

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
