// Provision the Vault "dispenser" hot wallet on devnet: generate (or reuse) a dedicated
// keypair, fund it for tx fees, and move awardable diamonds from the TREASURY into it.
// The /api/diamonds/vault/scan endpoint then awards from the dispenser — so a server-key
// compromise can drain at most the dispenser's inventory, never the treasury.
//
//   SOLANA_RPC_URL=<helius-devnet> node scripts/setup-dispenser.mjs [perTier=2]
//
// Prints the dispenser pubkey + the JSON byte array to put in DIAMONDS_DISPENSER_SECRET_KEY.
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, publicKey, some } from "@metaplex-foundation/umi";
import { dasApi } from "@metaplex-foundation/digital-asset-standard-api";
import { getAssetWithProof, transferV2 } from "@metaplex-foundation/mpl-bubblegum";
import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL;
if (!RPC) throw new Error("set SOLANA_RPC_URL");
const PER_TIER = Number(process.argv[2] || 2);
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const SECRETS = join(homedir(), ".sigma-keys");
const DISPENSER_PATH =
  process.env.DIAMONDS_DISPENSER_SECRET_KEY ?? join(SECRETS, "diamonds-dispenser-devnet.json");

const kp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const treasuryKp = kp(process.env.DIAMONDS_KEYPAIR ?? join(SECRETS, "diamonds-treasury-devnet.json"));
const deployKp = kp(join(homedir(), ".config/solana/id.json"));
const conn = new Connection(RPC, "confirmed");

// 1) dispenser keypair (reuse if it already exists, so reruns top up the same wallet).
let dispenser;
if (existsSync(DISPENSER_PATH)) {
  dispenser = kp(DISPENSER_PATH);
  console.log("reusing dispenser:", dispenser.publicKey.toBase58());
} else {
  dispenser = Keypair.generate();
  writeFileSync(DISPENSER_PATH, JSON.stringify([...dispenser.secretKey]));
  console.log("generated dispenser:", dispenser.publicKey.toBase58(), `→ ${DISPENSER_PATH}`);
}

// 2) fund it for tx fees.
if ((await conn.getBalance(dispenser.publicKey)) < 0.05 * LAMPORTS_PER_SOL) {
  await sendAndConfirmTransaction(conn, new Transaction().add(
    SystemProgram.transfer({ fromPubkey: deployKp.publicKey, toPubkey: dispenser.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL })
  ), [deployKp]);
  console.log("funded dispenser with 0.1 SOL");
}

// 3) move up to PER_TIER diamonds of each tier from the treasury into the dispenser.
const umi = createUmi(RPC).use(dasApi());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(treasuryKp.secretKey)));
const treasury = umi.identity.publicKey.toString();
const attr = (a, t) => a.content?.metadata?.attributes?.find((x) => (x.trait_type || "").toLowerCase() === t.toLowerCase())?.value ?? "";

const dispenserAddr = dispenser.publicKey.toBase58();
const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
const moved = { gold: 0, blue: 0, green: 0 };
for (const a of list.items) {
  const tier = attr(a, "Tier").toLowerCase();
  // Re-read ownership fresh (the list snapshot predates earlier transfers in this loop).
  const live = await umi.rpc.getAsset(publicKey(a.id));
  if (live.ownership?.owner !== treasury || moved[tier] === undefined || moved[tier] >= PER_TIER) continue;
  const p = await getAssetWithProof(umi, publicKey(a.id), { truncateCanopy: true });
  await transferV2(umi, {
    leafOwner: p.leafOwner, leafDelegate: p.leafDelegate, newLeafOwner: publicKey(dispenserAddr),
    merkleTree: p.merkleTree, coreCollection: publicKey(COLL),
    root: p.root, dataHash: p.dataHash, creatorHash: p.creatorHash,
    assetDataHash: some(p.asset_data_hash ?? p.assetDataHash), flags: some(Number(p.flags ?? 0)),
    nonce: p.nonce, index: p.index, proof: p.proof,
  }).sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
  moved[tier]++;
  console.log(`  moved ${tier} ${a.content?.metadata?.name} → dispenser`);
  // A transfer changes the merkle root; wait for DAS to re-index before the next proof
  // fetch, else getAssetWithProof returns a stale proof → ConcurrentMerkleTree 0x1771.
  for (let i = 0; i < 25; i++) {
    const chk = await umi.rpc.getAsset(publicKey(a.id));
    if (chk.ownership?.owner === dispenserAddr) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

console.log("\nmoved into dispenser:", moved);
console.log("\n=== set this in the SERVER env (.env.local) — never client-exposed ===");
console.log(`DIAMONDS_DISPENSER_SECRET_KEY=${JSON.stringify([...dispenser.secretKey])}`);
