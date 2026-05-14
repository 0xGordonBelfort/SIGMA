// Proxy to Magic Eden's public API for NFT collection lookup.
// Used by the live-room Ticker tab to find a collection by name or
// symbol (e.g. "degod", "okay bears", "mad lads") and surface its
// floor price, volume, and listed count alongside the existing
// Pump.fun token search results.
//
// We hit Magic Eden's symbol-based endpoint:
//   GET https://api-mainnet.magiceden.dev/v2/collections/{symbol}
//   GET https://api-mainnet.magiceden.dev/v2/collections/{symbol}/stats
// in parallel. ME's symbol convention is lowercase+underscored, so we
// normalize the user's free-text query before the lookup. If the
// collection isn't on ME (404 or any error), we return an empty
// array — the UI just doesn't render anything, per spec ("no need
// for other sources").
import { NextResponse } from "next/server";
import type { MagicEdenCollection } from "@/lib/magiceden";

const ME_BASE = "https://api-mainnet.magiceden.dev/v2";
const LAMPORTS_PER_SOL = 1_000_000_000;

// Best-effort conversion from a free-text query into Magic Eden's
// symbol convention (lowercase, underscore-separated, alphanumeric
// only). "Okay Bears" → "okay_bears", "Mad Lads" → "mad_lads",
// "DeGods" → "degods".
function normalizeSymbol(q: string): string {
  return q
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (!q) return NextResponse.json({ collections: [] });

  const symbol = normalizeSymbol(q);
  if (!symbol) return NextResponse.json({ collections: [] });

  try {
    // Fetch metadata + stats in parallel. Either can fail
    // independently; we fall back to defaults if stats 404s but
    // require metadata to resolve at all.
    const [metaRes, statsRes] = await Promise.all([
      fetch(`${ME_BASE}/collections/${symbol}`, {
        cache: "no-store",
        headers: { accept: "application/json" },
      }),
      fetch(`${ME_BASE}/collections/${symbol}/stats`, {
        cache: "no-store",
        headers: { accept: "application/json" },
      }),
    ]);

    if (!metaRes.ok) return NextResponse.json({ collections: [] });

    const meta: { symbol?: string; name?: string; image?: string } =
      await metaRes.json();
    const stats: {
      floorPrice?: number;
      listedCount?: number;
      volumeAll?: number;
    } = statsRes.ok ? await statsRes.json() : {};

    const collection: MagicEdenCollection = {
      symbol: meta.symbol ?? symbol,
      name: meta.name ?? symbol,
      image: meta.image ?? null,
      floorPriceSol:
        typeof stats.floorPrice === "number"
          ? stats.floorPrice / LAMPORTS_PER_SOL
          : 0,
      volumeAllSol:
        typeof stats.volumeAll === "number"
          ? stats.volumeAll / LAMPORTS_PER_SOL
          : 0,
      listedCount:
        typeof stats.listedCount === "number" ? stats.listedCount : 0,
    };

    return NextResponse.json({ collections: [collection] });
  } catch {
    return NextResponse.json({ collections: [] });
  }
}
