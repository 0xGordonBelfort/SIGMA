// Client instruction builders for the diamonds-settlement Anchor program.
//
// Self-contained (honors the "all diamond code in diamonds files, never import
// Fable 5" rule): its own hand-rolled Borsh encoders + hardcoded Anchor
// discriminators, mirroring the house pattern (src/lib/solana/programs.ts) in
// STYLE only. No Anchor runtime in the bundle.
//
// Program: src/lib/diamonds/onchain/program (id 7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J).
// Account orders below MATCH the #[derive(Accounts)] contexts in that program's
// lib.rs exactly. Settlement design: ./SETTLEMENT.md.
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { pickProgramId } from "@/lib/solana/programIds";
import { DIAMONDS_NETWORK } from "./config";

// ─────────────────────────────────────────────────────────────────────────────
// Program ids
// ─────────────────────────────────────────────────────────────────────────────

/** Deployed (devnet) program id — matches declare_id! + the deploy keypair. */
const DEFAULT_SETTLEMENT_PROGRAM_ID =
  "7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J";

function parseProgramId(): { id: PublicKey; fromEnv: boolean } {
  const raw = pickProgramId("NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID", process.env.NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID, process.env.NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID_MAINNET) ?? undefined;
  if (raw && raw.length > 0) {
    try {
      return { id: new PublicKey(raw), fromEnv: true };
    } catch {
      // fall through to the default
    }
  }
  return { id: new PublicKey(DEFAULT_SETTLEMENT_PROGRAM_ID), fromEnv: false };
}

const _parsed = parseProgramId();
export const DIAMONDS_SETTLEMENT_PROGRAM_ID: PublicKey = _parsed.id;

/** True only where this program is actually reachable: either the id came from
 *  env (so it names the active cluster explicitly), or we are on devnet, where
 *  DEFAULT_SETTLEMENT_PROGRAM_ID is a REAL deploy.
 *
 *  ⚠️ DO NOT reduce this back to a byte-length check. It used to read
 *  `DIAMONDS_SETTLEMENT_PROGRAM_ID.toBytes().length === 32`, which is true for
 *  ANY valid pubkey — including the devnet default this file ships. On a
 *  MAINNET build with NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID_MAINNET unset,
 *  pickProgramId returns null (on mainnet it reads ONLY *_MAINNET, deliberately,
 *  so a devnet id is never addressed on the wrong cluster), the devnet default
 *  takes over, and the old check reported CONFIGURED while every instruction
 *  addressed an account that does not exist there. Being visibly switched off is
 *  strictly better than being pointed at a dead address.
 *
 *  This mirrors isEscrowConfigured() in src/lib/escrow/programs.ts, which has
 *  carried the same guard — and the same warning — from the start.
 *
 *  DIAMONDS_NETWORK is used rather than solanaConfig's SOLANA_NETWORK so the
 *  diamonds tree stays self-contained per this file's header rule. Both read
 *  NEXT_PUBLIC_SOLANA_NETWORK and default to devnet, so the behaviour is
 *  identical. */
export function isDiamondsSettlementConfigured(): boolean {
  if (DIAMONDS_SETTLEMENT_PROGRAM_ID.equals(PublicKey.default)) return false;
  return _parsed.fromEnv || DIAMONDS_NETWORK === "devnet";
}

// Bubblegum v2 stack (mirrors program/src/cnft.rs — keep in lockstep).
export const BUBBLEGUM_PROGRAM_ID = new PublicKey(
  "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY"
);
export const MPL_ACCOUNT_COMPRESSION_ID = new PublicKey(
  "mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW"
);
export const MPL_NOOP_ID = new PublicKey(
  "mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3"
);

// ─────────────────────────────────────────────────────────────────────────────
// PDA derivations (match constants.rs seeds)
// ─────────────────────────────────────────────────────────────────────────────

const CONFIG_SEED = Buffer.from("config");
const LISTING_SEED = Buffer.from("listing");

export function deriveConfig(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [CONFIG_SEED],
    DIAMONDS_SETTLEMENT_PROGRAM_ID
  );
}

export function deriveListing(assetId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [LISTING_SEED, assetId.toBuffer()],
    DIAMONDS_SETTLEMENT_PROGRAM_ID
  );
}

// The BPF upgradeable loader + this program's ProgramData PDA — used to gate
// initialize_config to the program's upgrade authority (F1).
const BPF_LOADER_UPGRADEABLE_ID = new PublicKey(
  "BPFLoaderUpgradeab1e11111111111111111111111"
);
export function deriveProgramData(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [DIAMONDS_SETTLEMENT_PROGRAM_ID.toBuffer()],
    BPF_LOADER_UPGRADEABLE_ID
  )[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// Borsh encoders (little-endian), local + minimal
// ─────────────────────────────────────────────────────────────────────────────

function encodeU16(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff, true);
  return b;
}
function encodeU32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, true);
  return b;
}
function encodeU64(v: bigint | number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(v), true);
  return b;
}
function fixed32(bytes: Uint8Array): Uint8Array {
  if (bytes.length !== 32) {
    throw new Error(`expected 32 bytes, got ${bytes.length}`);
  }
  return bytes;
}
function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

// Anchor 8-byte discriminators = sha256("global:<name>")[..8]. Hardcoded so the
// bundle needs no sha256; verified against the program (recompute if a handler
// name changes).
const DISC = {
  initializeConfig: Uint8Array.from([208, 127, 21, 1, 194, 190, 196, 70]),
  updateConfig: Uint8Array.from([29, 158, 252, 191, 10, 83, 219, 99]),
  listDiamond: Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]),
  buyDiamond: Uint8Array.from([87, 210, 180, 13, 204, 103, 71, 213]),
  cancelListing: Uint8Array.from([41, 183, 50, 232, 230, 233, 157, 70]),
  setPaused: Uint8Array.from([91, 60, 125, 192, 176, 225, 166, 218]),
  updateAuthority: Uint8Array.from([32, 46, 64, 28, 149, 75, 243, 88]),
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Instruction builders (account order MATCHES lib.rs contexts)
// ─────────────────────────────────────────────────────────────────────────────

/** initialize_config(treasury, platform_fee_bps) — one-time admin call. The program +
 *  programData accounts gate this to the program's upgrade authority (F1): only the
 *  deployer can initialize, so init can't be front-run on a fresh deploy. The signer
 *  (`authority`) MUST be the program's current upgrade authority. */
export function buildInitializeConfigIx(args: {
  authority: PublicKey;
  treasury: PublicKey;
  platformFeeBps: number;
}): TransactionInstruction {
  const [config] = deriveConfig();
  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: args.authority, isSigner: true, isWritable: true },
      // program + its ProgramData — the handler checks programData.upgrade_authority == authority.
      { pubkey: DIAMONDS_SETTLEMENT_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: deriveProgramData(), isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        DISC.initializeConfig,
        args.treasury.toBytes(),
        encodeU16(args.platformFeeBps)
      )
    ),
  });
}

/** update_config(new_treasury) — change the fee recipient. Signer must be the
 *  config authority (F7 — treasury can no longer repoint itself). */
export function buildUpdateConfigIx(args: {
  authority: PublicKey;
  newTreasury: PublicKey;
}): TransactionInstruction {
  const [config] = deriveConfig();
  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: args.authority, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(DISC.updateConfig, args.newTreasury.toBytes())
    ),
  });
}

/** update_authority(new_authority) — rotate the config admin. Signer must be the
 *  current authority (enforced in the program via `has_one = authority`). */
export function buildUpdateAuthorityIx(args: {
  authority: PublicKey;
  newAuthority: PublicKey;
}): TransactionInstruction {
  const [config] = deriveConfig();
  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: args.authority, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(DISC.updateAuthority, args.newAuthority.toBytes())
    ),
  });
}

/** set_paused(paused) — admin kill-switch for list + buy. Signer must be the
 *  config authority (enforced in the program via `has_one = authority`). */
export function buildSetPausedIx(args: {
  authority: PublicKey;
  paused: boolean;
}): TransactionInstruction {
  const [config] = deriveConfig();
  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: args.authority, isSigner: true, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(DISC.setPaused, Uint8Array.of(args.paused ? 1 : 0))
    ),
  });
}

/** The fresh delegate-leaf args from DAS getAssetWithProof (never cached). Like
 *  TransferV2Args but carries `collectionHash` — delegateV2 takes the collection as a
 *  hashed arg, not a `coreCollection` account. */
export interface DelegateV2Args {
  root: Uint8Array; // 32
  dataHash: Uint8Array; // 32
  creatorHash: Uint8Array; // 32
  collectionHash: Uint8Array; // 32
  assetDataHash: Uint8Array; // 32
  flags: number; // u8
  nonce: bigint;
  index: number;
}

/** The Bubblegum/asset accounts a list needs, from DAS getAssetWithProof. */
export interface ListCnftAccounts {
  treeConfig: PublicKey;
  merkleTree: PublicKey;
  /** The leaf's CURRENT delegate (== seller for an un-delegated diamond). */
  previousLeafDelegate: PublicKey;
  proof: PublicKey[]; // canopy-truncated, leaf→root order
}

/** list_diamond(asset_id, price_lamports, delegate_args) — records the listing PDA AND
 *  delegates the leaf to it via a Bubblegum delegateV2 CPI in the same instruction. The
 *  CPI is the program's on-chain proof that the seller owns the leaf, so a non-owner can't
 *  squat a listing (F2). Account order MATCHES the ListDiamond context in lib.rs. */
export function buildListDiamondIx(args: {
  seller: PublicKey;
  assetId: PublicKey;
  priceLamports: bigint;
  cnft: ListCnftAccounts;
  delegateArgs: DelegateV2Args;
}): TransactionInstruction {
  const [config] = deriveConfig();
  const [listing] = deriveListing(args.assetId);
  const d = args.delegateArgs;

  const keys = [
    { pubkey: config, isSigner: false, isWritable: true },
    { pubkey: listing, isSigner: false, isWritable: true },
    { pubkey: args.seller, isSigner: true, isWritable: true },
    { pubkey: args.cnft.treeConfig, isSigner: false, isWritable: true },
    { pubkey: args.cnft.merkleTree, isSigner: false, isWritable: true },
    { pubkey: args.cnft.previousLeafDelegate, isSigner: false, isWritable: false },
    { pubkey: MPL_NOOP_ID, isSigner: false, isWritable: false },
    { pubkey: MPL_ACCOUNT_COMPRESSION_ID, isSigner: false, isWritable: false },
    { pubkey: BUBBLEGUM_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    // remaining_accounts: merkle proof (read-only, leaf→root)
    ...args.cnft.proof.map((p) => ({
      pubkey: p,
      isSigner: false,
      isWritable: false,
    })),
  ];

  const data = Buffer.from(
    concatBytes(
      DISC.listDiamond,
      args.assetId.toBytes(),
      encodeU64(args.priceLamports),
      fixed32(d.root),
      fixed32(d.dataHash),
      fixed32(d.creatorHash),
      fixed32(d.collectionHash),
      fixed32(d.assetDataHash),
      Uint8Array.of(d.flags & 0xff),
      encodeU64(d.nonce),
      encodeU32(d.index)
    )
  );

  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys,
    data,
  });
}

/** cancel_listing(asset_id) — seller closes the listing PDA (rent back). */
export function buildCancelListingIx(args: {
  seller: PublicKey;
  assetId: PublicKey;
}): TransactionInstruction {
  const [listing] = deriveListing(args.assetId);
  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys: [
      { pubkey: listing, isSigner: false, isWritable: true },
      { pubkey: args.seller, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(concatBytes(DISC.cancelListing, args.assetId.toBytes())),
  });
}

/** The fresh leaf args from DAS getAssetWithProof (never cached). */
export interface TransferV2Args {
  root: Uint8Array; // 32
  dataHash: Uint8Array; // 32
  creatorHash: Uint8Array; // 32
  assetDataHash: Uint8Array; // 32 (v2 leaf component)
  flags: number; // u8
  nonce: bigint;
  index: number;
}

/** The Bubblegum/asset accounts a buy needs, also from DAS getAssetWithProof. */
export interface BuyCnftAccounts {
  treeConfig: PublicKey;
  merkleTree: PublicKey;
  coreCollection: PublicKey;
  proof: PublicKey[]; // canopy-truncated, leaf→root order
}

/**
 * buy_diamond(asset_id, max_price_lamports, args) — atomic SOL split + cNFT
 * transfer (Bubblegum transferV2) + close. Proven end-to-end on devnet. The cNFT
 * `args`/`proof` come from DAS `getAssetWithProof`; `max_price_lamports` is the
 * buyer's slippage ceiling.
 */
export function buildBuyDiamondIx(args: {
  buyer: PublicKey;
  seller: PublicKey;
  treasury: PublicKey;
  assetId: PublicKey;
  maxPriceLamports: bigint;
  cnft: BuyCnftAccounts;
  transferArgs: TransferV2Args;
}): TransactionInstruction {
  const [config] = deriveConfig();
  const [listing] = deriveListing(args.assetId);
  const t = args.transferArgs;

  const keys = [
    { pubkey: config, isSigner: false, isWritable: false },
    { pubkey: listing, isSigner: false, isWritable: true },
    { pubkey: args.buyer, isSigner: true, isWritable: true },
    { pubkey: args.seller, isSigner: false, isWritable: true },
    { pubkey: args.treasury, isSigner: false, isWritable: true },
    { pubkey: args.cnft.treeConfig, isSigner: false, isWritable: true },
    { pubkey: args.cnft.merkleTree, isSigner: false, isWritable: true },
    { pubkey: args.cnft.coreCollection, isSigner: false, isWritable: false },
    { pubkey: MPL_NOOP_ID, isSigner: false, isWritable: false },
    { pubkey: MPL_ACCOUNT_COMPRESSION_ID, isSigner: false, isWritable: false },
    { pubkey: BUBBLEGUM_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    // remaining_accounts: merkle proof (read-only, leaf→root)
    ...args.cnft.proof.map((p) => ({
      pubkey: p,
      isSigner: false,
      isWritable: false,
    })),
  ];

  const data = Buffer.from(
    concatBytes(
      DISC.buyDiamond,
      args.assetId.toBytes(),
      encodeU64(args.maxPriceLamports),
      fixed32(t.root),
      fixed32(t.dataHash),
      fixed32(t.creatorHash),
      fixed32(t.assetDataHash),
      Uint8Array.of(t.flags & 0xff),
      encodeU64(t.nonce),
      encodeU32(t.index)
    )
  );

  return new TransactionInstruction({
    programId: DIAMONDS_SETTLEMENT_PROGRAM_ID,
    keys,
    data,
  });
}
