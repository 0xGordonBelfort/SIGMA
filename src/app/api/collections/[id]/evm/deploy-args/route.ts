import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { logReadinessRefusal } from "@/lib/mint/adapter";
import {
  buildEvmDeployOffer,
  evmNftReady,
  resolveEvmCreator,
} from "@/lib/evm/nft/evmNftServer";

/**
 * POST /api/collections/[id]/evm/deploy-args — the deploy offer, again.
 *
 * POST /api/collections returns the constructor arguments with the row. If
 * the creator's deploy did not happen then (wallet closed, page reloaded, the
 * oracle dropped), the collection page's "Deploy on <chain>" retry asks here
 * for a FRESH offer: the same server-computed arguments, the price
 * re-converted at the live ETH/USD rate. Owner-only; refused once deployed.
 *
 * Nothing is written. /evm/confirm is the only route that records a deploy,
 * and it re-reads every argument from the chain.
 *
 * Every refusal carries a viewer `message` beside its code (the client shows
 * the message and branches on the code — founder 2026-11-12), and a
 * readiness refusal names what is actually missing in the server log, the
 * same as POST /api/collections does.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ creatorAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional() }).default({});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED", message: "Sign in to continue." }, { status: 401 });
  }
  const { id } = await params;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json().catch(() => ({})));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY", message: "That request couldn't be read — reload the page and try again." }, { status: 400 });
  }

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
    },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND", message: "This collection couldn't be found." }, { status: 404 });
  if (c.createdById !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN", message: "Only the creator can deploy this collection." }, { status: 403 });
  }
  if (c.chain !== "ROBINHOOD" && c.chain !== "ETHEREUM") {
    return NextResponse.json({ error: "WRONG_CHAIN", message: "This collection is not an EVM collection." }, { status: 409 });
  }
  if (c.deployStatus === "DEPLOYED" || c.contractAddress) {
    return NextResponse.json(
      { error: "ALREADY_DEPLOYED", message: "This collection is already deployed — reload the page to see it.", contractAddress: c.contractAddress },
      { status: 409 }
    );
  }
  const ready = evmNftReady(c.chain);
  if (!ready.ready) {
    // `ready.reason` is viewer copy; which variable is missing goes to the
    // server log only. Without this line a creator pressing Deploy on a
    // misconfigured deployment left nothing in the log to say why.
    logReadinessRefusal("collections/evm/deploy-args", c.chain, ready);
    return NextResponse.json({ error: "CHAIN_NOT_READY", message: ready.reason }, { status: 409 });
  }

  const limit = await rateLimit(`collections:evm-offer:${user.id}`, { max: 30, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const creator = await resolveEvmCreator(user.id, body.creatorAddress ?? null);
  if (!creator) {
    return NextResponse.json(
      { error: "EVM_WALLET_REQUIRED", message: "None of your linked Sigma embedded EVM wallets matches." },
      { status: 409 }
    );
  }
  try {
    const offer = await buildEvmDeployOffer(c, c.chain, creator);
    return NextResponse.json({ ok: true, collectionId: c.id, onchain: { enabled: true, ...offer } });
  } catch (e) {
    // Logged, not returned: the oracle error text can carry an operator URL.
    console.error("[collections/evm/deploy-args] offer failed:", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { error: "PRICE_UNAVAILABLE", message: "The ETH price feed isn't answering, so the mint price can't be set. Try again in a minute." },
      { status: 503 }
    );
  }
}
