// Digital Asset Standard (DAS) read layer for the Diamond cNFT collection. Compressed NFTs
// are NOT normal token accounts, so ownership + inventory MUST come from a DAS RPC (Helius,
// per design D4) — getTokenAccountsByOwner won't see them. Plain JSON-RPC over fetch; no
// SDK dependency, imports nothing from Fable 5.
//
// STATUS: runtime-verified on devnet — these reads drive the real on-chain grid and the
// proven list→buy flow (getAsset / getAssetsByGroup / getAssetWithProof against the minted
// collection). The one field still to pin against a real response is the animation_url media
// resolution (see animationUrlOf below).
import { DIAMONDS_DAS_RPC_URL, DIAMONDS_COLLECTION } from "./config";
import type { DasAsset, DasAssetList, DasAssetProof, DiamondNft } from "./types";
import type { DiamondTier } from "@/lib/diamonds/tiers";

async function dasRpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
  if (!DIAMONDS_DAS_RPC_URL) {
    throw new Error("DAS RPC not configured (set NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL)");
  }
  const res = await fetch(DIAMONDS_DAS_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "diamonds", method, params }),
  });
  if (!res.ok) throw new Error(`DAS ${method} HTTP ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(`DAS ${method}: ${json.error.message}`);
  // A DAS server can legitimately return result:null (e.g. getAsset for an unknown id);
  // loose equality catches both null and undefined so callers never get a null cast as T.
  if (json.result == null) throw new Error(`DAS ${method}: empty result`);
  return json.result;
}

export function getAsset(id: string): Promise<DasAsset> {
  return dasRpc<DasAsset>("getAsset", { id });
}

/** Batch metadata fetch (for the listed-diamonds grid). Items may be null for an
 *  unknown id; the array itself is non-null. */
export function getAssetBatch(ids: string[]): Promise<(DasAsset | null)[]> {
  return dasRpc<(DasAsset | null)[]>("getAssetBatch", { ids });
}

/** Owned diamonds for "your collection" + the Owned card state. */
export function getAssetsByOwner(owner: string, page = 1, limit = 1000): Promise<DasAssetList> {
  return dasRpc<DasAssetList>("getAssetsByOwner", { ownerAddress: owner, page, limit });
}

/** Whole-collection reads for the marketplace grid + per-tier supply counts. */
export function getCollectionAssets(page = 1, limit = 1000): Promise<DasAssetList> {
  return dasRpc<DasAssetList>("getAssetsByGroup", {
    groupKey: "collection",
    groupValue: DIAMONDS_COLLECTION,
    page,
    limit,
  });
}

/** Merkle proof needed to transfer a cNFT (Vault win + settlement, Phase 2/3). */
export function getAssetProof(id: string): Promise<DasAssetProof> {
  return dasRpc<DasAssetProof>("getAssetProof", { id });
}

function attr(asset: DasAsset, traitType: string): string {
  const a = asset.content?.metadata?.attributes?.find(
    (x) => x.trait_type.toLowerCase() === traitType.toLowerCase()
  );
  return String(a?.value ?? "");
}

function tierFromAsset(asset: DasAsset): DiamondTier | null {
  // metadata Tier value is "Gold" | "Blue" | "Green" (see DESIGN §2.2)
  const v = attr(asset, "Tier").toLowerCase();
  return v === "gold" || v === "blue" || v === "green" ? v : null;
}

/** The diamond's serial (edition number). Prefer an explicit "Edition" attribute — the
 *  canonical, per-NFT-metadata source — and otherwise fall back to the serial encoded in
 *  the on-chain name ("Sigma Diamond — Gold #7" → 7). The devnet test mint shares one JSON
 *  per tier (no Edition attribute), so the name is where the real serial lives; honoring the
 *  attribute first keeps a future per-NFT mint correct without a code change. 0 when neither
 *  is present. (Number("") is 0, so the empty-Edition case must be guarded explicitly.) */
function serialFromAsset(asset: DasAsset): number {
  const editionRaw = attr(asset, "Edition");
  if (editionRaw !== "" && Number.isFinite(Number(editionRaw))) return Number(editionRaw);
  const name = asset.content?.metadata?.name ?? "";
  const m = name.match(/#\s*(\d+)\s*$/);
  return m ? Number(m[1]) : 0;
}

// Resolve the animated clip from wherever the provider surfaces it: Helius `links`, then
// the off-chain metadata, then a video entry in files[] (the spec-canonical place). The
// exact location must still be confirmed against a real getAsset response on devnet.
function animationUrlOf(asset: DasAsset): string | undefined {
  const c = asset.content;
  const video = c?.files?.find((f) => f.mime?.startsWith("video/"));
  return c?.links?.animation_url ?? c?.metadata?.animation_url ?? video?.cdn_uri ?? video?.uri;
}

/** True only for a member of the Sigma Diamonds collection. DAS fills `grouping` from the
 *  asset's on-chain collection, so it can't be forged by metadata — unlike the `Tier`
 *  attribute, which anyone can put in an airdropped cNFT's JSON. */
function inDiamondsCollection(asset: DasAsset): boolean {
  if (!DIAMONDS_COLLECTION) return false;
  return (asset.grouping ?? []).some(
    (g) => g.group_key === "collection" && g.group_value === DIAMONDS_COLLECTION
  );
}

/** Map a DAS asset → diamonds domain. Returns null for anything outside the Diamonds
 *  collection, not tier-tagged, or missing an owner. The collection check is what keeps
 *  OWNER reads (getAssetsByOwner → portfolio, holdings, the List form) from showing a
 *  scam airdrop with metadata Tier=Gold as a Sigma Gold Diamond. */
export function dasAssetToDiamond(asset: DasAsset): DiamondNft | null {
  if (!inDiamondsCollection(asset)) return null;
  const tier = tierFromAsset(asset);
  if (!tier) return null;
  const owner = asset.ownership?.owner ?? "";
  if (!owner) return null;
  return {
    assetId: asset.id,
    tier,
    serial: serialFromAsset(asset),
    owner,
    name: asset.content?.metadata?.name ?? `${tier} diamond`,
    animationUrl: animationUrlOf(asset),
  };
}

/** Convenience: every diamond across paginated pages of a DAS list call. Terminate on the
 *  REQUESTED page size (a provider that omits/zeros the echoed `limit` would otherwise never
 *  satisfy `< list.limit`), with an empty-page backstop. maxPages bounds the worst case
 *  (25 × 1000 = 25k ≥ the ~20k supply). */
export async function collectDiamonds(
  fetchPage: (page: number) => Promise<DasAssetList>,
  pageLimit = 1000,
  maxPages = 25
): Promise<DiamondNft[]> {
  const out: DiamondNft[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const list = await fetchPage(page);
    for (const item of list.items) {
      const d = dasAssetToDiamond(item);
      if (d) out.push(d);
    }
    if (list.items.length === 0 || list.items.length < pageLimit) break; // last page
  }
  return out;
}
