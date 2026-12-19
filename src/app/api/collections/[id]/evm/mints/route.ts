import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  checkDeployedCollection,
  evmNftPublicClient,
  expectedEvmTreasury,
  readEvmMintsFromTx,
  userEvmAddresses,
} from "@/lib/evm/nft/evmNftServer";

/**
 * POST /api/collections/[id]/evm/mints { txHash } — a buyer's EVM mint
 * landed; read it from the chain and catalog it.
 *
 * Any signed-in user (buyers and the creator alike). The record is built from
 * the chain only: readEvmMintsFromTx decodes the Minted(to, tokenId,
 * pricePaid) events THIS collection's contract emitted in that transaction
 * (src/lib/evm/nft/evmNftVerify.ts). Every recipient must be one of the
 * caller's own linked EVM wallets — a mint cannot be recorded on someone
 * else's behalf.
 *
 * ⚠️ ONE MINT PER TRANSACTION. Mint.txHash is UNIQUE ("one transaction mints
 * one catalog row"), so a mint(quantity > 1) transaction cannot be recorded
 * row-per-token without a schema change. The app only ever sends mint(1)
 * (useEvmNftCollection.ts); a multi-token transaction is refused here as
 * MULTI_MINT_UNRECORDABLE rather than half-recorded. The tokens are still the
 * buyer's on chain, and Collection.minted is raised to totalMinted() BEFORE
 * that refusal is returned (2026-11-15: it used to return first, leaving the
 * counter — and with it the reveal of those tokens — behind until someone
 * else minted through the app).
 *
 * ⚠️ Collection.minted ONLY EVER GOES UP (2026-11-15). totalMinted() is read
 * outside the database transaction, so two recordings racing each other could
 * commit the higher count and then the lower one; the counter under-reported
 * and the reveal gate hid the newest minted piece. raiseMinted() writes the
 * chain's figure only where it is greater than the stored one.
 *
 * Mint rows honour the table's CHECKs (prisma/sql/2026-08-30-multichain-mint.sql):
 * an EVM row carries tokenId and no mintAddress; priceMicroUsdAtMint >= 0.
 * itemIndex = tokenId - 1 (token ids are 1-based, generated items 0-based),
 * unique per collection. Idempotent on txHash — including when two posts of
 * the same transaction race: the loser's unique violation is answered with
 * the same 200 alreadyRecorded shape, not a 409 the client would treat as a
 * permanent failure of a mint that was in fact recorded.
 *
 * ⚠️ THE ADDRESS IS RE-PROVEN ON THIS NETWORK FIRST (review 2026-11-11).
 * Rows carry no network and beta/preview/production share one DB, so a row
 * confirmed on a testnet-pointed deployment names an address that on mainnet
 * may hold any code (same EOA, same nonce). Before a single event is trusted,
 * checkDeployedCollection proves the code at the address on THIS server's
 * network is SigmaBasicNFT's runtime and that its immutables are this row's
 * (Sigma's treasury here, the recorded creator, royalty, supply) — a
 * look-alike's Minted events are never catalogued.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) });

type MintedWriter = Pick<typeof prisma, "collection">;

/** Raise Collection.minted to the contract's count — never lower it — capped
 *  at supply (the table's CHECK), and mark the drop sold out when the chain
 *  says it is. Returns the stored figures after the write. */
async function raiseMinted(db: MintedWriter, id: string, totalMinted: number, supply: number) {
  const target = Math.min(totalMinted, supply);
  await db.collection.updateMany({ where: { id, minted: { lt: target } }, data: { minted: target } });
  if (totalMinted >= supply) {
    await db.collection.updateMany({ where: { id, status: { not: "SOLD_OUT" } }, data: { status: "SOLD_OUT" } });
  }
  return db.collection.findUnique({ where: { id }, select: { minted: true, supply: true } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const txHash = body.txHash.toLowerCase() as `0x${string}`;

  const c = await prisma.collection.findUnique({
    where: { id },
    select: {
      id: true,
      chain: true,
      contractAddress: true,
      deployStatus: true,
      supply: true,
      mintPriceMicroUsd: true,
      royaltyBps: true,
      mintAuthority: true,
    },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if ((c.chain !== "ROBINHOOD" && c.chain !== "ETHEREUM") || c.deployStatus !== "DEPLOYED" || !c.contractAddress) {
    return NextResponse.json({ error: "NOT_ON_CHAIN", message: "This collection is not deployed on an EVM chain." }, { status: 409 });
  }

  // Idempotent: the same transaction on the same collection answers 200.
  const prior = await prisma.mint.findUnique({
    where: { txHash },
    select: { id: true, collectionId: true, tokenId: true, itemIndex: true },
  });
  if (prior) {
    if (prior.collectionId !== c.id) {
      return NextResponse.json({ error: "TX_TAKEN", message: "That transaction is recorded on another collection." }, { status: 409 });
    }
    const cur = await prisma.collection.findUnique({ where: { id: c.id }, select: { minted: true, supply: true } });
    return NextResponse.json({ ok: true, alreadyRecorded: true, tokenId: prior.tokenId, itemIndex: prior.itemIndex, minted: cur?.minted ?? 0, supply: cur?.supply ?? c.supply });
  }

  const limit = await rateLimit(`collections:evm-mints:${user.id}`, { max: 60, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const client = evmNftPublicClient(c.chain);
  const contract = c.contractAddress as `0x${string}`;
  const treasury = expectedEvmTreasury();
  // Code-only before: the client printed "TREASURY_NOT_CONFIGURED" as the error.
  if (!treasury) {
    console.warn("[collections/evm/mints] NEXT_PUBLIC_PLATFORM_TREASURY_EVM is not set.");
    return NextResponse.json(
      { error: "TREASURY_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." },
      { status: 503 }
    );
  }
  const read = await readEvmMintsFromTx(client, txHash, contract);
  if (!read.ok) {
    if (read.detail) console.error(`[collections/evm/mints] ${read.code}:`, read.detail);
    // The mismatch detail is logged; the buyer gets fixed viewer copy.
    console.warn(`[collections/evm/mints] ${read.code}:`, read.reasons.join(" "));
    const status = read.code === "READ_FAILED" ? 502 : 409;
    return NextResponse.json(
      {
        error: read.code,
        message:
          read.code === "READ_FAILED"
            ? "Reading this chain isn't available right now — try again shortly."
            : "That transaction couldn't be matched to a mint of this collection, so it wasn't recorded.",
      },
      { status }
    );
  }
  // Read AFTER the receipt, so totalMinted below includes this mint.
  const live = await checkDeployedCollection(client, contract, {
    treasury,
    creator: c.mintAuthority,
    royaltyBps: c.royaltyBps,
    maxSupply: BigInt(c.supply),
  });
  if (!live.ok) {
    if (live.detail) console.error(`[collections/evm/mints] ${live.code}:`, live.detail);
    console.warn(`[collections/evm/mints] ${live.code}:`, live.reasons.join(" "));
    return NextResponse.json(
      live.code === "READ_FAILED"
        ? { error: "READ_FAILED", message: "Reading this chain isn't available right now — try again shortly." }
        : {
            error: "NOT_SIGMA_COLLECTION",
            message: "This contract doesn't match the collection Sigma has on file, so the mint wasn't recorded.",
          },
      { status: live.code === "READ_FAILED" ? 502 : 409 }
    );
  }
  // The contract's count, read by checkDeployedCollection after the receipt.
  let totalMinted: number | null = Number(live.onChain.totalMinted);
  if (!Number.isFinite(totalMinted)) totalMinted = null;

  if (read.mints.length !== 1) {
    // Nothing is catalogued, but the tokens exist: bring the counter up to
    // the chain first so they are counted and their metadata is revealed.
    if (totalMinted !== null) {
      await raiseMinted(prisma, c.id, totalMinted, c.supply).catch((e) =>
        console.error("[collections/evm/mints] counter update failed:", e instanceof Error ? e.message : e)
      );
    }
    return NextResponse.json(
      {
        error: "MULTI_MINT_UNRECORDABLE",
        message: `That transaction minted ${read.mints.length} tokens; the catalog records one mint per transaction. The tokens are yours on chain.`,
      },
      { status: 409 }
    );
  }
  const m = read.mints[0];
  const mine = await userEvmAddresses(user.id);
  if (!mine.has(m.to.toLowerCase())) {
    return NextResponse.json({ error: "NOT_YOUR_MINT", message: "That mint went to a wallet that is not yours." }, { status: 403 });
  }
  if (m.tokenId < 1n || m.tokenId > BigInt(c.supply)) {
    return NextResponse.json(
      { error: "TOKEN_BEYOND_SUPPLY", message: "That token is outside this collection's supply, so it wasn't recorded." },
      { status: 409 }
    );
  }

  try {
    const rec = await prisma.$transaction(async (db) => {
      const row = await db.mint.create({
        data: {
          collectionId: c.id,
          chain: c.chain as "ROBINHOOD" | "ETHEREUM",
          tokenId: m.tokenId.toString(),
          mintAddress: null,
          itemIndex: Number(m.tokenId) - 1,
          // Checksummed, as the chain spells it. (The Wallet table stores EVM
          // lowercase; a raw catalog address is not a Wallet row.)
          ownerWallet: m.to,
          priceMicroUsdAtMint: c.mintPriceMicroUsd ?? 0n,
          status: "CONFIRMED",
          txHash,
        },
        select: { id: true },
      });
      // The CONTRACT's count, not an increment: a mint recorded late, or one
      // that was never posted, still lands in the figure — and only upward
      // (raiseMinted). Falls back to +1 when the read failed.
      const updated =
        totalMinted !== null
          ? await raiseMinted(db, c.id, totalMinted, c.supply)
          : await db.collection.update({ where: { id: c.id }, data: { minted: { increment: 1 } }, select: { minted: true, supply: true } });
      return { id: row.id, minted: updated?.minted ?? 0, supply: updated?.supply ?? c.supply };
    });
    return NextResponse.json({
      ok: true,
      mintId: rec.id,
      tokenId: m.tokenId.toString(),
      itemIndex: Number(m.tokenId) - 1,
      ownerWallet: m.to,
      pricePaidWei: m.pricePaid.toString(),
      minted: rec.minted,
      supply: rec.supply,
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      // A unique violation is one of two things. The SAME transaction posted
      // twice at once (a retry racing the first post, two tabs): the other
      // request recorded it, so this one answers what the idempotent branch
      // above would have. Or the token is already catalogued under a
      // DIFFERENT transaction, which stays a refusal.
      const twin = await prisma.mint
        .findUnique({ where: { txHash }, select: { collectionId: true, tokenId: true, itemIndex: true } })
        .catch(() => null);
      if (twin && twin.collectionId === c.id) {
        const cur = await prisma.collection.findUnique({ where: { id: c.id }, select: { minted: true, supply: true } }).catch(() => null);
        return NextResponse.json({
          ok: true,
          alreadyRecorded: true,
          tokenId: twin.tokenId,
          itemIndex: twin.itemIndex,
          minted: cur?.minted ?? 0,
          supply: cur?.supply ?? c.supply,
        });
      }
      return NextResponse.json({ error: "ALREADY_RECORDED", message: "That token is already recorded." }, { status: 409 });
    }
    console.error("[collections/evm/mints] write failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "RECORD_FAILED", message: "Your mint landed but couldn't be saved just now — press the button again to record it." },
      { status: 500 }
    );
  }
}
