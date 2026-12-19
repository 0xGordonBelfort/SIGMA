import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  baseUriFor,
  EVM_PRICE_TOLERANCE_BPS,
  evmNftCanonicalOrigin,
  evmNftPublicClient,
  evmOfferFreshAt,
  expectedEvmTreasury,
  priceWeiFromMicroUsd,
  userEvmAddresses,
  verifyEvmCollectionDeploy,
  verifyEvmOffer,
  weiAtRate,
  weiWithinTolerance,
} from "@/lib/evm/nft/evmNftServer";

/**
 * POST /api/collections/[id]/evm/confirm { txHash } — the creator's EVM
 * deploy landed; verify it on chain and record it.
 *
 * ⚠️ THE CLIENT'S CLAIM IS NOT THE RECORD. Every field below is RE-READ from
 * the chain the row names (the registry's active network for that chain) by
 * verifyEvmCollectionDeploy (src/lib/evm/nft/evmNftVerify.ts):
 *   - the receipt succeeded and created a contract, `to` was null, and the
 *     input starts with THIS repo's SigmaBasicNFT creation bytecode;
 *   - creator() == the sender == one of the signed-in user's Privy EMBEDDED
 *     EVM wallets (the Wallet table, never the body);
 *   - treasury() == Sigma's EVM treasury as the SERVER knows it;
 *   - royaltyBps() == the row's, totalRoyaltyBps() == 100 + it,
 *     PLATFORM_MINT_FEE_BPS() == 100;
 *   - maxSupply() == the row's supply; maxPerWallet() == 0 (the form has no cap);
 *   - name()/symbol() == the row's; baseURI() is EXACTLY the string the
 *     server writes — the configured public origin + this row's token path
 *     (2026-11-15: this was an any-host pattern, so a deploy carrying the
 *     creator's own request origin — a preview host, localhost — was
 *     recorded as DEPLOYED with a metadata root nothing would ever serve);
 *   - mintPriceWei() is within EVM_PRICE_TOLERANCE_BPS (3%) of the row's USD
 *     price converted at the live ETH/USD rate.
 *
 * ⚠️ THE PRICE: THE SIGNED OFFER FIRST, THE LIVE TOLERANCE SECOND. The
 * Collection table has no column for a wei price (mintPrice is
 * lamports/diamonds by `currency`, and overloading it with wei would mislabel
 * every legacy reader). So the offer the server built carries an HMAC'd
 * record of its own wei (`offerToken`, evmNftServer.ts signEvmOffer), and a
 * deploy whose mintPriceWei() equals that EXACT wei, for this row, chain and
 * creator, is accepted however late this confirm arrives — ETH moving after
 * the offer cannot orphan a contract the server's own arguments produced
 * (review 2026-11-11) — PROVIDED the contract was deployed within
 * EVM_OFFER_MAX_AGE_MS of the offer (2026-11-15: read from the creating
 * block's timestamp, so an old low-ETH offer deployed later is not recorded
 * at its stale price). Without a valid, fresh token (older client, no signing
 * key, an aged offer, an unreadable block) the deployed price must sit within
 * 3% of the live quote; a client that edited the price before signing
 * is refused either way. docs/evm-nft-mint-2026-11-10.md proposes the
 * additive column that would make the token unnecessary.
 *
 * Refuses a contract another row already holds. Idempotent: a repeat confirm
 * of the same deploy on the same row answers 200 alreadyRecorded.
 */
export const dynamic = "force-dynamic";

const Body = z.object({
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  /** The offer's HMAC'd record (see above). Optional: absent = tolerance. */
  offerToken: z.string().max(2048).optional(),
});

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
      name: true,
      symbol: true,
      supply: true,
      royaltyBps: true,
      mintPriceMicroUsd: true,
      chain: true,
      createdById: true,
      deployStatus: true,
      contractAddress: true,
      deployTx: true,
    },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== user.id) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (c.chain !== "ROBINHOOD" && c.chain !== "ETHEREUM") {
    return NextResponse.json({ error: "WRONG_CHAIN", message: "This collection is not an EVM collection." }, { status: 409 });
  }
  // Idempotent on the same deploy.
  if (c.deployStatus === "DEPLOYED" && c.contractAddress) {
    if (c.deployTx === txHash) {
      return NextResponse.json({ ok: true, alreadyRecorded: true, contractAddress: c.contractAddress, deployTx: c.deployTx });
    }
    return NextResponse.json(
      { error: "ALREADY_DEPLOYED", message: "This collection is already recorded on chain at another address.", contractAddress: c.contractAddress },
      { status: 409 }
    );
  }

  const limit = await rateLimit(`collections:evm-confirm:${user.id}`, { max: 30, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const treasury = expectedEvmTreasury();
  // Code-only before: the client printed "TREASURY_NOT_CONFIGURED" as the error.
  if (!treasury) {
    console.warn("[collections/evm/confirm] NEXT_PUBLIC_PLATFORM_TREASURY_EVM is not set.");
    return NextResponse.json(
      { error: "TREASURY_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." },
      { status: 503 }
    );
  }
  // The one origin a collection's metadata root may carry. Never the request's.
  const origin = evmNftCanonicalOrigin();
  if (!origin) {
    console.warn(
      "[collections/evm/confirm] NEXT_PUBLIC_APP_URL is not a usable public https origin, so no deploy's metadata root can be matched."
    );
    return NextResponse.json(
      { error: "ORIGIN_NOT_CONFIGURED", message: "Recording a deploy isn't available right now — try again shortly." },
      { status: 503 }
    );
  }
  const mine = await userEvmAddresses(user.id, { embeddedOnly: true });
  if (mine.size === 0) {
    return NextResponse.json({ error: "EVM_WALLET_REQUIRED", message: "You have no linked Sigma embedded EVM wallet." }, { status: 409 });
  }

  const client = evmNftPublicClient(c.chain);
  const v = await verifyEvmCollectionDeploy(client, txHash, {
    creator: [...mine],
    treasury,
    royaltyBps: c.royaltyBps,
    maxSupply: BigInt(c.supply),
    baseURI: baseUriFor(origin, c.id),
    name: c.name,
    symbol: c.symbol,
    maxPerWallet: 0n,
    mintPriceWei: null,
  });
  if (!v.ok) {
    // `detail` can carry the RPC URL (and its API key): log it, never return it.
    if (v.detail) console.error(`[collections/evm/confirm] ${v.code}:`, v.detail);
    // What did not match is operator detail (addresses, bytecode, argument
    // names): logged here, and the creator gets fixed viewer copy with the
    // code the client branches on (founder 2026-11-12).
    console.warn(`[collections/evm/confirm] ${v.code}:`, v.reasons.join(" "));
    const status = v.code === "READ_FAILED" ? 502 : 409;
    return NextResponse.json(
      {
        error: v.code,
        message:
          v.code === "READ_FAILED"
            ? "Reading this chain isn't available right now — try again shortly."
            : "That deploy couldn't be matched to this collection, so it wasn't recorded. Deploy again from the collection page.",
      },
      { status }
    );
  }

  // The signed offer: the exact wei the server put in this row's constructor.
  const offer = verifyEvmOffer(body.offerToken);
  // The offer's age is judged at the DEPLOY, not now: when was the contract
  // created? An unreadable block is "not fresh" — the tolerance decides.
  let deployedAtMs: number | null = null;
  if (offer !== null) {
    try {
      const block = await client.getBlock({ blockNumber: v.blockNumber });
      deployedAtMs = Number(block.timestamp) * 1000;
    } catch (e) {
      console.warn("[collections/evm/confirm] could not read the deploy's block time:", e instanceof Error ? e.name : e);
    }
  }
  const offerMatches =
    offer !== null &&
    evmOfferFreshAt(offer, deployedAtMs) &&
    offer.c === c.id &&
    offer.ch === client.chain?.id &&
    offer.cr === v.onChain.creator.toLowerCase() &&
    offer.p === (c.mintPriceMicroUsd ?? 0n).toString() &&
    /^\d+$/.test(offer.m) &&
    /^\d+$/.test(offer.w) &&
    BigInt(offer.m) > 0n &&
    weiAtRate(c.mintPriceMicroUsd ?? 0n, BigInt(offer.m)).toString() === offer.w &&
    v.onChain.mintPriceWei === BigInt(offer.w);

  let quoteWei: bigint = 0n;
  if (!offerMatches) {
    try {
      quoteWei = (await priceWeiFromMicroUsd(c.mintPriceMicroUsd ?? 0n)).wei;
    } catch {
      return NextResponse.json(
        { error: "PRICE_UNAVAILABLE", message: "The ETH price feed isn't answering, so the deployed price can't be checked. Try again in a minute." },
        { status: 503 }
      );
    }
  }
  if (!offerMatches && !weiWithinTolerance(v.onChain.mintPriceWei, quoteWei)) {
    return NextResponse.json(
      {
        error: "PRICE_MISMATCH",
        message: `The deployed mint price (${v.onChain.mintPriceWei} wei) is more than ${EVM_PRICE_TOLERANCE_BPS / 100}% from this collection's USD price at the live rate (${quoteWei} wei).`,
      },
      { status: 409 }
    );
  }

  const contractAddress = v.contractAddress;
  const holder = await prisma.collection.findFirst({
    where: { contractAddress: { equals: contractAddress, mode: "insensitive" }, NOT: { id: c.id } },
    select: { id: true },
  });
  if (holder) return NextResponse.json({ error: "CONTRACT_TAKEN", message: "Another collection already records that contract." }, { status: 409 });

  try {
    await prisma.collection.update({
      where: { id: c.id },
      data: {
        contractAddress,
        deployTx: txHash,
        deployStatus: "DEPLOYED",
        onChain: true,
        // The creator's wallet, as the contract recorded it — the same field
        // the Solana leg fills with its update authority.
        mintAuthority: v.onChain.creator,
      },
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      return NextResponse.json({ error: "DEPLOY_TX_TAKEN", message: "That deploy transaction is already recorded on another collection." }, { status: 409 });
    }
    console.error("[collections/evm/confirm] write failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "RECORD_FAILED", message: "The deploy landed but couldn't be saved just now — press the button again to record it." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    contractAddress,
    deployTx: txHash,
    creator: v.onChain.creator,
    treasury: v.onChain.treasury,
    mintPriceWei: v.onChain.mintPriceWei.toString(),
    totalRoyaltyBps: v.onChain.totalRoyaltyBps,
    priceAcceptedBy: offerMatches ? "signed-offer" : "live-tolerance",
  });
}
