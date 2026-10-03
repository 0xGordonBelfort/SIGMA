// sigma_launchpad::create_launch_gold — the client builder, mirroring
// buildCreateLaunchMarketingInstruction in src/lib/solana/programs.ts
// (docs/TOKEN_CONTRACTS_SPEC.md §3). Lives beside the Gold PDAs rather than in
// programs.ts so the Gold surface is one directory and programs.ts gains no
// Gold import of its own.
//
// ⚠️ THE MINT IS NOT A SIGNER HERE, UNLIKE create_launch. The program does
// not `init` the mint: it must already exist as a Token-2022 mint carrying
// exactly the sigma-gold TransferHook extension (authority None) with
// `market` as its mint authority, created by the client three instructions
// earlier in the SAME transaction (SystemProgram.createAccount, where the
// mint keypair signs · initializeTransferHook · initializeMint2) — see
// useSigma.createGoldLaunch. The program then checks the mint is fresh and
// hooked by the right program, CPIs the Gold program's `initialize`, mints
// the curve's full supply into `vault_token` and revokes the authority.

import { PublicKey, SYSVAR_RENT_PUBKEY, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import {
  MAX_LAUNCH_DELAY_SECONDS,
  SIGMA_PROGRAM_ID,
  concatBytes,
  deriveBigRedState,
  deriveSigmaConfig,
  deriveSigmaMarket,
  deriveSigmaVault,
  deriveSigmaVaultAuthority,
  encodeU32,
  encodeU8,
  instructionDiscriminator,
} from "@/lib/solana/programs";
import { MAX_HOUR_UTC } from "@/lib/gold/encode";
import {
  GoldProgramNotConfiguredError,
  extraAccountMetasPda,
  goldConfigPda,
  goldProgramId,
  goldVaultPda,
  isGoldProgramConfigured,
} from "@/lib/gold/pda";

const IX_CREATE_LAUNCH_GOLD_DISCRIMINATOR = instructionDiscriminator("create_launch_gold");

/** Named accounts of create_launch_gold, in IDL order. */
export const CREATE_LAUNCH_GOLD_ACCOUNT_COUNT = 14;

/** sigma_launchpad::create_launch_gold(mode: LaunchMode, whitelist_root:
 *  [u8;32], delay_seconds: u32, hour_utc: u8) — 8 + 1 + 32 + 4 + 1 = 46 data
 *  bytes. `token_program` is pinned to Token-2022: only a Token-2022 mint can
 *  carry the hook, and the program refuses any other program id. */
export function buildCreateLaunchGoldInstruction(args: {
  mint: PublicKey;
  creator: PublicKey;
  /** LAUNCH_MODE_* byte (programs.ts). PresaleFixed is refused on chain: a
   *  fixed raise charges no trade fee, so there is no creator leg to reflect. */
  mode: number;
  /** 32 raw bytes; ZERO_WHITELIST_ROOT for non-whitelist launches. */
  whitelistRoot: Uint8Array;
  /** Launch timer in seconds, 0..MAX_LAUNCH_DELAY_SECONDS. */
  delaySeconds: number;
  /** The creator's hour, UTC 0..23, in which the creator leg is not charged. */
  hourUtc: number;
}): TransactionInstruction {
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
  // The program's GoldHourOutOfRange, refused before a signature.
  if (!Number.isInteger(args.hourUtc) || args.hourUtc < 0 || args.hourUtc > MAX_HOUR_UTC) {
    throw new Error(`hourUtc must be an integer in 0..${MAX_HOUR_UTC}, got ${args.hourUtc}`);
  }
  // The Gold program id is named as an account and seeds three PDAs below.
  // A sentinel would hand Anchor the System Program as `Program<SigmaGold>`
  // and fail after the wallet prompt.
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      // 0-6: the create_launch prefix, one difference — the mint does not sign.
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: args.mint, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: args.creator, isSigner: true, isWritable: true },
      { pubkey: deriveBigRedState(args.mint)[0], isSigner: false, isWritable: true },
      // 7-9: the Gold program's PDAs, derived under ITS id — all created by
      // the CPI (rent from `creator`), so all writable.
      { pubkey: goldConfigPda(args.mint), isSigner: false, isWritable: true },
      { pubkey: goldVaultPda(args.mint), isSigner: false, isWritable: true },
      { pubkey: extraAccountMetasPda(args.mint), isSigner: false, isWritable: true },
      // 10: the program the handler CPIs, pinned by address on chain.
      { pubkey: goldProgramId(), isSigner: false, isWritable: false },
      // 11-13
      { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        IX_CREATE_LAUNCH_GOLD_DISCRIMINATOR,
        encodeU8(args.mode),
        args.whitelistRoot,
        encodeU32(args.delaySeconds),
        encodeU8(args.hourUtc)
      )
    ),
  });
}
