/**
 * nft-core-e2e-devnet.ts — one end-to-end NFT mint on devnet through the SAME
 * builders the app uses (src/lib/solana/nftCore.ts):
 *
 *   1. mpl-core collection + sigma-nft-royalty initialize(royalty_bps), one tx
 *   2. read back: the collection's Royalties plugin names the RoyaltyConfig
 *      PDA as the sole creator at 100% with 100 + royalty_bps basis points,
 *      and the program's config carries royalty_bps
 *   3. mpl-core asset minted INTO the collection
 *   4. read back: the asset's update authority is the collection, owner is ours
 *
 * Usage:
 *   SOLANA_RPC_URL=<devnet rpc> NFT_E2E_KEYPAIR=~/.sigma-keys/deploy-wallet-id.json \
 *     tsx scripts/nft-core-e2e-devnet.ts --royalty-bps 250 [--treasury <pubkey>] [--uri <https url>]
 *
 * Prints the signatures and addresses; exits non-zero if any read-back
 * disagrees with what was signed. Costs ~0.01 SOL in rent on devnet.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  buildCreateCollectionTx,
  buildMintAssetTx,
  fetchCoreAsset,
  royaltyConfigPda,
  SIGMA_NFT_ROYALTY_PROGRAM_ID,
  totalRoyaltyBps,
  verifyCollectionRoyaltyWiring,
} from "../src/lib/solana/nftCore";

const RPC = process.env.SOLANA_RPC_URL;
if (!RPC) {
  console.error("nft-core-e2e: SOLANA_RPC_URL is required.");
  process.exit(1);
}
const argv = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}
function loadKeypair(): Keypair {
  const raw = process.env.NFT_E2E_KEYPAIR?.trim();
  if (!raw) {
    console.error("nft-core-e2e: NFT_E2E_KEYPAIR must be the PATH of the funded devnet keypair that creates and mints.");
    process.exit(1);
  }
  const file = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : raw;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

async function main() {
  const connection = new Connection(RPC!, "confirmed");
  const creator = loadKeypair();
  const royaltyBps = Number(flag("royalty-bps") ?? "250");
  // The treasury is RECORDED by initialize and never signs; for the proof it
  // defaults to the creator so the run needs one funded key.
  const treasury = flag("treasury") ? new PublicKey(flag("treasury")!) : creator.publicKey;
  const uri = flag("uri") ?? "https://sigma-beta-sigmasocial.vercel.app/api/collections/e2e/metadata.json";
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

  const programInfo = await connection.getAccountInfo(SIGMA_NFT_ROYALTY_PROGRAM_ID);
  if (!programInfo?.executable) {
    console.error(`royalty program ${SIGMA_NFT_ROYALTY_PROGRAM_ID.toBase58()} is not deployed on this cluster`);
    process.exit(1);
  }
  const bal = await connection.getBalance(creator.publicKey);
  console.log(`cluster           ${RPC}`);
  console.log(`creator           ${creator.publicKey.toBase58()}  (${(bal / 1e9).toFixed(4)} SOL)`);
  console.log(`royalty program   ${SIGMA_NFT_ROYALTY_PROGRAM_ID.toBase58()}`);
  console.log(`royalty_bps       ${royaltyBps}  → plugin declares ${totalRoyaltyBps(royaltyBps)} bps`);

  // ── 1. collection + initialize ──
  const built = await buildCreateCollectionTx({
    connection,
    creator: creator.publicKey,
    name: `Sigma E2E ${stamp}`,
    uri,
    royaltyBps,
    treasury,
  });
  const sig1 = await sendAndConfirmTransaction(connection, built.tx, [creator, built.collectionKeypair], {
    commitment: "confirmed",
  });
  console.log(`\ncollection        ${built.collection.toBase58()}`);
  console.log(`royalty config    ${built.royaltyConfig.toBase58()}`);
  console.log(`create tx         ${sig1}`);

  // ── 2. read back ──
  const wiring = await verifyCollectionRoyaltyWiring(connection, built.collection, royaltyBps);
  if (!wiring.ok) {
    console.error("WIRING MISMATCH:", wiring.reasons.join("; "));
    process.exit(2);
  }
  console.log(
    `plugin            ${wiring.onChain!.royalties!.basisPoints} bps · creators [${wiring.onChain!.royalties!.creators
      .map((c) => `${c.address.toBase58().slice(0, 6)}…@${c.percentage}%`)
      .join(", ")}]`
  );
  console.log(
    `RoyaltyConfig     royalty_bps=${wiring.config!.royaltyBps} creator=${wiring.config!.creator.toBase58().slice(0, 6)}… treasury=${wiring.config!.treasury.toBase58().slice(0, 6)}…`
  );
  if (!royaltyConfigPda(built.collection).equals(built.royaltyConfig)) {
    console.error("PDA mismatch");
    process.exit(2);
  }

  // ── 3. mint one asset into it ──
  const mint = await buildMintAssetTx({
    connection,
    authority: creator.publicKey,
    owner: creator.publicKey,
    collection: built.collection,
    name: `Sigma E2E ${stamp} #0`,
    uri: uri.replace("metadata.json", "items/0/metadata.json"),
  });
  const sig2 = await sendAndConfirmTransaction(connection, mint.tx, [creator, mint.assetKeypair], {
    commitment: "confirmed",
  });
  console.log(`\nasset             ${mint.asset.toBase58()}`);
  console.log(`mint tx           ${sig2}`);

  // ── 4. read back ──
  const asset = await fetchCoreAsset(connection, mint.asset);
  if (!asset) {
    console.error("asset account is not an mpl-core asset");
    process.exit(2);
  }
  if (!asset.collection || !asset.collection.equals(built.collection)) {
    console.error(`asset's collection is ${asset.collection?.toBase58() ?? "none"}, expected ${built.collection.toBase58()}`);
    process.exit(2);
  }
  if (!asset.owner.equals(creator.publicKey)) {
    console.error(`asset owner is ${asset.owner.toBase58()}, expected the creator`);
    process.exit(2);
  }
  console.log(`asset read-back   owner=${asset.owner.toBase58().slice(0, 6)}… collection=${asset.collection.toBase58().slice(0, 6)}… name="${asset.name}"`);
  console.log("\nEND-TO-END OK");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
