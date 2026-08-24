// GET /api/portfolio/collectibles?owner=<wallet> — the viewer's REAL diamond
// cNFT collectibles, read from the on-chain DAS index. Returns an empty list
// when the on-chain diamonds feature isn't configured (isDiamondsOnchain) or
// the wallet owns none — never the demo sample.
import { NextResponse } from "next/server";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import { getAssetsByOwner, collectDiamonds } from "@/lib/diamonds/onchain/dasClient";
import type { CollectibleVM } from "@/lib/portfolio/types";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";

export const runtime = "nodejs";

export async function GET(req: Request) {
  // Subject = the signed-in ACCOUNT. See src/lib/portfolio/owners.ts.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  if (owners.length === 0) {
    return NextResponse.json({ collectibles: [], onchain: false });
  }

  // Ops-gated: no on-chain DAS configured → honestly empty, not demo.
  if (!isDiamondsOnchain()) {
    return NextResponse.json({ collectibles: [], onchain: false });
  }

  try {
    const diamonds = (
      await Promise.all(
        owners.map((owner) =>
          collectDiamonds((page) => getAssetsByOwner(owner, page, 1000))
        )
      )
    ).flat();
    const collectibles: CollectibleVM[] = diamonds.map((d) => ({
      id: d.assetId,
      tier: d.tier,
      serial: d.serial,
    }));
    return NextResponse.json({ collectibles, onchain: true });
  } catch (e) {
    console.error("[portfolio/collectibles] DAS failed:", e);
    return NextResponse.json({ collectibles: [], onchain: true, error: "DAS_FAILED" });
  }
}
