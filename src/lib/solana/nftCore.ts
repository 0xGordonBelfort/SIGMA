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

import {
  Connection,
  Keypair,
  PublicKey,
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
  createCollectionV1,
  createV1,
  fetchAssetV1,
  fetchCollectionV1,
  mplCore,
  MPL_CORE_PROGRAM_ID,
  pluginAuthorityPair,
} from "@metaplex-foundation/mpl-core";
import { toWeb3JsInstruction, toWeb3JsKeypair } from "@metaplex-foundation/umi-web3js-adapters";
import { instructionDiscriminator } from "@/lib/solana/programs";

/* ── The royalty program ─────────────────────────────────────────────── */

/** `declare_id!` in programs/sigma-nft-royalty/src/lib.rs — the keypair in
 *  ~/.sigma-keys/sigma_nft_royalty-keypair.json, deployed to devnet
 *  2026-10-18. Overridable for a cluster that deploys it elsewhere. */
export const SIGMA_NFT_ROYALTY_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID?.trim() ||
    "EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V"
);

/** Mirrors `SIGMA_TRADE_FEE_BPS` / `MAX_ROYALTY_BPS` in the program. The
 *  program is the source of truth; these exist so the client declares the
 *  same total the splitter will divide by (§10.5). */
export const SIGMA_NFT_TRADE_FEE_BPS = 100;
export const MAX_NFT_ROYALTY_BPS = 500;

export const ROYALTY_SEED = Buffer.from("royalty");

export function royaltyConfigPda(collection: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [ROYALTY_SEED, collection.toBuffer()],
    SIGMA_NFT_ROYALTY_PROGRAM_ID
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
    programId: SIGMA_NFT_ROYALTY_PROGRAM_ID,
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
  const info = await connection.getAccountInfo(royaltyConfigPda(collection), "confirmed");
  if (!info || !info.owner.equals(SIGMA_NFT_ROYALTY_PROGRAM_ID)) return null;
  return decodeRoyaltyConfig(info.data);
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

/* ── Read-back, used by the confirm/record routes and the e2e proof ──── */

export type CollectionOnChain = {
  address: PublicKey;
  updateAuthority: PublicKey | null;
  name: string;
  uri: string;
  royalties: { basisPoints: number; creators: { address: PublicKey; percentage: number }[] } | null;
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
  return {
    address: collection,
    updateAuthority: c.updateAuthority ? new PublicKey(c.updateAuthority.toString()) : null,
    name: c.name,
    uri: c.uri,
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
