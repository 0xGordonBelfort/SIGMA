// Seed N real listings on devnet (treasury lists some of its diamonds), then
// read them back via getProgramAccounts to verify the listings reader
// (89-byte Listing account + field offsets). Seeds the grid for review.
//   SOLANA_RPC_URL=<helius-devnet> node scripts/seed-listings.mjs [N]
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, publicKey } from "@metaplex-foundation/umi";
import { dasApi } from "@metaplex-foundation/digital-asset-standard-api";
import { getAssetWithProof } from "@metaplex-foundation/mpl-bubblegum";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL;
const N = Number(process.argv[2] || 3);
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const LIST_DISC = Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]);
// Bubblegum v2 stack (list_diamond now does the delegateV2 CPI itself).
const BUBBLEGUM = new PublicKey("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
const MPL_NOOP = new PublicKey("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
const MPL_COMPRESSION = new PublicKey("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
const PRICES = [15_000_000, 30_000_000, 45_000_000, 22_000_000, 60_000_000];

const kp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const treasuryKp = kp("/Users/maxgains/Documents/Claude/Projects/sigma app 1/.secrets/diamonds-treasury-devnet.json");
const deployKp = kp(join(homedir(), ".config/solana/id.json"));
const conn = new Connection(RPC, "confirmed");
const deriveListing = (a) => PublicKey.findProgramAddressSync([Buffer.from("listing"), a.toBuffer()], PROGRAM_ID)[0];
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const to32 = (x) => x instanceof Uint8Array ? Buffer.from(x) : Array.isArray(x) ? Buffer.from(x) : new PublicKey(x).toBuffer();

async function main() {
  const umi = createUmi(RPC).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(treasuryKp.secretKey)));
  const seller = treasuryKp.publicKey;
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);

  if ((await conn.getBalance(seller)) < 0.02 * LAMPORTS_PER_SOL) {
    await sendAndConfirmTransaction(conn, new Transaction().add(
      SystemProgram.transfer({ fromPubkey: deployKp.publicKey, toPubkey: seller, lamports: 0.05 * LAMPORTS_PER_SOL })
    ), [deployKp]);
    console.log("funded treasury");
  }

  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
  let made = 0;
  for (const a of list.items) {
    if (made >= N) break;
    if (a.ownership.owner !== seller.toBase58()) continue;
    const assetId = new PublicKey(a.id);
    const listingPda = deriveListing(assetId);
    if (await conn.getAccountInfo(listingPda)) continue;
    if (a.ownership.delegate && a.ownership.delegate !== seller.toBase58()) continue;

    const p = await getAssetWithProof(umi, publicKey(a.id), { truncateCanopy: true });
    const merkleTree = new PublicKey(p.merkleTree);
    const [treeConfig] = PublicKey.findProgramAddressSync([merkleTree.toBuffer()], BUBBLEGUM);
    const price = PRICES[made % PRICES.length];
    // list_diamond(asset_id, price, delegate_args) — the program delegates the leaf itself.
    const data = Buffer.concat([
      Buffer.from(LIST_DISC), assetId.toBuffer(), u64(price),
      to32(p.root), to32(p.dataHash), to32(p.creatorHash),
      to32(p.collection_hash ?? p.collectionHash), to32(p.asset_data_hash ?? p.assetDataHash),
      Buffer.from([Number(p.flags ?? 0) & 0xff]), u64(p.nonce), u32(Number(p.index)),
    ]);
    const listIx = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: config, isSigner: false, isWritable: true },
        { pubkey: listingPda, isSigner: false, isWritable: true },
        { pubkey: seller, isSigner: true, isWritable: true },
        { pubkey: treeConfig, isSigner: false, isWritable: true },
        { pubkey: merkleTree, isSigner: false, isWritable: true },
        { pubkey: new PublicKey(p.leafDelegate), isSigner: false, isWritable: false },
        { pubkey: MPL_NOOP, isSigner: false, isWritable: false },
        { pubkey: MPL_COMPRESSION, isSigner: false, isWritable: false },
        { pubkey: BUBBLEGUM, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ...p.proof.map((n) => ({ pubkey: new PublicKey(n), isSigner: false, isWritable: false })),
      ],
      data,
    });
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(listIx), [treasuryKp], { commitment: "confirmed" });
    console.log(`listed ${a.id} @ ${price / LAMPORTS_PER_SOL} SOL  (${sig.slice(0, 12)}…)`);
    made++;
  }
  console.log(`\nseeded ${made} new listings`);

  // Read back via getProgramAccounts (verifies the listings reader).
  const accs = await conn.getProgramAccounts(PROGRAM_ID, { filters: [{ dataSize: 89 }] });
  console.log(`\n=== getProgramAccounts(dataSize=89) → ${accs.length} listings on-chain ===`);
  for (const a of accs) {
    const d = a.account.data;
    console.log({
      listing: a.pubkey.toBase58().slice(0, 8),
      asset: new PublicKey(d.subarray(8, 40)).toBase58().slice(0, 8),
      seller: new PublicKey(d.subarray(40, 72)).toBase58().slice(0, 8),
      price: Number(d.readBigUInt64LE(72)) / LAMPORTS_PER_SOL,
    });
  }
}

main().catch((e) => { console.error("FAILED:", e?.message ?? e); if (e?.logs) console.error(e.logs.join("\n")); process.exit(1); });
