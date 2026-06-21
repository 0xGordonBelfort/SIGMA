// Verify the DAS read layer against the minted devnet collection — exercises the SAME
// dasClient the app will use. Run with:
//   NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL=<helius> NEXT_PUBLIC_DIAMONDS_COLLECTION=<coll> \
//   NEXT_PUBLIC_DIAMONDS_TREASURY=<treasury> npx tsx .../verifyReads.ts
import { getAssetsByOwner, getCollectionAssets, collectDiamonds } from "../dasClient";
import { DIAMONDS_TREASURY, isDiamondsReadConfigured, missingReadEnvKeys } from "../config";

const EXPECTED = 9;

async function main() {
  console.log("read configured:", isDiamondsReadConfigured(), "| missing:", missingReadEnvKeys());
  const owner = DIAMONDS_TREASURY;
  if (!owner) throw new Error("set NEXT_PUBLIC_DIAMONDS_TREASURY");

  // Poll until the indexer has all mapped diamonds (off-chain attribute indexing can lag).
  let diamonds: Awaited<ReturnType<typeof collectDiamonds>> = [];
  for (let i = 0; i < 30; i++) {
    diamonds = await collectDiamonds((p) => getAssetsByOwner(owner, p, 1000));
    if (diamonds.length >= EXPECTED) break;
    const raw = await getAssetsByOwner(owner, 1, 1000);
    console.log(`indexing… owner assets=${raw.total}, mapped diamonds=${diamonds.length}/${EXPECTED} (retry ${i + 1})`);
    await new Promise((r) => setTimeout(r, 4000));
  }

  console.log("\n=== getAssetsByOwner(treasury) → dasAssetToDiamond ===");
  console.log("mapped diamonds:", diamonds.length);
  const byTier = diamonds.reduce<Record<string, number>>((a, d) => ((a[d.tier] = (a[d.tier] || 0) + 1), a), {});
  console.log("per-tier:", JSON.stringify(byTier));
  for (const d of diamonds) {
    console.log(`  ${d.name} | tier=${d.tier} | owner=${d.owner.slice(0, 6)}… | anim=${d.animationUrl ?? "—"}`);
  }

  console.log("\n=== getCollectionAssets() (marketplace grid source) ===");
  const collDiamonds = await collectDiamonds((p) => getCollectionAssets(p, 1000));
  console.log("collection diamonds:", collDiamonds.length);

  const ok = diamonds.length === EXPECTED && byTier.gold === 3 && byTier.blue === 3 && byTier.green === 3;
  console.log("\n" + (ok ? "READ LAYER VERIFIED ✅ — 9 diamonds (3 gold / 3 blue / 3 green) read from on-chain DAS" : "counts off — see above (likely still indexing)"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
