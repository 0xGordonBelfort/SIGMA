import { NextResponse } from "next/server";
import { z } from "zod";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { fetchCoreAsset } from "@/lib/solana/nftCore";

/**
 * POST /api/collections/[id]/mints — an asset was minted into this collection
 * on Solana; record it and advance the counter.
 *
 * Before this route nothing ever wrote a Mint row or moved
 * Collection.minted (docs/nft-hybrid-create-audit-2026-11-09.md). The
 * creator signs `buildMintAssetTx` in the browser and posts the asset address
 * and signature here.
 *
 * ⚠️ RE-READ, NOT TRUSTED. The route fetches the asset from the chain and
 * records it only if it is an mpl-core asset whose update authority is THIS
 * collection's recorded address. The owner AND the item index come from the
 * asset — the index is parsed from its on-chain uri,
 * `/api/collections/<this id>/items/<n>/metadata.json`, which the mint baked
 * in — never from the body. The index must be below supply and unused (the
 * partial unique index in prisma/sql/2026-11-09-nft-royalty-bps.sql). Row
 * insert and counter increment are one transaction under the DB CHECK
 * (minted <= supply); a race past the pre-check comes back as SOLD_OUT, not
 * as a server fault, because the asset is already real on chain.
 *
 * Price-at-mint is 0: today only the creator mints (the collection's update
 * authority is the only key that can), and a self-mint pays nothing. A
 * buyer-paid path records what was actually paid when it exists.
 */
export const dynamic = "force-dynamic";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const BodySchema = z.object({
  mintAddress: z.string().regex(BASE58),
  txSig: z.string().regex(SIGNATURE),
  /** Advisory only — must agree with the index the asset's uri names. */
  itemIndex: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

/** Postgres CHECK violation (23514) through Prisma's unknown-request error. */
function isCheckViolation(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === "P2010" || /23514|_ck\b/.test(e?.message ?? "");
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const limit = rateLimit(`collections:mints:${user.id}`, { max: 120, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, onChain: true, chain: true, collectionMint: true, supply: true, minted: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== user.id) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) {
    return NextResponse.json({ error: "NOT_ON_CHAIN", message: "Confirm the collection on chain before recording mints." }, { status: 409 });
  }
  if (c.minted >= c.supply) {
    return NextResponse.json({ error: "SOLD_OUT", message: "Every item in this drop is minted." }, { status: 409 });
  }

  const url = process.env.SOLANA_RPC_URL?.trim();
  if (!url) {
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/mints] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const connection = new Connection(url, "confirmed");

  const tx = await connection.getTransaction(body.txSig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx) {
    return NextResponse.json({ error: "TX_NOT_FOUND", message: "That transaction is not confirmed yet. Try again in a moment." }, { status: 409 });
  }
  if (tx.meta?.err) return NextResponse.json({ error: "TX_FAILED" }, { status: 409 });
  const assetKey = new PublicKey(body.mintAddress);
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).staticAccountKeys;
  if (!keys.some((k) => k.equals(assetKey))) {
    return NextResponse.json({ error: "TX_MISMATCH", message: "That transaction does not touch the asset given." }, { status: 409 });
  }

  const asset = await fetchCoreAsset(connection, assetKey);
  // Old wording: "That address is not an mpl-core asset."
  if (!asset) return NextResponse.json({ error: "NOT_AN_ASSET", message: "That address isn't an NFT." }, { status: 409 });
  if (!asset.collection || asset.collection.toBase58() !== c.collectionMint) {
    return NextResponse.json({ error: "WRONG_COLLECTION", message: "That asset does not belong to this collection." }, { status: 409 });
  }

  // The item index, from the asset's own uri — bound to THIS collection id.
  let itemIndex: number;
  {
    let path = "";
    try {
      path = new URL(asset.uri).pathname;
    } catch {
      /* not a url */
    }
    const m = /^\/api\/collections\/([^/]+)\/items\/(\d{1,7})\/metadata\.json$/.exec(path);
    if (!m || m[1] !== id) {
      // Old wording: "That asset's metadata uri does not name an item of this collection."
      return NextResponse.json({ error: "URI_MISMATCH", message: "That NFT doesn't point to an item in this collection." }, { status: 409 });
    }
    itemIndex = Number(m[2]);
    if (itemIndex >= c.supply) {
      return NextResponse.json({ error: "INDEX_BEYOND_SUPPLY", message: `Item #${itemIndex} is beyond this drop's supply of ${c.supply}.` }, { status: 409 });
    }
    if (body.itemIndex != null && body.itemIndex !== itemIndex) {
      return NextResponse.json({ error: "INDEX_MISMATCH", message: `The asset names item #${itemIndex}, not #${body.itemIndex}.` }, { status: 409 });
    }
  }

  try {
    const mint = await prisma.$transaction(async (db) => {
      const row = await db.mint.create({
        data: {
          collectionId: c.id,
          chain: "SOLANA",
          mintAddress: body.mintAddress,
          itemIndex,
          ownerWallet: asset.owner.toBase58(),
          // A creator self-mint pays nothing; see the header.
          priceMicroUsdAtMint: 0n,
          status: "CONFIRMED",
          txHash: body.txSig,
        },
        select: { id: true },
      });
      const updated = await db.collection.update({
        where: { id: c.id },
        data: { minted: { increment: 1 } },
        select: { minted: true, supply: true },
      });
      return { id: row.id, minted: updated.minted, supply: updated.supply };
    });
    return NextResponse.json({ ok: true, mintId: mint.id, itemIndex, minted: mint.minted, supply: mint.supply, ownerWallet: asset.owner.toBase58() });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      return NextResponse.json(
        { error: "ALREADY_RECORDED", message: "That mint — or that item index — is already recorded for this collection." },
        { status: 409 }
      );
    }
    if (isCheckViolation(err)) {
      // Two mints raced past the pre-check; the row rolled back with the
      // increment. The asset is real on chain — the drop is simply full.
      return NextResponse.json({ error: "SOLD_OUT", message: "Every item in this drop is minted." }, { status: 409 });
    }
    console.error("[collections/mints] record failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "RECORD_FAILED" }, { status: 500 });
  }
}
