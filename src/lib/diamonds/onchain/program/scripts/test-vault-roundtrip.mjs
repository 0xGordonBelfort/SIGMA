// Prove the full Vault scan → award round-trip end-to-end (real prod DB + real devnet chain),
// replaying exactly what POST /api/diamonds/vault/scan does:
//   atomic conditional debit → roll (forced win here) → dispenser-signed transferV2 → ledger.
// Uses an EPHEMERAL test user (created → tested → DELETED) so nothing lingers in prod.
//   DATABASE_URL=<prod> SOLANA_RPC_URL=<helius-devnet> node scripts/test-vault-roundtrip.mjs [tier=green]
import { PrismaClient } from "@prisma/client";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, publicKey, some } from "@metaplex-foundation/umi";
import { dasApi } from "@metaplex-foundation/digital-asset-standard-api";
import { getAssetWithProof, transferV2 } from "@metaplex-foundation/mpl-bubblegum";
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const RPC = process.env.SOLANA_RPC_URL;
const TIER = (process.argv[2] || "green").toLowerCase();
const COST = 500;
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const DISP_PATH =
  process.env.DIAMONDS_DISPENSER_SECRET_KEY ?? join(homedir(), ".sigma-keys/diamonds-dispenser-devnet.json");

const prisma = new PrismaClient();
const dispenser = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(DISP_PATH, "utf8"))));
const umi = createUmi(RPC).use(dasApi());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(dispenser.secretKey)));
const dispAddr = dispenser.publicKey.toBase58();
const attr = (a, t) => a.content?.metadata?.attributes?.find((x) => (x.trait_type || "").toLowerCase() === t.toLowerCase())?.value ?? "";

// The award half (server award.ts logic): pick a dispenser-owned diamond of `tier`, transferV2
// to `winner`. Retries on the DAS stale-proof error (0x1771) with a fresh proof.
async function award(tier, winner) {
  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 1000 });
  const cand = list.items.find((a) => a.ownership?.owner === dispAddr && attr(a, "Tier").toLowerCase() === tier);
  if (!cand) throw new Error(`OUT_OF_STOCK: dispenser has no ${tier}`);
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const p = await getAssetWithProof(umi, publicKey(cand.id), { truncateCanopy: true });
      const { signature } = await transferV2(umi, {
        leafOwner: p.leafOwner, leafDelegate: p.leafDelegate, newLeafOwner: publicKey(winner),
        merkleTree: p.merkleTree, coreCollection: publicKey(COLL),
        root: p.root, dataHash: p.dataHash, creatorHash: p.creatorHash,
        assetDataHash: some(p.asset_data_hash ?? p.assetDataHash), flags: some(Number(p.flags ?? 0)),
        nonce: p.nonce, index: p.index, proof: p.proof,
      }).sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
      return { assetId: cand.id, signature: Buffer.from(signature).toString("base64").slice(0, 22) + "…" };
    } catch (e) {
      const stale = String(e?.message || e).includes("0x1771");
      if (!stale || attempt === 4) throw e;
      console.log(`  award attempt ${attempt} hit stale-proof (0x1771); waiting + retrying with a fresh proof…`);
      await new Promise((r) => setTimeout(r, 8000));
    }
  }
}

async function main() {
  // Ephemeral test user with a fresh winner wallet.
  const winner = Keypair.generate();
  const tag = "__vaulttest__" + randomUUID().slice(0, 8);
  const user = await prisma.user.create({
    data: { username: tag, email: `${tag}@vaulttest.local`, embeddedWalletAddress: winner.publicKey.toBase58(), greenDiamonds: 2000 },
    select: { id: true, greenDiamonds: true },
  });
  console.log(`ephemeral test user ${user.id.slice(0, 8)}… · winner wallet ${winner.publicKey.toBase58()}`);
  console.log(`start balance: ${user.greenDiamonds} Green · forcing a ${TIER.toUpperCase()} win\n`);

  let pass = false;
  try {
    // 1) atomic conditional debit (the race-proof endpoint pattern)
    const debit = await prisma.user.updateMany({
      where: { id: user.id, greenDiamonds: { gte: COST }, frozenAt: null },
      data: { greenDiamonds: { decrement: COST } },
    });
    if (debit.count !== 1) throw new Error("debit failed");
    // 2) roll (forced win) + 3) ledger row PENDING
    const scan = await prisma.diamondVaultScan.create({
      data: { userId: user.id, nonce: randomUUID(), cost: COST, outcome: TIER, status: "PENDING" },
      select: { id: true },
    });
    console.log("debited 500 + ledger row PENDING → delivering the cNFT…");
    // 4) deliver the cNFT from the dispenser
    const res = await award(TIER, winner.publicKey.toBase58());
    // 5) mark AWARDED
    await prisma.diamondVaultScan.update({ where: { id: scan.id }, data: { status: "AWARDED", assetId: res.assetId, txSig: res.signature, settledAt: new Date() } });

    // verify
    const after = await prisma.user.findUnique({ where: { id: user.id }, select: { greenDiamonds: true } });
    const row = await prisma.diamondVaultScan.findUnique({ where: { id: scan.id } });
    let onchainOwner = null;
    for (let i = 0; i < 15; i++) { const a = await umi.rpc.getAsset(publicKey(res.assetId)); if (a.ownership.owner === winner.publicKey.toBase58()) { onchainOwner = a.ownership.owner; break; } await new Promise((r) => setTimeout(r, 3000)); }

    const balOk = after.greenDiamonds === 1500;
    const rowOk = row.status === "AWARDED" && row.assetId === res.assetId;
    const chainOk = onchainOwner === winner.publicKey.toBase58();
    console.log(`\n  balance 2000→${after.greenDiamonds} (expect 1500): ${balOk ? "✓" : "✗"}`);
    console.log(`  ledger row AWARDED + assetId ${res.assetId.slice(0, 8)}…: ${rowOk ? "✓" : "✗"}`);
    console.log(`  on-chain owner of the cNFT == winner: ${chainOk ? "✓" : "✗"} (tx ${res.signature})`);
    pass = balOk && rowOk && chainOk;
  } finally {
    await prisma.user.delete({ where: { id: user.id } }); // cascade removes the scan row
    console.log("cleaned up the ephemeral test user.");
  }
  console.log(pass ? "\n✅ FULL SCAN → AWARD ROUND-TRIP VERIFIED on devnet + prod DB." : "\n❌ round-trip FAILED — see above.");
  await prisma.$disconnect();
  process.exit(pass ? 0 : 1);
}
main().catch(async (e) => { console.error("FAILED:", e?.message ?? e); await prisma.$disconnect(); process.exit(1); });
