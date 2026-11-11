import { NextResponse } from "next/server";
import { buildItemMetadata, itemMetadataCacheFor } from "@/lib/collections/itemMetadata";
import { adapterFor } from "@/lib/mint/adapter";

/**
 * GET /api/collections/[id]/token/[tokenId] — an EVM collection's tokenURI.
 *
 * SigmaBasicNFT.tokenURI(id) is `baseURI + id`, and the baseURI the server
 * writes into the constructor is `<origin>/api/collections/<id>/token/`
 * (src/lib/evm/nft/evmNftServer.ts baseUriFor) — so this path is the on-chain
 * metadata of every EVM piece, read by wallets and marketplaces.
 *
 * Token ids are 1-based (the contract's `++totalMinted`); generated items are
 * 0-based. So token N is item N-1, and the document is the SAME one the
 * Solana uri serves for that item (src/lib/collections/itemMetadata.ts).
 * Token 0 does not exist and answers 400. The one difference is the NAME:
 * an EVM piece is "<Collection> #<tokenId>", because the token id is the
 * number every wallet, explorer and the Mint button show for it.
 *
 * ⚠️ UNMINTED TOKENS ARE NOT REVEALED (audit F073). The next token id is
 * `totalMinted() + 1`, which a contract can read in the same transaction as
 * its mint — so traits served for an unminted token are a guaranteed rarity
 * snipe, not a race. The gate is in the shared builder. This route adds one
 * thing the Solana route does not need: when the database says a token is
 * unminted, it asks the CONTRACT how many exist, because on EVM a mint sent
 * straight to the contract (or several in one transaction) is never recorded
 * and would otherwise show the placeholder for good. That read can only
 * reveal a token the chain has already issued.
 */
export const dynamic = "force-dynamic";

// The contract's count, remembered per contract — for the POSITIVE answer
// only. This route is public and an unminted token id costs nothing to
// request, so without any memory every such request would be one RPC read.
//
// ⚠️ CHANGED DELIBERATELY 2026-11-15. This was a 15-second cache of whatever
// the last read returned, including a failed read (null). It never
// over-revealed, but it failed in exactly the window it exists for: someone
// asks for token N before it is minted (count N-1 cached), token N is minted
// seconds later, and the indexer reacting to the Transfer event is told N-1
// from the cache and stores the placeholder — which indexers keep until a
// manual refresh. So:
//   • a remembered count answers only when it already covers the requested
//     index (`index < count`). Counts only grow, so that answer cannot go
//     stale;
//   • otherwise the contract is asked again, at most once per
//     CHAIN_READ_MIN_GAP_MS per contract, with concurrent requests sharing
//     the one read in flight;
//   • a failed read is never remembered and never starts the gap — the next
//     request simply reads again.
const CHAIN_READ_MIN_GAP_MS = 1_500;
type ChainCount = { count: number | null; readAt: number; inflight: Promise<number | null> | null };
const chainCounts = new Map<string, ChainCount>();

async function chainMintedCount(
  c: { chain: string | null; contractAddress: string | null },
  index: number
): Promise<number | null> {
  if ((c.chain !== "ROBINHOOD" && c.chain !== "ETHEREUM") || !c.contractAddress) return null;
  const chain = c.chain;
  const contract = c.contractAddress;
  const key = `${chain}:${contract.toLowerCase()}`;
  let entry = chainCounts.get(key);
  if (!entry) {
    if (chainCounts.size > 2_000) chainCounts.clear();
    entry = { count: null, readAt: 0, inflight: null };
    chainCounts.set(key, entry);
  }
  const e = entry;
  // The positive answer: the chain already issued this index.
  if (e.count !== null && index < e.count) return e.count;
  if (e.inflight) return e.inflight;
  // Read moments ago and the index was not covered: the answer is still "not
  // yet" for this short gap (the document is no-store, so the next fetch
  // asks again).
  if (e.count !== null && Date.now() - e.readAt < CHAIN_READ_MIN_GAP_MS) return e.count;
  e.inflight = (async () => {
    try {
      // Null = the read failed, which reveals nothing (never "zero minted").
      const count = await adapterFor(chain).getMintedCount(contract).catch(() => null);
      if (count === null || !Number.isInteger(count) || count < 0) return null;
      // Only upward: a lagging node must not take back a count already seen.
      if (e.count === null || count > e.count) e.count = count;
      e.readAt = Date.now();
      return e.count;
    } finally {
      e.inflight = null;
    }
  })();
  return e.inflight;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; tokenId: string }> }) {
  const { id, tokenId } = await params;
  if (!/^\d{1,9}$/.test(tokenId) || Number(tokenId) < 1) {
    return NextResponse.json({ error: "BAD_TOKEN_ID" }, { status: 400 });
  }
  // Token N is item N-1; its NAME carries the token id, as wallets show it.
  const r = await buildItemMetadata(id, Number(tokenId) - 1, { chainMintedCount, displayNumber: Number(tokenId) });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.body, { headers: itemMetadataCacheFor(r) });
}
