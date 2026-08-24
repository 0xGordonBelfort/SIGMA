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
export function deriveDexPoolVault(tokenMint: PublicKey, pool: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(tokenMint, pool, true /* allowOwnerOffCurve */);
}

/* ── Instruction builders ────────────────────────────────────── */
//
// Optional accounts (creator, referrer): Anchor represents a `None` optional
// account by passing the PROGRAM ID as that account's key. So an omitted
// recipient is encoded as DEX_PROGRAM_ID; a present one as the real (writable)
// recipient. See programs/sigma-dex/src/lib.rs `Swap`.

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
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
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
}) {
  const [config] = deriveDexConfig();
  const [pool] = deriveDexPool(args.mint);
  const [lpMint] = deriveDexLpMint(args.mint);
  const poolToken = deriveDexPoolVault(args.mint, pool);
  const userLp = getAssociatedTokenAddressSync(lpMint, args.user);
  return [
    { pubkey: config, isSigner: false, isWritable: false },
    { pubkey: pool, isSigner: false, isWritable: true },
    { pubkey: args.mint, isSigner: false, isWritable: false },
    { pubkey: lpMint, isSigner: false, isWritable: true },
    { pubkey: poolToken, isSigner: false, isWritable: true },
    { pubkey: args.user, isSigner: true, isWritable: true },
    { pubkey: args.userToken, isSigner: false, isWritable: true },
    { pubkey: userLp, isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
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
