// The core Vault-win primitive: the TREASURY (the cNFT's leaf owner) transfers an
// awardable diamond of a given TIER directly to the WINNER via a Bubblegum v2 transferV2.
// No marketplace, no Listing PDA, no settlement program — the treasury signs as the leaf
// owner. This is exactly what the server-side Vault-win endpoint will call on a real win.
//   SOLANA_RPC_URL=<helius-devnet> node scripts/vault-transfer.mjs <winnerPubkey> <gold|blue|green>
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, publicKey, some } from "@metaplex-foundation/umi";
import { dasApi } from "@metaplex-foundation/digital-asset-standard-api";
import { getAssetWithProof, transferV2 } from "@metaplex-foundation/mpl-bubblegum";
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL;
if (!RPC) throw new Error("set SOLANA_RPC_URL");
const WINNER = process.argv[2] || "HmvhvxnusrwAuFUu3CDL2cZfbFedsVWC8v5Y3ta8prbp";
const TIER = (process.argv[3] || "gold").toLowerCase();
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const TREASURY_KP_PATH =
  process.env.DIAMONDS_KEYPAIR ?? join(homedir(), ".sigma-keys/diamonds-treasury-devnet.json");

const treasuryKp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(TREASURY_KP_PATH, "utf8"))));
const umi = createUmi(RPC).use(dasApi());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(treasuryKp.secretKey)));
const treasury = umi.identity.publicKey.toString();
const attr = (a, t) => a.content?.metadata?.attributes?.find((x) => (x.trait_type || "").toLowerCase() === t.toLowerCase())?.value ?? "";

// Pick an awardable diamond: treasury-owned, of the won TIER. The leaf OWNER can transfer
// regardless of any (stale) delegate, so we don't filter on delegate.
const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
const cand = list.items.find((a) => a.ownership?.owner === treasury && attr(a, "Tier").toLowerCase() === TIER);
if (!cand) throw new Error(`no awardable ${TIER} diamond still owned by the treasury`);
console.log(`awarding ${attr(cand, "Tier")} "${cand.content?.metadata?.name}" (${cand.id})`);
console.log(`  treasury ${treasury.slice(0, 6)}… → winner ${WINNER}`);

const p = await getAssetWithProof(umi, publicKey(cand.id), { truncateCanopy: true });
const { signature } = await transferV2(umi, {
  leafOwner: p.leafOwner,          // treasury (current owner)
  leafDelegate: p.leafDelegate,    // current delegate (reset on transfer)
  newLeafOwner: publicKey(WINNER), // the winner
  merkleTree: p.merkleTree,        // treeConfig is auto-derived
  coreCollection: publicKey(COLL),
  root: p.root,
  dataHash: p.dataHash,
  creatorHash: p.creatorHash,
  assetDataHash: some(p.asset_data_hash ?? p.assetDataHash),
  flags: some(Number(p.flags ?? 0)),
  nonce: p.nonce,
  index: p.index,
  proof: p.proof,
}).sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });

const sig = Buffer.from(signature).toString("base64");
console.log(`transfer tx: ${sig.slice(0, 24)}…`);

// Confirm the new owner via DAS (poll for re-index).
let ok = false;
for (let i = 0; i < 20; i++) {
  const a = await umi.rpc.getAsset(publicKey(cand.id));
  if (a.ownership.owner === WINNER) { ok = true; break; }
  if (i === 0) console.log("  waiting for DAS to reflect the new owner…");
  await new Promise((r) => setTimeout(r, 3000));
}
console.log(ok
  ? `\n✅ PASS — ${cand.id} is now owned by the winner. The Vault delivered a real cNFT.`
  : `\n⚠️ transfer landed but DAS hasn't re-indexed the new owner yet (lag) — check getAsset shortly.`);
process.exit(ok ? 0 : 1);
