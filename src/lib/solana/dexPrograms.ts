// sigma-dex (constant-product AMM) program address + PDA derivation +
// instruction builders. Mirrors the conventions in ./programs.ts (the
// launchpad client): hand-rolled borsh, computed Anchor discriminators, no
// @coral-xyz/anchor at runtime. Server-safe (imported by the hook + any
// Node smoke test) — depends only on @solana/web3.js + @solana/spl-token +
// the shared encoders in ./programs.
//
// Account-meta order in every builder MUST match the program's
// #[derive(Accounts)] structs in programs/sigma-dex/src/lib.rs exactly.

import {
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  instructionDiscriminator,
  encodeU64,
  encodeU8,
  concatBytes,
} from "./programs";
import { pickProgramId } from "@/lib/solana/programIds";

/* ── Program ID ──────────────────────────────────────────────── */
//
// sigma-dex is a SEPARATE program from the launchpad (distinct declare_id).
// Resolved from NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID; falls back to
// PublicKey.default (the "not configured" sentinel) when unset/invalid so the
// module stays evaluable. Gate DEX actions on isDexConfigured() — until the
// program is deployed (devnet) and the env key is set, trading is disabled.

const SENTINEL_PUBKEY = PublicKey.default;

function tryParseDexPubkey(raw: string | undefined): PublicKey | null {
  if (!raw) {
    // eslint-disable-next-line no-console
    console.warn(
      "[sigma/dex] NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID is not set. Post-graduation " +
        "DEX swaps/liquidity are disabled until you fill this in (after the " +
        "sigma-dex program is deployed). See .env.example."
    );
    return null;
  }
  try {
    const pk = new PublicKey(raw);
    if (pk.toBytes().length !== 32) return null;
    return pk;
  } catch {
    // eslint-disable-next-line no-console
    console.warn(`[sigma/dex] NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID="${raw}" is not a valid pubkey.`);
    return null;
  }
}

const PARSED_DEX = tryParseDexPubkey(pickProgramId("NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID", process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID, process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET) ?? undefined);

/** sigma-dex program ID. Sentinel (PublicKey.default) when unconfigured —
 *  check isDexConfigured() before building/sending DEX instructions. */
export const DEX_PROGRAM_ID = PARSED_DEX ?? SENTINEL_PUBKEY;

/** True when the DEX program ID env var is set to a real value. */
export function isDexConfigured(): boolean {
  return PARSED_DEX !== null;
}

/** Env keys that resolved to the sentinel — for a "configure these" UI hint. */
export function missingDexEnvKeys(): string[] {
  return PARSED_DEX === null ? ["NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID"] : [];
}

/* ── PDA derivation (seeds mirror programs/sigma-dex/src/constants.rs) ── */

/** Global config singleton — ["config"]. */
export function deriveDexConfig(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("config")], DEX_PROGRAM_ID);
}

/** SOL/token pool — ["pool", token_mint]. Holds SOL reserves as lamports and
 *  is the authority of the pool vault + LP mint. */
export function deriveDexPool(tokenMint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool"), tokenMint.toBuffer()],
    DEX_PROGRAM_ID
  );
}

/** LP mint — ["lp_mint", token_mint] (authority = pool PDA). */
export function deriveDexLpMint(tokenMint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("lp_mint"), tokenMint.toBuffer()],
    DEX_PROGRAM_ID
  );
}

/** Pool token vault — the pool PDA's associated token account for the mint. */
export function deriveDexPoolVault(
  tokenMint: PublicKey,
  pool: PublicKey,
  /** ⚠️ THE ATA ADDRESS DEPENDS ON THE TOKEN PROGRAM. `getAssociatedTokenAddressSync`
   *  defaults to legacy TOKEN_PROGRAM_ID, so for a Token-2022 mint it silently
   *  returns an address that is NOT the real ATA — no throw, just the wrong
   *  pubkey. The program then rejects it on the `associated_token::` constraint
   *  with an error naming the account rather than the cause. Pass the mint's
   *  actual owner whenever it might not be legacy. */
  tokenProgram: PublicKey = TOKEN_PROGRAM_ID
): PublicKey {
  return getAssociatedTokenAddressSync(tokenMint, pool, true /* allowOwnerOffCurve */, tokenProgram);
}

/* ── Instruction builders ────────────────────────────────────── */
//
// Optional accounts (creator, referrer): Anchor represents a `None` optional
// account by passing the PROGRAM ID as that account's key. So an omitted
// recipient is encoded as DEX_PROGRAM_ID; a present one as the real (writable)
// recipient. See programs/sigma-dex/src/lib.rs `Swap`.

/** ["pool_quote", mint] on the DEX. Absent on chain => the pool is
 *  SOL-denominated; the program reads its EMPTINESS, so it is always sent. */
function poolQuotePda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_quote"), mint.toBuffer()],
    DEX_PROGRAM_ID
  )[0];
}

/** ["pool_quote_vault", mint] — where a quote pool holds its pair asset. */
export function deriveDexPoolQuoteVault(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_quote_vault"), mint.toBuffer()],
    DEX_PROGRAM_ID
  )[0];
}

const OPTIONAL_NONE = (): { pubkey: PublicKey; isSigner: boolean; isWritable: boolean } => ({
  pubkey: DEX_PROGRAM_ID,
  isSigner: false,
  isWritable: false,
});

const KEY = (
  pubkey: PublicKey,
  isWritable: boolean
): { pubkey: PublicKey; isSigner: boolean; isWritable: boolean } => ({
  pubkey,
  isSigner: false,
  isWritable,
});

/**
 * The resolved quote leg of a QUOTE-DENOMINATED pool.
 *
 * ⚠️ WITHOUT THIS, THESE BUILDERS COULD NOT EXPRESS A QUOTE TRADE AT ALL.
 * Every quote slot was hardcoded to OPTIONAL_NONE(), so on a pool whose
 * ["pool_quote", mint] account EXISTS the program took its quote branch, found
 * None where it needed `quote_mint` / `user_quote` / `pool_quote_vault` /
 * `quote_token_program`, and reverted with QuoteVaultMissing. Every swap, every
 * add_liquidity, every remove_liquidity. The web client simply had no quote path.
 *
 * It survived three reviews because it is unreachable today:
 * TRANSPORT_SUPPORT.solana.nonNative is false, so no quote market can be created
 * through the product. That makes it a "the flag cannot be flipped" defect rather
 * than a live one — and verify-client-ordinals was satisfied by the slot COUNT
 * being right while the capability was absent.
 *
 * ONE OBJECT, NOT SEVEN OPTIONAL ARGUMENTS, deliberately: a caller cannot supply
 * half a quote leg. Omit it for a SOL pool and every slot is None, which is the
 * pre-existing behaviour byte for byte.
 *
 * `quoteMint` and `quoteTokenProgram` come from the pool's PoolQuote account —
 * read them, never assume. The fee-leg accounts are the token accounts of the
 * WALLETS in the matching slots, and each must be present exactly when its wallet
 * is: the program pairs them (`if let (Some(cq), Some(c))`), so a creatorQuote
 * with no creator is a wasted slot and a creator with no creatorQuote reverts.
 */
export type DexQuoteLeg = {
  quoteMint: PublicKey;
  quoteTokenProgram: PublicKey;
  /** The trader's token account for `quoteMint`. */
  userQuote: PublicKey;
  /** Treasury's token account — swap only; the DEX pins it to Config.treasury. */
  treasuryQuote?: PublicKey | null;
  /** Creator's token account — swap only, and only when `creator` is passed. */
  creatorQuote?: PublicKey | null;
  /** Referrer's token account — swap only, and only when `referrer` is passed. */
  referrerQuote?: PublicKey | null;
};

/** sigma_dex::swap(amount_in: u64, min_out: u64, sol_to_token: bool).
 *  `sol_to_token`: true = BUY (pay SOL, get token); false = SELL.
 *  `treasury` must equal Config.treasury; `creator` must equal Pool.creator
 *  (omit for permissionless pools — its share folds to House, the one fold
 *  that survives, because a Tier-2 pool has `creator = Pubkey::default()` and
 *  so no creator to return it to); `referrer` is the app-supplied referral
 *  recipient (omit / self → the slice stays with the CREATOR, NOT with House —
 *  `compute_fees` adds it to the creator leg on every non-`Payable` state). */
export function buildSwapInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  /** User's ATA for `mint`. */
  userToken: PublicKey;
  treasury: PublicKey;
  creator?: PublicKey | null;
  referrer?: PublicKey | null;
  amountIn: bigint;
  minOut: bigint;
  solToToken: boolean;
  /** Token program that owns `mint`. Defaults to legacy TOKEN_PROGRAM_ID.
   *  A pool is single-token-program, so this one value covers the token mint,
   *  the LP mint and both derived ATAs. */
  tokenProgram?: PublicKey;
  /** Present ONLY for a quote-denominated pool. See DexQuoteLeg. */
  quote?: DexQuoteLeg | null;
}): TransactionInstruction {
  const [config] = deriveDexConfig();
  const [pool] = deriveDexPool(args.mint);
  // The pool vault is the pool PDA's ATA, and an ATA address depends on the
  // token program (see deriveDexPoolVault). This used to omit the argument,
  // so a Token-2022 pool got the LEGACY-derived address here while the
  // liquidity builders below derived the right one — a swap on such a pool
  // failed the `associated_token::` constraint naming pool_token. Legacy
  // pools are unchanged: the default is the same program the omission chose.
  const poolToken = deriveDexPoolVault(args.mint, pool, args.tokenProgram ?? TOKEN_PROGRAM_ID);
  const q = args.quote ?? null;
  return new TransactionInstruction({
    programId: DEX_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: poolToken, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.treasury, isSigner: false, isWritable: true },
      args.creator
        ? { pubkey: args.creator, isSigner: false, isWritable: true }
        : OPTIONAL_NONE(),
      args.referrer
        ? { pubkey: args.referrer, isSigner: false, isWritable: true }
        : OPTIONAL_NONE(),
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      // ── Phase I quote side (slots 11-18) ──
      // `pool_quote` is REQUIRED and derivable; its EMPTINESS is what tells the
      // program the pool is SOL-denominated, so it is always sent. The seven
      // after it are optional and sent as OPTIONAL_NONE on a SOL pool.
      //
      // ⚠️ THESE EXIST BECAUSE verify-client-ordinals CAUGHT THEIR ABSENCE.
      // The program grew to 19 accounts and this builder still sent 11. Anchor
      // matches POSITIONALLY, so the gate's own words apply: "every slot from
      // the first difference onward is wrong and the failure surfaces as a
      // seed/constraint error naming an account that is not the problem."
      { pubkey: poolQuotePda(args.mint), isSigner: false, isWritable: false },
      // 12 pool_quote_vault — the pool's own vault, derivable, WRITABLE: both
      //    legs of a quote swap move through it.
      q ? KEY(deriveDexPoolQuoteVault(args.mint), true) : OPTIONAL_NONE(),
      // 13 quote_mint — read off PoolQuote, never assumed.
      q ? KEY(q.quoteMint, false) : OPTIONAL_NONE(),
      // 14 user_quote — the trader pays or is paid here.
      q ? KEY(q.userQuote, true) : OPTIONAL_NONE(),
      // 15-17 the fee legs. Each is present exactly when its WALLET is, because
      //    the program pairs them; a quote account whose wallet slot is None is
      //    never read, and a wallet whose quote account is None reverts.
      q && q.treasuryQuote ? KEY(q.treasuryQuote, true) : OPTIONAL_NONE(),
      q && args.creator && q.creatorQuote ? KEY(q.creatorQuote, true) : OPTIONAL_NONE(),
      q && args.referrer && q.referrerQuote ? KEY(q.referrerQuote, true) : OPTIONAL_NONE(),
      // 18 quote_token_program — the pool's, from PoolQuote. NOT `tokenProgram`:
      //    that one owns the LAUNCH mint, and a quote pool can pair a legacy-SPL
      //    launch with a Token-2022 quote asset or the reverse.
      q ? KEY(q.quoteTokenProgram, false) : OPTIONAL_NONE(),
    ],
    data: Buffer.from(
      concatBytes(
        instructionDiscriminator("swap"),
        encodeU64(args.amountIn),
        encodeU64(args.minOut),
        encodeU8(args.solToToken ? 1 : 0)
      )
    ),
  });
}

/** Accounts shared by add_liquidity / remove_liquidity (ModifyLiquidity). */
function modifyLiquidityKeys(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  tokenProgram?: PublicKey;
  /** Present ONLY for a quote-denominated pool. See DexQuoteLeg. Only
   *  `quoteMint`, `quoteTokenProgram` and `userQuote` are read here — the fee
   *  legs belong to swap. */
  quote?: DexQuoteLeg | null;
}) {
  const [config] = deriveDexConfig();
  const [pool] = deriveDexPool(args.mint);
  const [lpMint] = deriveDexLpMint(args.mint);
  // ⚠️ A POOL IS SINGLE-TOKEN-PROGRAM, BY CONSTRUCTION. `init_pool` creates the
  // LP mint under the same `token_program` the token vault is checked against,
  // so the token mint and the LP mint always belong to the SAME program and one
  // value derives both ATAs. That is what makes one `token_program` account
  // enough for an instruction that touches two different mints.
  const tokenProgram = args.tokenProgram ?? TOKEN_PROGRAM_ID;
  const poolToken = deriveDexPoolVault(args.mint, pool, tokenProgram);
  // WAS MISSING ITS programId ARGUMENT — the silent-wrong-address bug above.
  const userLp = getAssociatedTokenAddressSync(lpMint, args.user, false, tokenProgram);
  return [
    { pubkey: config, isSigner: false, isWritable: false },
    { pubkey: pool, isSigner: false, isWritable: true },
    { pubkey: args.mint, isSigner: false, isWritable: false },
    { pubkey: lpMint, isSigner: false, isWritable: true },
    { pubkey: poolToken, isSigner: false, isWritable: true },
    { pubkey: args.user, isSigner: true, isWritable: true },
    { pubkey: args.userToken, isSigner: false, isWritable: true },
    { pubkey: userLp, isSigner: false, isWritable: true },
    { pubkey: tokenProgram, isSigner: false, isWritable: false },
    { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    // ── Phase I quote side (slots 11-15) ──
    // `pool_quote` is REQUIRED and derivable; the program reads its EMPTINESS
    // to choose the lamport or token path.
    //
    // ⚠️ AND remove_liquidity DOES MOVE THE QUOTE SIDE NOW.
    // This comment used to say it "never moves the quote side" and that the
    // slots only had to line up. That stopped being true at 35e6bbf2, which
    // branched remove_liquidity because LP on a quote pool was otherwise
    // unredeemable — the withdrawal pays the quote leg out of
    // pool_quote_vault. Both callers therefore need a real quote leg on a quote
    // pool, not a placeholder, which is exactly what the old wording would have
    // told the next reader they could skip.
    { pubkey: poolQuotePda(args.mint), isSigner: false, isWritable: false },
    // 12 pool_quote_vault — WRITABLE: add_liquidity deposits into it and
    //    remove_liquidity pays out of it.
    args.quote ? KEY(deriveDexPoolQuoteVault(args.mint), true) : OPTIONAL_NONE(),
    // 13 quote_mint, from PoolQuote.
    args.quote ? KEY(args.quote.quoteMint, false) : OPTIONAL_NONE(),
    // 14 user_quote — the provider's side of the deposit or withdrawal.
    args.quote ? KEY(args.quote.userQuote, true) : OPTIONAL_NONE(),
    // 15 quote_token_program — the QUOTE asset's, not `tokenProgram`.
    args.quote ? KEY(args.quote.quoteTokenProgram, false) : OPTIONAL_NONE(),
  ];
}

/** sigma_dex::add_liquidity(sol_in, max_token_in, min_lp_out). */
export function buildAddLiquidityInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  solIn: bigint;
  maxTokenIn: bigint;
  minLpOut: bigint;
  /** Token program that owns `mint`; defaults to legacy TOKEN_PROGRAM_ID. */
  tokenProgram?: PublicKey;
  /** Present ONLY for a quote-denominated pool. Passed straight through to
   *  modifyLiquidityKeys; see DexQuoteLeg. */
  quote?: DexQuoteLeg | null;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: DEX_PROGRAM_ID,
    keys: modifyLiquidityKeys(args),
    data: Buffer.from(
      concatBytes(
        instructionDiscriminator("add_liquidity"),
        encodeU64(args.solIn),
        encodeU64(args.maxTokenIn),
        encodeU64(args.minLpOut)
      )
    ),
  });
}

/** sigma_dex::remove_liquidity(lp_in, min_sol_out, min_token_out). */
export function buildRemoveLiquidityInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  lpIn: bigint;
  minSolOut: bigint;
  minTokenOut: bigint;
  /** Token program that owns `mint`; defaults to legacy TOKEN_PROGRAM_ID. */
  tokenProgram?: PublicKey;
  /** Present ONLY for a quote-denominated pool. Passed straight through to
   *  modifyLiquidityKeys; see DexQuoteLeg. */
  quote?: DexQuoteLeg | null;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: DEX_PROGRAM_ID,
    keys: modifyLiquidityKeys(args),
    data: Buffer.from(
      concatBytes(
        instructionDiscriminator("remove_liquidity"),
        encodeU64(args.lpIn),
        encodeU64(args.minSolOut),
        encodeU64(args.minTokenOut)
      )
    ),
  });
}

/** sigma_dex::init_pool() — PERMISSIONLESS; `payer` funds the rent of the
 *  pool record, its LP mint and the pool's token vault (about 0.006 SOL in
 *  all). No arguments, ten accounts, in the order of `InitPool`.
 *
 *  This is the middle step of a graduation (founder decision 2026-11-15: the
 *  client that sells a curve out, or anyone on the token's page, sends
 *  graduate → init_pool → migrate; see src/lib/solana/graduation.ts). The pool
 *  it creates is EMPTY and un-graduated: nothing can trade against it or add
 *  liquidity to it until the launchpad's `migrate` seeds it, so creating one
 *  early grants nothing.
 *
 *  `tokenProgram` is the program that owns `mint`. It is NOT defaulted here,
 *  unlike the swap builders: the vault's address is an ATA derived under it,
 *  every post-pivot launch mint is Token-2022, and a legacy default would
 *  build an instruction the program refuses on its `associated_token`
 *  constraint with an error naming the account instead of the cause. */
export function buildInitPoolInstruction(args: {
  mint: PublicKey;
  payer: PublicKey;
  tokenProgram: PublicKey;
}): TransactionInstruction {
  const [config] = deriveDexConfig();
  const [pool] = deriveDexPool(args.mint);
  const [lpMint] = deriveDexLpMint(args.mint);
  return new TransactionInstruction({
    programId: DEX_PROGRAM_ID,
    keys: [
      // Writable: init_pool increments Config.pool_count.
      KEY(config, true),
      KEY(pool, true),
      KEY(args.mint, false),
      KEY(lpMint, true),
      KEY(deriveDexPoolVault(args.mint, pool, args.tokenProgram), true),
      { pubkey: args.payer, isSigner: true, isWritable: true },
      KEY(args.tokenProgram, false),
      KEY(ASSOCIATED_TOKEN_PROGRAM_ID, false),
      KEY(SystemProgram.programId, false),
      KEY(SYSVAR_RENT_PUBKEY, false),
    ],
    data: Buffer.from(instructionDiscriminator("init_pool")),
  });
}
