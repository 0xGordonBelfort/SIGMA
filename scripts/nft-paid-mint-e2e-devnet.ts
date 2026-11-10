/**
 * nft-paid-mint-e2e-devnet.ts — a BUYER-PAID mint on devnet through the same
 * builders the app uses (src/lib/solana/nftCore.ts), with real lamports moving:
 *
 *   1. creator: mpl-core collection + royalty initialize, WITH Sigma's mint
 *      authority named as an UpdateDelegate additional delegate
 *   2. creator funds a fresh BUYER keypair
 *   3. buyer: one transaction — price → creator, 1% fee → treasury, createV1
 *      with authority = the mint authority; buyer signs, mint authority
 *      co-signs (the server's role), send
 *   4. read back: asset owner = buyer, asset in collection, creator balance
 *      +price, treasury balance +fee, and decodePaidMintTx (the server's
 *      verifier) reads exactly those figures from the signed transaction
 *
 * Usage:
 *   SOLANA_RPC_URL=<devnet rpc> NFT_E2E_KEYPAIR=~/.sigma-keys/deploy-wallet-id.json \
 *   NFT_MINT_AUTHORITY_KEYPAIR=~/.sigma-keys/nft-mint-authority-devnet.json \
 *     tsx scripts/nft-paid-mint-e2e-devnet.ts --treasury <platform treasury pubkey> [--price-lamports 10000000]
 *
 * Costs ~0.07 SOL of devnet funds from the creator key (buyer funding + rent).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  buildCreateCollectionTx,
  buildPaidMintTx,
  decodePaidMintTx,
  fetchCoreAsset,
  fetchCoreCollection,
  mintFeeLamports,
  verifyCollectionRoyaltyWiring,
} from "../src/lib/solana/nftCore";

const RPC = process.env.SOLANA_RPC_URL;
if (!RPC) {
  console.error("SOLANA_RPC_URL is required.");
  process.exit(1);
}
const argv = process.argv.slice(2);
const flag = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
function loadKeypair(envName: string): Keypair {
  const raw = process.env[envName]?.trim();
  if (!raw) {
    console.error(`${envName} must be the PATH of a keypair file.`);
    process.exit(1);
  }
  const file = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : raw;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

async function main() {
  const connection = new Connection(RPC!, "confirmed");
  const creator = loadKeypair("NFT_E2E_KEYPAIR");
  const mintAuthority = loadKeypair("NFT_MINT_AUTHORITY_KEYPAIR");
  const treasuryFlag = flag("treasury");
  if (!treasuryFlag) {
    console.error("--treasury <pubkey> is required (the launchpad Config's platform_treasury on this cluster).");
    process.exit(1);
  }
  const treasury = new PublicKey(treasuryFlag);
  const priceLamports = BigInt(flag("price-lamports") ?? "10000000"); // 0.01 SOL
  const royaltyBps = 250;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const uri = `https://sigma-beta-sigmasocial.vercel.app/api/collections/e2e-paid/metadata.json`;

  console.log(`creator           ${creator.publicKey.toBase58()}`);
  console.log(`mint authority    ${mintAuthority.publicKey.toBase58()}`);
  console.log(`treasury          ${treasury.toBase58()}`);
  console.log(`price             ${priceLamports} lamports · fee ${mintFeeLamports(priceLamports)} lamports (1%)`);

  // ── 1. collection with the delegate ──
  const built = await buildCreateCollectionTx({
    connection,
    creator: creator.publicKey,
    name: `Sigma Paid E2E ${stamp}`,
    uri,
    royaltyBps,
    treasury,
    mintDelegate: mintAuthority.publicKey,
  });
  const sig1 = await sendAndConfirmTransaction(connection, built.tx, [creator, built.collectionKeypair], { commitment: "confirmed" });
  console.log(`\ncollection        ${built.collection.toBase58()}`);
  console.log(`create tx         ${sig1}`);
  const wiring = await verifyCollectionRoyaltyWiring(connection, built.collection, royaltyBps);
  if (!wiring.ok) {
    console.error("WIRING MISMATCH:", wiring.reasons.join("; "));
    process.exit(2);
  }
  const onChain = await fetchCoreCollection(connection, built.collection);
  if (!onChain?.mintDelegates.some((d) => d.equals(mintAuthority.publicKey))) {
    console.error("the collection does not name the mint authority as an additional delegate");
    process.exit(2);
  }
  console.log(`delegates         [${onChain.mintDelegates.map((d) => d.toBase58().slice(0, 6) + "…").join(", ")}]`);

  // ── 2. a fresh buyer, funded ──
  const buyer = Keypair.generate();
  const fund = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: creator.publicKey, toPubkey: buyer.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL })
  );
  await sendAndConfirmTransaction(connection, fund, [creator], { commitment: "confirmed" });
  console.log(`\nbuyer             ${buyer.publicKey.toBase58()} (funded 0.05 SOL)`);

  const creatorBefore = await connection.getBalance(creator.publicKey, "confirmed");
  const treasuryBefore = await connection.getBalance(treasury, "confirmed");

  // ── 3. the paid mint: buyer signs, mint authority co-signs ──
  const paid = await buildPaidMintTx({
    connection,
    buyer: buyer.publicKey,
    creator: creator.publicKey,
    treasury,
    mintDelegate: mintAuthority.publicKey,
    collection: built.collection,
    priceLamports,
    name: `Sigma Paid E2E ${stamp} #0`,
    uri: uri.replace("metadata.json", "items/0/metadata.json"),
  });
  const bh = await connection.getLatestBlockhash("confirmed");
  paid.tx.recentBlockhash = bh.blockhash;
  paid.tx.feePayer = buyer.publicKey;
  // The buyer's side, as the browser would produce it.
  paid.tx.partialSign(paid.assetKeypair);
  paid.tx.partialSign(buyer);
  const buyerSigned = Transaction.from(paid.tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
  // The server's side: decode, check, co-sign, send.
  const decoded = decodePaidMintTx(buyerSigned);
  if (!decoded) {
    console.error("decodePaidMintTx could not read the transaction");
    process.exit(2);
  }
  const toCreator = decoded.transfers.find((t) => t.to.equals(creator.publicKey))?.lamports ?? 0n;
  const toTreasury = decoded.transfers.find((t) => t.to.equals(treasury))?.lamports ?? 0n;
  const checks = [
    [decoded.feePayer.equals(buyer.publicKey), "fee payer is the buyer"],
    [decoded.transfers.every((t) => t.from.equals(buyer.publicKey)), "every transfer is from the buyer"],
    [toCreator === priceLamports, `price to creator = ${priceLamports}`],
    [toTreasury === mintFeeLamports(priceLamports), `fee to treasury = ${mintFeeLamports(priceLamports)}`],
    [decoded.create.collection.equals(built.collection), "create targets the collection"],
    [decoded.create.authority.equals(mintAuthority.publicKey), "create authority is the mint authority"],
    [decoded.create.payer.equals(buyer.publicKey) && decoded.create.owner.equals(buyer.publicKey), "buyer pays and owns"],
    [decoded.foreign === 0, "no foreign instructions"],
  ] as const;
  for (const [ok, what] of checks) {
    console.log(`  ${ok ? "OK  " : "FAIL"} ${what}`);
    if (!ok) process.exit(2);
  }
  buyerSigned.partialSign(mintAuthority);
  const sig2 = await connection.sendRawTransaction(buyerSigned.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
  await connection.confirmTransaction({ signature: sig2, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
  console.log(`\nasset             ${paid.asset.toBase58()}`);
  console.log(`mint tx           ${sig2}`);

  // ── 4. read back ──
  const asset = await fetchCoreAsset(connection, paid.asset);
  const creatorAfter = await connection.getBalance(creator.publicKey, "confirmed");
  const treasuryAfter = await connection.getBalance(treasury, "confirmed");
  const results = [
    [!!asset && asset.owner.equals(buyer.publicKey), "asset owner is the buyer"],
    [!!asset && !!asset.collection && asset.collection.equals(built.collection), "asset is in the collection"],
    [BigInt(creatorAfter - creatorBefore) === priceLamports, `creator balance +${creatorAfter - creatorBefore} (expected +${priceLamports})`],
    [BigInt(treasuryAfter - treasuryBefore) === mintFeeLamports(priceLamports), `treasury balance +${treasuryAfter - treasuryBefore} (expected +${mintFeeLamports(priceLamports)})`],
  ] as const;
  for (const [ok, what] of results) {
    console.log(`  ${ok ? "OK  " : "FAIL"} ${what}`);
    if (!ok) process.exit(2);
  }
  console.log("\nPAID MINT END-TO-END OK");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
