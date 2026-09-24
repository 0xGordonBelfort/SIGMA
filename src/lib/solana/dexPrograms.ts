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

const OPTIONAL_NONE = (): { pubkey: PublicKey; isSigner: boolean; isWritable: boolean } => ({
  pubkey: DEX_PROGRAM_ID,
  isSigner: false,
  isWritable: false,
});

/** sigma_dex::swap(amount_in: u64, min_out: u64, sol_to_token: bool).
 *  `sol_to_token`: true = BUY (pay SOL, get token); false = SELL.
 *  `treasury` must equal Config.treasury; `creator` must equal Pool.creator
 *  (omit for permissionless pools — its share folds to House); `referrer` is
 *  the app-supplied referral recipient (omit / self → folds to House). */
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
}): TransactionInstruction {
  const [config] = deriveDexConfig();
  const [pool] = deriveDexPool(args.mint);
  const poolToken = deriveDexPoolVault(args.mint, pool);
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
      OPTIONAL_NONE(),
      OPTIONAL_NONE(),
      OPTIONAL_NONE(),
      OPTIONAL_NONE(),
      OPTIONAL_NONE(),
      OPTIONAL_NONE(),
      OPTIONAL_NONE(),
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
    // to choose the lamport or token path. 12-15 are optional, sent as the
    // program-id sentinel on a SOL pool.
    //
    // remove_liquidity shares ModifyLiquidity and carries these too, even
    // though it never moves the quote side: the account LIST is shared, so the
    // slots must line up whether or not the handler reads them.
    { pubkey: poolQuotePda(args.mint), isSigner: false, isWritable: false },
    OPTIONAL_NONE(),
    OPTIONAL_NONE(),
    OPTIONAL_NONE(),
    OPTIONAL_NONE(),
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
