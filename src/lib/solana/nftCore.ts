// The Solana NFT mint path — mpl-core collection + asset, with the royalty
// declared through programs/sigma-nft-royalty.
//
// ── WHAT THIS IS ──
// The client-side half the royalty program's header asks for: "collection
// creation, minting and the royalty DECLARATION are client-side calls into
// mpl-core. This program exists for the one thing mpl-core cannot express."
// So:
//   • `buildCreateCollectionTx` — one transaction, two instructions:
//       1. mpl-core `createCollectionV1` with the Royalties plugin naming the
//          RoyaltyConfig PDA as the SOLE creator at 100%, basis points
//          `SIGMA_NFT_TRADE_FEE_BPS + royaltyBps`, rule set None;
//       2. sigma-nft-royalty `initialize(royalty_bps)` for that collection.
//     The creator signs both; the collection keypair co-signs (1).
//   • `buildMintAssetTx` — mpl-core `createV1` of one asset INTO the
//     collection. The collection's update authority (the creator) must sign,
//     so today the creator mints; opening the mint to buyers is a follow-up
//     (an UpdateDelegate on the collection, or a PDA authority), not a toggle.
//
// ISOMORPHIC ON PURPOSE. The same builders run in the browser (signed through
// the Sigma wallet bridge, src/lib/solana/useSigma.ts) and in node
// (scripts/nft-core-e2e-devnet.ts, signed by a keypair), so the devnet proof
// and the product path cannot drift. umi is used only to BUILD the mpl-core
// instructions; every signer handed to it is a no-op signer and the
// instructions are converted to web3.js before anything signs.
//
// ⚠️ THE PLUGIN'S u8 PERCENTAGE IS WHY THE PDA IS THE ONLY CREATOR. See the
// program header's table: a two-creator split misprices 495 of 501 royalty
// choices. Never add a second creator here.
//
// ── PUBLIC (BUYER-PAID) MINTING, 2026-11-10 ──
// mpl-core lets only the collection's update authority — or an UpdateDelegate
// / additional delegate on the collection — create assets into it. So a buyer
// cannot mint alone; their transaction carries a signature slot for Sigma's
// MINT AUTHORITY (a server-held key, NFT_MINT_AUTHORITY_SECRET_KEY) that the
// creator named as an additional delegate on the collection. The buyer signs
// first (fee payer, owner, and the two SystemProgram transfers that pay the
// creator and Sigma's mint fee); the server verifies every instruction, co-signs
// and sends (/api/collections/[id]/mint/submit). ONE wallet prompt for the
// buyer; no new program. The fee cannot ride the royalty program: `split`
// divides by 100/(100+royalty_bps), the SECONDARY ratio, so a mint payment
// sent to the RoyaltyConfig PDA would hand Sigma 28.6% at a 2.5% royalty
// instead of the mint fee — the plain transfers below are the honest leg.

import {
  Connection,
  Keypair,
  PublicKey,
  SystemInstruction,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import {
  createNoopSigner,
  generateSigner,
  publicKey as umiPublicKey,
  signerIdentity,
} from "@metaplex-foundation/umi";
import {
  addCollectionPluginV1,
  createCollectionV1,
  createPlugin,
  createV1,
  fetchAssetV1,
  fetchCollectionV1,
  getCreateV1InstructionDataSerializer,
  mplCore,
  MPL_CORE_PROGRAM_ID,
  pluginAuthorityPair,
} from "@metaplex-foundation/mpl-core";
import { toWeb3JsInstruction, toWeb3JsKeypair } from "@metaplex-foundation/umi-web3js-adapters";
import { instructionDiscriminator } from "@/lib/solana/programs";
import { pickProgramId } from "@/lib/solana/programIds";
import { IS_MAINNET } from "@/lib/solanaConfig";

/* ── The royalty program ─────────────────────────────────────────────── */

/** `declare_id!` in programs/sigma-nft-royalty/src/lib.rs — the keypair in
 *  ~/.sigma-keys/sigma_nft_royalty-keypair.json, deployed to DEVNET
 *  2026-10-18. Only a devnet default: it does not exist on mainnet. */
const DEVNET_NFT_ROYALTY_PROGRAM_ID = "EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V";

function parseRoyaltyProgramId(raw: string | null): PublicKey {
  if (!raw) return PublicKey.default;
  try {
    return new PublicKey(raw);
  } catch {
    console.warn(`[nftCore] NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID="${raw}" is not a pubkey; royalty path OFF.`);
    return PublicKey.default;
  }
}

/** The royalty program for THIS cluster, resolved through pickProgramId
 *  (src/lib/solana/programIds.ts). Audit #9: this used to be
 *  `env || "EytkXB53…"`, so a mainnet build with the env unset addressed the
 *  DEVNET id — collections created against an account that does not exist
 *  there. Now mainnet reads only NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID_MAINNET
 *  and, when that is unset, this is PublicKey.default (the sentinel the Gold
 *  and DEX ids use) and isNftRoyaltyConfigured() is false — the royalty path
 *  is visibly OFF rather than pointed at the wrong chain. Devnet keeps the
 *  deployed id as its default, so nothing changes there. The devnet default is
 *  withheld on mainnet so pickProgramId's "devnet id set but no _MAINNET" warning
 *  fires only for a real env value. */
export const SIGMA_NFT_ROYALTY_PROGRAM_ID = parseRoyaltyProgramId(
  pickProgramId(
    "NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID?.trim() || (IS_MAINNET ? undefined : DEVNET_NFT_ROYALTY_PROGRAM_ID),
    process.env.NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID_MAINNET
  )
);

/** True once a royalty program id is configured for this cluster. Every
 *  collection create, RoyaltyConfig read and paid mint needs it; callers
 *  refuse up front (ROYALTY_NOT_CONFIGURED) when it is false. */
export function isNftRoyaltyConfigured(): boolean {
  return !SIGMA_NFT_ROYALTY_PROGRAM_ID.equals(PublicKey.default);
}

export const NFT_ROYALTY_NOT_CONFIGURED_CODE = "ROYALTY_NOT_CONFIGURED" as const;

function requireNftRoyaltyProgram(): PublicKey {
  if (!isNftRoyaltyConfigured()) {
    throw new Error(
      "The sigma-nft-royalty program is not configured on this cluster (NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID[_MAINNET])."
    );
  }
  return SIGMA_NFT_ROYALTY_PROGRAM_ID;
}

/** Mirrors `SIGMA_TRADE_FEE_BPS` / `MAX_ROYALTY_BPS` in the program. The
 *  program is the source of truth; these exist so the client declares the
 *  same total the splitter will divide by (§10.5). */
export const SIGMA_NFT_TRADE_FEE_BPS = 100;
export const MAX_NFT_ROYALTY_BPS = 500;

export const ROYALTY_SEED = Buffer.from("royalty");

/** Sigma's fee on a PRIMARY NFT mint, in bps of the mint price (founder,
 *  2026-11-10: one percent, the same figure as the NFT secondary leg). Paid
 *  as a SystemProgram transfer to Sigma's on-chain platform treasury inside
 *  the buyer's transaction. Founder 2026-11-10: 1% flat on BOTH chains — the
 *  0–5% figure is the creator's resale royalty, not Sigma's fee. The EVM
 *  SigmaNFTCollection and SigmaBasicNFT both declare PLATFORM_MINT_FEE_BPS =
 *  100 (1%) since PR 54. It is a compiled constant, so an EVM collection
 *  deployed BEFORE PR 54 keeps the figure it was compiled with — read the
 *  deployed contract, not this file, for those. */
export const SIGMA_NFT_MINT_FEE_BPS = 100;

export function mintFeeLamports(priceLamports: bigint): bigint {
  return (priceLamports * BigInt(SIGMA_NFT_MINT_FEE_BPS)) / 10_000n;
}

export function royaltyConfigPda(collection: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [ROYALTY_SEED, collection.toBuffer()],
    // Throws when unconfigured: a PDA derived under the sentinel would be a
    // real-looking address that nothing owns.
    requireNftRoyaltyProgram()
  )[0];
}

/** What the Royalties plugin declares on a sale: Sigma's leg plus the
 *  creator's — `RoyaltyConfig::total_bps()`. */
export function totalRoyaltyBps(royaltyBps: number): number {
  assertRoyaltyBps(royaltyBps);
  return SIGMA_NFT_TRADE_FEE_BPS + royaltyBps;
}

export function assertRoyaltyBps(royaltyBps: number): void {
  if (!Number.isInteger(royaltyBps) || royaltyBps < 0 || royaltyBps > MAX_NFT_ROYALTY_BPS) {
    throw new Error(`royaltyBps must be a whole number 0..${MAX_NFT_ROYALTY_BPS}, got ${royaltyBps}`);
  }
}

/** `initialize(royalty_bps)` — accounts in the program's order:
 *  creator (signer, mut) · collection · treasury · config (mut) · system. */
export function buildInitializeRoyaltyInstruction(args: {
  creator: PublicKey;
  collection: PublicKey;
  treasury: PublicKey;
  royaltyBps: number;
}): TransactionInstruction {
  assertRoyaltyBps(args.royaltyBps);
  const data = Buffer.alloc(8 + 2);
  Buffer.from(instructionDiscriminator("initialize")).copy(data, 0);
  data.writeUInt16LE(args.royaltyBps, 8);
  return new TransactionInstruction({
    programId: requireNftRoyaltyProgram(),
    keys: [
      { pubkey: args.creator, isSigner: true, isWritable: true },
      { pubkey: args.collection, isSigner: false, isWritable: false },
      { pubkey: args.treasury, isSigner: false, isWritable: false },
      { pubkey: royaltyConfigPda(args.collection), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}

export type RoyaltyConfigAccount = {
  collection: PublicKey;
  creator: PublicKey;
  treasury: PublicKey;
  royaltyBps: number;
  claimableTreasury: bigint;
  claimableCreator: bigint;
  bump: number;
};

/** `RoyaltyConfig`: 8-byte discriminator · collection · creator · treasury ·
 *  royalty_bps u16 · claimable_treasury u64 · claimable_creator u64 · bump. */
export function decodeRoyaltyConfig(data: Uint8Array): RoyaltyConfigAccount | null {
  if (data.length < 8 + 32 * 3 + 2 + 8 + 8 + 1) return null;
  const b = Buffer.from(data);
  let o = 8;
  const collection = new PublicKey(b.subarray(o, o + 32)); o += 32;
  const creator = new PublicKey(b.subarray(o, o + 32)); o += 32;
  const treasury = new PublicKey(b.subarray(o, o + 32)); o += 32;
  const royaltyBps = b.readUInt16LE(o); o += 2;
  const claimableTreasury = b.readBigUInt64LE(o); o += 8;
  const claimableCreator = b.readBigUInt64LE(o); o += 8;
  const bump = b.readUInt8(o);
  return { collection, creator, treasury, royaltyBps, claimableTreasury, claimableCreator, bump };
}

export async function fetchRoyaltyConfig(
  connection: Connection,
  collection: PublicKey
): Promise<RoyaltyConfigAccount | null> {
  if (!isNftRoyaltyConfigured()) return null;
  const info = await connection.getAccountInfo(royaltyConfigPda(collection), "confirmed");
  if (!info || !info.owner.equals(SIGMA_NFT_ROYALTY_PROGRAM_ID)) return null;
  return decodeRoyaltyConfig(info.data);
}

/** Bytes of a RoyaltyConfig account (8 discriminator + INIT_SPACE). The
 *  program keeps this much rent in the PDA and never attributes or pays it. */
export const ROYALTY_CONFIG_ACCOUNT_SIZE = 8 + 32 * 3 + 2 + 8 + 8 + 1;

/** Royalty lamports that have ARRIVED on the PDA but are not yet on either
 *  ledger — what `split` would attribute. Mirrors the program's arithmetic:
 *  balance − rent reserve − (claimable_treasury + claimable_creator). */
export function unattributedRoyaltyLamports(
  config: RoyaltyConfigAccount,
  pdaLamports: bigint,
  rentReserveLamports: bigint
): bigint {
  const over = pdaLamports - rentReserveLamports - config.claimableTreasury - config.claimableCreator;
  return over > 0n ? over : 0n;
}

/** `split` — PERMISSIONLESS: attributes arrived royalty to the treasury and
 *  creator ledgers by the config's own royalty_bps. Accounts in the
 *  program's order: cranker (signer) · config (mut). Refused on chain with
 *  NothingToSplit when nothing new arrived, so callers send it only when
 *  unattributedRoyaltyLamports > 0. */
export function buildRoyaltySplitInstruction(args: {
  cranker: PublicKey;
  collection: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: requireNftRoyaltyProgram(),
    keys: [
      { pubkey: args.cranker, isSigner: true, isWritable: false },
      { pubkey: royaltyConfigPda(args.collection), isSigner: false, isWritable: true },
    ],
    data: Buffer.from(instructionDiscriminator("split")),
  });
}

/** `claim` — pays the SIGNER their own ledger (the recorded treasury or the
 *  recorded creator; anyone else is refused NotAParty). Accounts in the
 *  program's order: claimant (signer, mut) · config (mut). */
export function buildRoyaltyClaimInstruction(args: {
  claimant: PublicKey;
  collection: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: requireNftRoyaltyProgram(),
    keys: [
      { pubkey: args.claimant, isSigner: true, isWritable: true },
      { pubkey: royaltyConfigPda(args.collection), isSigner: false, isWritable: true },
    ],
    data: Buffer.from(instructionDiscriminator("claim")),
  });
}

/* ── mpl-core, built through umi and handed back as web3.js ─────────── */

export const MPL_CORE_PROGRAM_PUBKEY = new PublicKey(MPL_CORE_PROGRAM_ID.toString());

function umiFor(connection: Connection, identity: PublicKey) {
  // The endpoint only — the builders never send through umi. The identity
  // is a no-op signer: umi needs one to fill `payer`/`authority`, and the
  // real signature is applied to the web3.js transaction afterwards.
  const umi = createUmi(connection.rpcEndpoint).use(mplCore());
  umi.use(signerIdentity(createNoopSigner(umiPublicKey(identity.toBase58()))));
  return umi;
}

export type CreateCollectionBuild = {
  tx: Transaction;
  /** Co-signs the create; its public key IS the collection address. */
  collectionKeypair: Keypair;
  collection: PublicKey;
  royaltyConfig: PublicKey;
  totalBps: number;
};

/**
 * Collection create + royalty initialize, one transaction.
 *
 * `uri` is the collection's metadata JSON (the app serves
 * /api/collections/[id]/metadata.json). `treasury` is Sigma's — the
 * destination of the 1% leg, recorded by the program, never signed.
 */
export async function buildCreateCollectionTx(args: {
  connection: Connection;
  creator: PublicKey;
  name: string;
  uri: string;
  royaltyBps: number;
  treasury: PublicKey;
  /** Sigma's mint authority, named as an UpdateDelegate additional delegate so
   *  buyers can mint with the server co-signing. Omitted ⇒ creator-only. */
  mintDelegate?: PublicKey | null;
}): Promise<CreateCollectionBuild> {
  const totalBps = totalRoyaltyBps(args.royaltyBps);
  const umi = umiFor(args.connection, args.creator);
  const collectionSigner = generateSigner(umi);
  const collectionKeypair = toWeb3JsKeypair(collectionSigner);
  const collection = collectionKeypair.publicKey;
  const royaltyConfig = royaltyConfigPda(collection);

  const createIxs = createCollectionV1(umi, {
    collection: collectionSigner,
    updateAuthority: umiPublicKey(args.creator.toBase58()),
    name: args.name,
    uri: args.uri,
    plugins: [
      pluginAuthorityPair({
        type: "Royalties",
        data: {
          basisPoints: totalBps,
          // ONE creator, the splitter's PDA, at 100% — see the file header.
          creators: [{ address: umiPublicKey(royaltyConfig.toBase58()), percentage: 100 }],
          ruleSet: { __kind: "None" },
        },
      }),
      ...(args.mintDelegate
        ? [
            pluginAuthorityPair({
              type: "UpdateDelegate",
              data: { additionalDelegates: [umiPublicKey(args.mintDelegate.toBase58())] },
            }),
          ]
        : []),
    ],
  })
    .getInstructions()
    .map(toWeb3JsInstruction);

  const tx = new Transaction();
  for (const ix of createIxs) tx.add(ix);
  tx.add(
    buildInitializeRoyaltyInstruction({
      creator: args.creator,
      collection,
      treasury: args.treasury,
      royaltyBps: args.royaltyBps,
    })
  );
  tx.feePayer = args.creator;
  return { tx, collectionKeypair, collection, royaltyConfig, totalBps };
}

export type MintAssetBuild = {
  tx: Transaction;
  /** Co-signs the create; its public key IS the asset address. */
  assetKeypair: Keypair;
  asset: PublicKey;
};

/**
 * One asset into the collection. `authority` must be the collection's update
 * authority (the creator today) and signs; `owner` receives the asset.
 * The Royalties plugin is on the collection, so the asset carries none.
 */
export async function buildMintAssetTx(args: {
  connection: Connection;
  authority: PublicKey;
  owner: PublicKey;
  collection: PublicKey;
  name: string;
  uri: string;
}): Promise<MintAssetBuild> {
  const umi = umiFor(args.connection, args.authority);
  const assetSigner = generateSigner(umi);
  const assetKeypair = toWeb3JsKeypair(assetSigner);
  const ixs = createV1(umi, {
    asset: assetSigner,
    collection: umiPublicKey(args.collection.toBase58()),
    authority: createNoopSigner(umiPublicKey(args.authority.toBase58())),
    payer: createNoopSigner(umiPublicKey(args.authority.toBase58())),
    owner: umiPublicKey(args.owner.toBase58()),
    name: args.name,
    uri: args.uri,
  })
    .getInstructions()
    .map(toWeb3JsInstruction);
  const tx = new Transaction();
  for (const ix of ixs) tx.add(ix);
  tx.feePayer = args.authority;
  return { tx, assetKeypair, asset: assetKeypair.publicKey };
}

/**
 * Name Sigma's mint authority as an additional UpdateDelegate on an EXISTING
 * collection — the creator's one signature that opens public minting. The
 * plugin's own authority stays the collection's update authority (the
 * creator), so the creator can remove it later.
 */
export async function buildEnablePublicMintTx(args: {
  connection: Connection;
  creator: PublicKey;
  collection: PublicKey;
  mintDelegate: PublicKey;
}): Promise<{ tx: Transaction }> {
  const umi = umiFor(args.connection, args.creator);
  const ixs = addCollectionPluginV1(umi, {
    collection: umiPublicKey(args.collection.toBase58()),
    authority: createNoopSigner(umiPublicKey(args.creator.toBase58())),
    payer: createNoopSigner(umiPublicKey(args.creator.toBase58())),
    plugin: createPlugin({
      type: "UpdateDelegate",
      data: { additionalDelegates: [umiPublicKey(args.mintDelegate.toBase58())] },
    }),
  })
    .getInstructions()
    .map(toWeb3JsInstruction);
  const tx = new Transaction();
  for (const ix of ixs) tx.add(ix);
  tx.feePayer = args.creator;
  return { tx };
}

export type PaidMintBuild = {
  tx: Transaction;
  assetKeypair: Keypair;
  asset: PublicKey;
  priceLamports: bigint;
  feeLamports: bigint;
};

/**
 * The buyer's mint: pay the creator the price, pay Sigma's 1% to the platform
 * treasury, and create the asset into the collection with Sigma's mint
 * authority as the mpl-core `authority`. The buyer is fee payer and owner and
 * signs; the asset keypair co-signs; the mint authority's slot is left for the
 * server (/mint/submit) to fill after it has verified every instruction.
 * A free mint (price 0) carries no transfers.
 */
export async function buildPaidMintTx(args: {
  connection: Connection;
  buyer: PublicKey;
  creator: PublicKey;
  treasury: PublicKey;
  mintDelegate: PublicKey;
  collection: PublicKey;
  priceLamports: bigint;
  name: string;
  uri: string;
}): Promise<PaidMintBuild> {
  const feeLamports = mintFeeLamports(args.priceLamports);
  const umi = umiFor(args.connection, args.buyer);
  const assetSigner = generateSigner(umi);
  const assetKeypair = toWeb3JsKeypair(assetSigner);
  const tx = new Transaction();
  if (args.priceLamports > 0n) {
    tx.add(SystemProgram.transfer({ fromPubkey: args.buyer, toPubkey: args.creator, lamports: args.priceLamports }));
    if (feeLamports > 0n) {
      tx.add(SystemProgram.transfer({ fromPubkey: args.buyer, toPubkey: args.treasury, lamports: feeLamports }));
    }
  }
  const ixs = createV1(umi, {
    asset: assetSigner,
    collection: umiPublicKey(args.collection.toBase58()),
    authority: createNoopSigner(umiPublicKey(args.mintDelegate.toBase58())),
    payer: createNoopSigner(umiPublicKey(args.buyer.toBase58())),
    owner: umiPublicKey(args.buyer.toBase58()),
    name: args.name,
    uri: args.uri,
  })
    .getInstructions()
    .map(toWeb3JsInstruction);
  for (const ix of ixs) tx.add(ix);
  tx.feePayer = args.buyer;
  return { tx, assetKeypair, asset: assetKeypair.publicKey, priceLamports: args.priceLamports, feeLamports };
}

export type DecodedPaidMint = {
  feePayer: PublicKey;
  transfers: { from: PublicKey; to: PublicKey; lamports: bigint }[];
  create: {
    asset: PublicKey;
    collection: PublicKey;
    authority: PublicKey;
    payer: PublicKey;
    owner: PublicKey;
    name: string;
    uri: string;
  };
  /** Anything that is not a SystemProgram transfer or the one mpl-core create. */
  foreign: number;
};

/**
 * What a buyer-signed mint transaction actually does — read from its
 * instructions, never from a body field. The server co-signs only a
 * transaction that is exactly: ≤2 SystemProgram transfers from the fee payer,
 * then one mpl-core createV1 whose accounts (asset · collection · authority ·
 * payer · owner, the program's order) it can check one by one.
 */
export function decodePaidMintTx(tx: Transaction): DecodedPaidMint | null {
  if (!tx.feePayer) return null;
  const transfers: DecodedPaidMint["transfers"] = [];
  let create: DecodedPaidMint["create"] | null = null;
  let foreign = 0;
  for (const ix of tx.instructions) {
    if (ix.programId.equals(SystemProgram.programId)) {
      try {
        const t = SystemInstruction.decodeTransfer(ix);
        transfers.push({ from: t.fromPubkey, to: t.toPubkey, lamports: BigInt(t.lamports.toString()) });
      } catch {
        foreign++;
      }
      continue;
    }
    if (ix.programId.equals(MPL_CORE_PROGRAM_PUBKEY) && ix.data[0] === 0 && !create) {
      let data: { name: string; uri: string };
      try {
        [data] = getCreateV1InstructionDataSerializer().deserialize(ix.data);
      } catch {
        return null;
      }
      const k = ix.keys;
      if (k.length < 5) return null;
      create = {
        asset: k[0].pubkey,
        collection: k[1].pubkey,
        authority: k[2].pubkey,
        payer: k[3].pubkey,
        owner: k[4].pubkey,
        name: data.name,
        uri: data.uri,
      };
      continue;
    }
    foreign++;
  }
  if (!create) return null;
  return { feePayer: tx.feePayer, transfers, create, foreign };
}

/* ── Read-back, used by the confirm/record routes and the e2e proof ──── */

export type CollectionOnChain = {
  address: PublicKey;
  updateAuthority: PublicKey | null;
  name: string;
  uri: string;
  royalties: { basisPoints: number; creators: { address: PublicKey; percentage: number }[] } | null;
  /** UpdateDelegate additional delegates — the keys that may mint into it. */
  mintDelegates: PublicKey[];
};

export async function fetchCoreCollection(
  connection: Connection,
  collection: PublicKey
): Promise<CollectionOnChain | null> {
  const info = await connection.getAccountInfo(collection, "confirmed");
  if (!info || !info.owner.equals(MPL_CORE_PROGRAM_PUBKEY)) return null;
  const umi = createUmi(connection.rpcEndpoint).use(mplCore());
  // An mpl-core ASSET handed in as a collection throws here ("Expected an
  // Collection account"); that is "not a collection", not a server fault.
  let c;
  try {
    c = await fetchCollectionV1(umi, umiPublicKey(collection.toBase58()));
  } catch {
    return null;
  }
  const r = c.royalties ?? null;
  const ud = (c as { updateDelegate?: { additionalDelegates?: { toString(): string }[] } }).updateDelegate;
  return {
    address: collection,
    updateAuthority: c.updateAuthority ? new PublicKey(c.updateAuthority.toString()) : null,
    name: c.name,
    uri: c.uri,
    mintDelegates: (ud?.additionalDelegates ?? []).map((d) => new PublicKey(d.toString())),
    royalties: r
      ? {
          basisPoints: r.basisPoints,
          creators: r.creators.map((cr) => ({ address: new PublicKey(cr.address.toString()), percentage: cr.percentage })),
        }
      : null,
  };
}

export type AssetOnChain = {
  address: PublicKey;
  owner: PublicKey;
  /** The collection the asset belongs to, when its update authority is one. */
  collection: PublicKey | null;
  name: string;
  uri: string;
};

export async function fetchCoreAsset(connection: Connection, asset: PublicKey): Promise<AssetOnChain | null> {
  const info = await connection.getAccountInfo(asset, "confirmed");
  if (!info || !info.owner.equals(MPL_CORE_PROGRAM_PUBKEY)) return null;
  const umi = createUmi(connection.rpcEndpoint).use(mplCore());
  let a;
  try {
    a = await fetchAssetV1(umi, umiPublicKey(asset.toBase58()));
  } catch {
    return null; // a collection account, or not an asset at all
  }
  const ua = a.updateAuthority as { type?: string; address?: { toString(): string } } | undefined;
  return {
    address: asset,
    owner: new PublicKey(a.owner.toString()),
    collection: ua?.type === "Collection" && ua.address ? new PublicKey(ua.address.toString()) : null,
    name: a.name,
    uri: a.uri,
  };
}

/**
 * The checks the confirm route runs before it believes a collection: the
 * account is mpl-core's, the Royalties plugin names exactly the RoyaltyConfig
 * PDA at 100% with the declared total, and the program's config exists with
 * the same `royalty_bps`. Returns the reasons it does not hold (empty = ok).
 */
export async function verifyCollectionRoyaltyWiring(
  connection: Connection,
  collection: PublicKey,
  royaltyBps: number
): Promise<{ ok: boolean; reasons: string[]; onChain: CollectionOnChain | null; config: RoyaltyConfigAccount | null }> {
  const reasons: string[] = [];
  if (!isNftRoyaltyConfigured()) {
    // royaltyConfigPda below would throw; report it as a reason instead.
    return { ok: false, reasons: ["the royalty program is not configured on this cluster"], onChain: null, config: null };
  }
  const [onChain, config] = await Promise.all([
    fetchCoreCollection(connection, collection),
    fetchRoyaltyConfig(connection, collection),
  ]);
  if (!onChain) reasons.push("the collection account is not an mpl-core collection");
  if (!config) reasons.push("the royalty program has no RoyaltyConfig for this collection");
  if (onChain) {
    const pda = royaltyConfigPda(collection);
    const r = onChain.royalties;
    if (!r) reasons.push("the collection carries no Royalties plugin");
    else {
      if (r.basisPoints !== totalRoyaltyBps(royaltyBps))
        reasons.push(`the plugin declares ${r.basisPoints} bps, expected ${totalRoyaltyBps(royaltyBps)}`);
      if (r.creators.length !== 1 || !r.creators[0].address.equals(pda) || r.creators[0].percentage !== 100)
        reasons.push("the plugin's creators are not exactly the RoyaltyConfig PDA at 100%");
    }
  }
  if (config && config.royaltyBps !== royaltyBps)
    reasons.push(`RoyaltyConfig.royalty_bps is ${config.royaltyBps}, expected ${royaltyBps}`);
  return { ok: reasons.length === 0, reasons, onChain, config };
}
