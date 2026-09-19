import { NextResponse } from "next/server";
import { z } from "zod";
import bs58 from "bs58";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminUser } from "@/lib/admin";
import { getConnection } from "@/lib/solanaConfig";
import { listMemoText } from "@/lib/auctions/listTx";
import { MEMO_PROGRAM_ID } from "@/lib/auctions/bidTx";

export const dynamic = "force-dynamic";

// POST /api/auctions/[id]/list — takes a DRAFT auction LIVE. NFT: the seller
// signed an on-chain listing attestation ("sigma-list:{id}:{userId}") which
// the server re-verifies (program, exact content, seller wallet, freshness);
// listTxSig is @unique so one signature lists at most one auction. LOOT_BOX:
// platform-published (founder/admin), no signature. Either way it flips
// DRAFT → LIVE and stamps endsAt from now. Idempotent: an already-LIVE
// auction short-circuits (retry-safe).

const ListSchema = z.object({ signature: z.string().min(32).max(120).optional() });

async function verifyListMemo(
  signature: string,
  expected: { auctionId: string; userId: string; wallets: string[] }
): Promise<{ ok: true } | { ok: false; error: string; message: string }> {
  let connection;
  try {
    connection = getConnection();
  } catch {
    return { ok: false, error: "RPC_UNAVAILABLE", message: "Could not reach the RPC." };
  }
  const tx = await connection.getParsedTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) return { ok: false, error: "TX_NOT_FOUND", message: "Listing transaction not found." };
  if (tx.meta?.err) return { ok: false, error: "TX_FAILED", message: "Listing transaction failed on-chain." };
  if (!tx.blockTime || Date.now() / 1000 - tx.blockTime > 10 * 60) {
    return { ok: false, error: "TX_STALE", message: "That listing signature is too old — sign a fresh one." };
  }
  const want = listMemoText(expected.auctionId, expected.userId);
  const memoOk = tx.transaction.message.instructions.some((ix) => {
    if ("parsed" in ix) return ix.program === "spl-memo" && String(ix.parsed) === want;
    if (ix.programId.equals(MEMO_PROGRAM_ID) && "data" in ix && typeof ix.data === "string") {
      try {
        return Buffer.from(bs58.decode(ix.data)).toString("utf8") === want;
      } catch {
        return false;
      }
    }
    return false;
  });
  if (!memoOk) return { ok: false, error: "WRONG_MEMO", message: "Signature doesn't attest this listing." };
  const signedBySeller = tx.transaction.message.accountKeys.some(
    (k) => k.signer && expected.wallets.includes(k.pubkey.toBase58())
  );
  if (!signedBySeller) return { ok: false, error: "WRONG_SIGNER", message: "The listing wasn't signed by your wallet." };
  return { ok: true };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  let body: z.infer<typeof ListSchema>;
  try {
    body = ListSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const [a, seller] = await Promise.all([
    prisma.auction.findUnique({
      where: { id },
      select: { sellerUserId: true, status: true, kind: true, durationSecs: true },
    }),
    prisma.user.findUnique({
      where: { id: user.id },
      select: { embeddedWalletAddress: true, walletAddress: true },
    }),
  ]);
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (a.sellerUserId !== user.id) return NextResponse.json({ error: "NOT_SELLER" }, { status: 403 });
  if (a.status === "LIVE") return NextResponse.json({ ok: true, alreadyLive: true });
  if (a.status !== "DRAFT") return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });

  // Loot boxes (platform-only) publish with no signature; NFTs need a
  // verified seller listing attestation.
  if (a.kind === "LOOT_BOX") {
    if (!isAdminUser(user as { isAdmin?: boolean; email?: string })) {
      return NextResponse.json({ error: "NOT_PLATFORM", message: "Loot boxes are platform-only." }, { status: 403 });
    }
  } else {
    if (!body.signature) {
      return NextResponse.json({ error: "SIGNATURE_REQUIRED", message: "NFT auctions must be wallet-signed to list." }, { status: 400 });
    }
    const wallets = [seller?.embeddedWalletAddress, seller?.walletAddress].filter((w): w is string => !!w);
    if (wallets.length === 0) return NextResponse.json({ error: "NO_WALLET", message: "Connect a wallet to list." }, { status: 400 });
    const verified = await verifyListMemo(body.signature, { auctionId: id, userId: user.id, wallets });
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error, message: verified.message }, { status: 400 });
    }
  }

  const endsAt = new Date(Date.now() + a.durationSecs * 1000);
  try {
    // Guarded flip — only from DRAFT, and only if the signature is unused.
    const flipped = await prisma.auction.updateMany({
      where: { id, status: "DRAFT", sellerUserId: user.id },
      data: { status: "LIVE", endsAt, listTxSig: body.signature ?? null },
    });
    if (flipped.count === 0) {
      // A concurrent /list already flipped it — idempotent success, not a 409.
      const cur = await prisma.auction.findUnique({ where: { id }, select: { status: true } });
      if (cur?.status === "LIVE") return NextResponse.json({ ok: true, alreadyLive: true });
      return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("Unique constraint")) {
      return NextResponse.json({ error: "SIGNATURE_REUSED", message: "That listing signature was already used." }, { status: 409 });
    }
    console.error("[auctions/list] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, status: "LIVE", endsAt: endsAt.toISOString() });
}
