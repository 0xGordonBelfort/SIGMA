// GET /api/portfolio/collectibles — the viewer's REAL collectibles, two legs:
//   1. diamond cNFTs, read from the on-chain DAS index (ops-gated by
//      isDiamondsOnchain — not configured = honestly no diamond leg);
//   2. pieces MINTED TO the account's wallets from Sigma collections, read from
//      the Mint catalog (the same source the profile Holdings tab reads,
//      lib/marketplace/holdings). Mint.ownerWallet is the mint RECIPIENT and
//      nothing updates it on a transfer or sale, so this leg is "minted to
//      you", not "held": a bought piece does not appear for the buyer and a
//      sold one stays with the minter until NFT transfers are indexed
//      (lib/marketplace/gaps.ts). The owner set is the account's Solana
//      wallets PLUS its EVM wallets, so Ethereum / Robinhood mints match too.
// Never the demo sample. A failed read of EITHER leg is a 502, not an
// authoritative empty list: PortfolioView marks ONLY its Collectibles slice
// "couldn't load" with its own Retry (the token / LP / activity legs still
// commit), where a 200 `[]` would assert the user owns nothing.
// `?only=nfts` answers with the second leg alone.
import { NextResponse } from "next/server";
import { getAddress } from "viem";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import { getAssetsByOwner, collectDiamonds } from "@/lib/diamonds/onchain/dasClient";
import type { CollectibleVM, NftCollectibleVM } from "@/lib/portfolio/types";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";
import { collectionHref } from "@/lib/collections/href";

export const runtime = "nodejs";

/** Bound on the NFT rows returned — the tab is a grid, not an export. */
const NFT_CAP = 200;

const CHAIN: Record<"SOLANA" | "ETHEREUM" | "ROBINHOOD", NftCollectibleVM["chain"]> = {
  SOLANA: "solana",
  ETHEREUM: "ethereum",
  ROBINHOOD: "robinhood",
};

/** The account's EVM addresses, in every spelling an EVM Mint row may carry.
 *  Wallet stores EVM addresses lowercase (schema); a mint recipient may have
 *  been recorded checksummed, so both forms are matched. */
async function accountEvmAddresses(): Promise<string[]> {
  const user = await getCurrentUser(); // React-cached: same call as owners.ts
  if (!user) return [];
  const rows = await prisma.wallet.findMany({
    where: { userId: user.id, chainType: "EVM" },
    select: { address: true },
  });
  const out = new Set<string>();
  for (const { address } of rows) {
    out.add(address);
    out.add(address.toLowerCase());
    try {
      out.add(getAddress(address));
    } catch {
      /* not a well-formed EVM address — the stored spelling is enough */
    }
  }
  return [...out];
}

async function loadNfts(owners: string[]): Promise<NftCollectibleVM[]> {
  if (owners.length === 0) return [];
  const mints = await prisma.mint.findMany({
    where: { ownerWallet: { in: owners }, status: "CONFIRMED" },
    orderBy: [{ mintedAt: "desc" }, { id: "desc" }],
    take: NFT_CAP,
    select: {
      id: true,
      chain: true,
      itemIndex: true,
      collectionId: true,
      collection: { select: { name: true, slug: true, avatarUrl: true } },
    },
  });
  if (mints.length === 0) return [];

  // The piece's own composited art where one exists, keyed (collection, index).
  const placed = mints.filter((m) => m.itemIndex != null);
  const items =
    placed.length === 0
      ? []
      : await prisma.generatedItem.findMany({
          where: {
            OR: placed.map((m) => ({
              collectionId: m.collectionId,
              index: m.itemIndex as number,
            })),
          },
          select: { collectionId: true, index: true, imageUrl: true },
        });
  const art = new Map(items.map((i) => [`${i.collectionId}:${i.index}`, i.imageUrl]));

  return mints.map((m) => ({
    kind: "nft" as const,
    id: m.id,
    name:
      m.itemIndex != null
        ? `${m.collection.name} #${m.itemIndex + 1}`
        : m.collection.name,
    collectionName: m.collection.name,
    href: collectionHref(m.collection.slug),
    imageUrl:
      (m.itemIndex != null ? art.get(`${m.collectionId}:${m.itemIndex}`) : null) ??
      m.collection.avatarUrl ??
      null,
    chain: CHAIN[m.chain],
    slug: m.collection.slug,
    itemIndex: m.itemIndex,
  }));
}

export async function GET(req: Request) {
  // Subject = the signed-in ACCOUNT. See src/lib/portfolio/owners.ts.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  const onchain = isDiamondsOnchain();

  let nfts: NftCollectibleVM[];
  try {
    // Solana wallets (the session-scoped owner set) + the account's EVM
    // wallets: the NFT leg is multi-chain, the diamond leg is Solana-only.
    nfts = await loadNfts([...owners, ...(await accountEvmAddresses())]);
  } catch (e) {
    console.error("[portfolio/collectibles] Mint catalog read failed:", e);
    return NextResponse.json({ error: "NFT_READ_FAILED" }, { status: 502 });
  }

  // Ops-gated: no on-chain DAS configured → no diamond leg, honestly. No
  // Solana wallet → nothing for DAS to read either.
  if (!onchain || owners.length === 0 || new URL(req.url).searchParams.get("only") === "nfts") {
    const collectibles: CollectibleVM[] = nfts;
    return NextResponse.json({ collectibles, onchain });
  }

  try {
    const diamonds = (
      await Promise.all(
        owners.map((owner) =>
          collectDiamonds((page) => getAssetsByOwner(owner, page, 1000))
        )
      )
    ).flat();
    const collectibles: CollectibleVM[] = [
      ...diamonds.map((d) => ({
        kind: "diamond" as const,
        id: d.assetId,
        tier: d.tier,
        serial: d.serial,
      })),
      ...nfts,
    ];
    return NextResponse.json({ collectibles, onchain: true });
  } catch (e) {
    console.error("[portfolio/collectibles] DAS failed:", e);
    // 502, like holdings' RPC_FAILED: an index outage is not "you own 0 NFTs".
    return NextResponse.json({ error: "DAS_FAILED", onchain: true }, { status: 502 });
  }
}
