// GET /api/portfolio/collectibles?owner=<wallet> — the viewer's REAL diamond
// cNFT collectibles, read from the on-chain DAS index. Returns an empty list
// when the on-chain diamonds feature isn't configured (isDiamondsOnchain) or
// the wallet owns none — never the demo sample.
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import { getAssetsByOwner, collectDiamonds } from "@/lib/diamonds/onchain/dasClient";
import type { CollectibleVM } from "@/lib/portfolio/types";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner");
  if (!owner) {
    return NextResponse.json({ error: "MISSING_OWNER" }, { status: 400 });
  }
  try {
    new PublicKey(owner);
  } catch {
    return NextResponse.json({ error: "INVALID_OWNER" }, { status: 400 });
  }

  // Ops-gated: no on-chain DAS configured → honestly empty, not demo.
  if (!isDiamondsOnchain()) {
    return NextResponse.json({ collectibles: [], onchain: false });
  }

  try {
    const diamonds = await collectDiamonds((page) => getAssetsByOwner(owner, page, 1000));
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
