import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  quoteGasMicroUsd,
  foldGasIntoTotal,
  nativeToMicroUsd,
} from "@/lib/gas/usdQuote";
import type { MintChain } from "@/lib/mint/chains";

export const dynamic = "force-dynamic";

// POST /api/mint/quote — THE one USD number a mint surface renders.
//
// Returns price + gas as a single total. The components come back too, but
// they are for the ledger and for debugging: rendering them separately is the
// gas line item the product rule removes.
//
// FAILS CLOSED. If gas cannot be priced there is no total, and the caller
// disables its mint button. Returning the bare mint price instead would
// understate what the user is about to be charged — the same class of defect
// as showing a stale rate, and worse because it sits inside a figure they
// authorise.

const QuoteSchema = z.object({
  collectionId: z.string().min(1).max(64),
  quantity: z.number().int().min(1).max(50).default(1),
  /** EVM gas price in wei, as a decimal string. Supplied by the client when
   *  it has already read the chain; absent, an EVM quote fails NO_ESTIMATE
   *  rather than guessing a price. */
  gasPriceWei: z.string().regex(/^[0-9]+$/).max(30).optional(),
});

export async function POST(req: Request) {
  // Quoting is READ-ONLY and is what a browse surface calls before a user has
  // committed to anything, so it does not require auth — but it does touch an
  // oracle and an RPC, so it is bounded per source.
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`mint:quote:${ip}`, { max: 240, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let body: z.infer<typeof QuoteSchema>;
  try {
    body = QuoteSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const collection = await prisma.collection.findUnique({
    where: { id: body.collectionId },
    select: {
      id: true,
      chain: true,
      currency: true,
      mintPrice: true,
      mintPriceMicroUsd: true,
      supply: true,
      minted: true,
      status: true,
      deployStatus: true,
    },
  });
  if (!collection) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (!collection.chain) {
    // A DB-only collection has no chain leg, so there is no gas to fold and
    // nothing to sign. Answered explicitly rather than defaulting to a chain.
    return NextResponse.json(
      { error: "NO_CHAIN", message: "This collection has no chain deployment." },
      { status: 409 }
    );
  }
  if (collection.minted + body.quantity > collection.supply) {
    return NextResponse.json(
      { error: "EXCEEDS_SUPPLY", message: "Not enough left in this drop." },
      { status: 409 }
    );
  }

  const chain = collection.chain as MintChain;

  // ── The price, in micro-USD ──────────────────────────────────────────
  // Two paths, and the USD one wins where it exists.
  //
  //   mintPriceMicroUsd set  → authoritative, chain-agnostic, no conversion.
  //   null                   → LEGACY lamports, and only meaningful on Solana.
  //
  // An EVM collection on the legacy path is refused rather than guessed at:
  // its mintPrice would be lamports, which mean nothing on Ethereum or
  // Robinhood, and converting them as if they were SOL would produce a
  // confident, completely wrong dollar figure inside a total the user
  // authorises.
  let priceMicroUsd: bigint;
  if (collection.mintPriceMicroUsd != null) {
    priceMicroUsd = collection.mintPriceMicroUsd * BigInt(body.quantity);
  } else {
    if (collection.currency !== "SOL") {
      return NextResponse.json(
        {
          error: "NOT_USD_PRICED",
          message: "This drop is priced in diamonds and doesn't use this quote.",
        },
        { status: 409 }
      );
    }
    if (chain !== "SOLANA") {
      return NextResponse.json(
        {
          error: "PRICE_UNIT_MISMATCH",
          message:
            "This collection has no USD price and its legacy price is in lamports, which does not apply to its chain.",
        },
        { status: 409 }
      );
    }
    const priced = await nativeToMicroUsd(
      "SOLANA",
      collection.mintPrice * BigInt(body.quantity)
    );
    if (!priced.ok) {
      return NextResponse.json(
        {
          error: "QUOTE_UNAVAILABLE",
          reason: priced.reason,
          message: "Live pricing is unavailable — try again in a moment.",
        },
        { status: 503 }
      );
    }
    priceMicroUsd = priced.microUsd;
  }

  const gas = await quoteGasMicroUsd({
    chain,
    action: "mint",
    gasPriceWei: body.gasPriceWei ? BigInt(body.gasPriceWei) : undefined,
    // A first-time minter on Solana needs an ATA, and its rent is a native
    // cost like any other. Assumed present rather than probed: over-quoting
    // costs the user pennies, under-quoting costs the platform the rent.
    createsAta: chain === "SOLANA",
    signatures: 1,
  });

  if (!gas.ok) {
    return NextResponse.json(
      {
        error: "QUOTE_UNAVAILABLE",
        reason: gas.reason,
        message: "Live pricing is unavailable — try again in a moment.",
      },
      { status: 503 }
    );
  }

  // The mint price itself, converted at the same moment and through the same
  // oracle, so the two halves of the total can never be priced at two
  // different rates. NO buffer — a price is exact; only gas is estimated.
  const total = foldGasIntoTotal(priceMicroUsd, gas);
  if (!total.ok) {
    return NextResponse.json(
      { error: "QUOTE_UNAVAILABLE", reason: total.reason },
      { status: 503 }
    );
  }

  const viewer = await getCurrentUser();
  return NextResponse.json({
    ok: true,
    collectionId: collection.id,
    quantity: body.quantity,
    /** THE figure to render. Everything else here is internal. */
    totalMicroUsd: total.totalMicroUsd.toString(),
    /** Present for the ledger and for support, NOT for a second line on the
     *  card. A surface that renders these separately has reintroduced the fee
     *  line item this design removes. */
    internal: {
      priceMicroUsd: total.priceMicroUsd.toString(),
      gasMicroUsd: total.gasMicroUsd.toString(),
      gasNativeUnits: gas.nativeUnits.toString(),
      bufferBps: gas.bufferBps,
    },
    signedIn: !!viewer,
  });
}
