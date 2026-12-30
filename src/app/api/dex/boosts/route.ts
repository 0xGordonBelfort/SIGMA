// DEX Boosts — the paid ranking feature, with the payment actually taken.
//
// WHAT THIS REPLACES. `PurchaseDexBoostsModal.purchase()` used to be:
//
//     boosts.addBoosts(ticker, safeQty);   // a localStorage counter
//     setDone({ ticker, qty: safeQty });   // a success screen
//
// It printed a SOL price, charged nothing, granted the product, and said it
// worked. Boosts were free, the Top-10 board meant nothing, and a refresh in
// a different browser wiped the "purchase".
//
// THE RULE THIS ROUTE IS BUILT AROUND: the client may say WHAT it wants to
// buy; it never says what that costs or whether it paid. The price is
// computed here from a server-side constant, and the payment is read off the
// chain. A request is a claim, not evidence.
//
// IT IS ASKED TWICE. Without a signature it says what the purchase costs and
// where it is paid, once it has made every check that would otherwise turn the
// payment down after it was made, and buys nothing. With one, it puts the
// payment on the board, at the price it gave (payments/claims.ts).
import { NextResponse } from "next/server";
import { z } from "zod";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { verifySolTransfer } from "@/lib/solana";
import { signTerms, termsField, termsPaid, walletsOnFile } from "@/lib/payments/claims";
import { MAX_BOOSTS_PER_PURCHASE, SOL_PER_BOOST, normalizeBoostTicker } from "@/lib/launchpad/boostPricing";

/** A single purchase's bounds. The upper bound is not a business rule so much
 *  as a blast radius: it caps what one signature can ever be redeemed for. */
const Schema = z.object({
  ticker: z.string().min(1).max(32),
  quantity: z.number().int().positive().max(MAX_BOOSTS_PER_PURCHASE),
  txSignature: z.string().min(32).max(128).optional(),
  quote: termsField,
});

const SOLD = "sigma:dex-boosts:v1";
interface Terms {
  ticker: string;
  quantity: number;
  lamports: number;
  treasury: string;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const treasury = process.env.SOLANA_TREASURY_ADDRESS;
  if (!treasury) {
    // Fail CLOSED. Without a destination there is nothing to verify against,
    // and granting boosts here would be the free-boosts bug again with extra
    // steps.
    console.error(
      "[dex/boosts] SOLANA_TREASURY_ADDRESS not configured — refusing to credit boosts"
    );
    return NextResponse.json(
      { error: "TREASURY_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  const ticker = normalizeBoostTicker(body.ticker);
  if (!ticker) {
    return NextResponse.json({ error: "INVALID_TICKER" }, { status: 400 });
  }

  /* ── PRICE IT HERE ────────────────────────────────────────────────────────
     Never from the request. The modal shows `qty * SOL_PER_BOOST` for the
     user's benefit; this is the number that actually has to appear on-chain.
     The client is given it in whole lamports, so the two cannot disagree by a
     rounding step. */
  const today: Terms = {
    ticker,
    quantity: body.quantity,
    lamports: Math.round(body.quantity * SOL_PER_BOOST * LAMPORTS_PER_SOL),
    treasury,
  };

  /* ── WHICH WALLET MUST HAVE SIGNED ───────────────────────────────────────
     Both of the user's wallets are acceptable payers — the embedded Sigma
     wallet is what most people will pay from, but a user who connected an
     external wallet may pay from that. Anything else is somebody else's
     payment. */
  const wallets = walletsOnFile(user);
  if (wallets.length === 0) {
    return NextResponse.json({ error: "NO_WALLET" }, { status: 400 });
  }

  const { txSignature } = body;
  if (!txSignature) {
    return NextResponse.json({
      ok: true,
      treasury,
      lamports: today.lamports,
      payFrom: wallets,
      quote: signTerms(SOLD, user.id, today),
    });
  }

  /* ── REPLAY GUARD, PART 1: the cheap read ────────────────────────────────
     Answers fast and with a useful error for the ordinary double-submit. It
     is NOT the guarantee — two simultaneous requests can both pass this. The
     unique index below is the guarantee. */
  const already = await prisma.dexBoostPurchase.findUnique({
    where: { txSignature },
    select: { id: true },
  });
  if (already) {
    return NextResponse.json({ error: "TX_ALREADY_USED" }, { status: 409 });
  }

  const bought = (await termsPaid<Terms>(SOLD, body.quote, user.id, txSignature)) ?? today;

  /* ── READ THE PAYMENT OFF THE CHAIN ──────────────────────────────────────
     Throws are NOT swallowed into a false: an RPC outage must never be
     indistinguishable from "they didn't pay", because one of those answers
     is safe to retry and the other is a refusal. 502 tells the client to try
     again with the SAME signature — which the replay guard makes safe. */
  /* ⚠️ KEEP THE WALLET THAT VERIFIED — IT *IS* THE PAYER.
     verifySolTransfer requires `fromWallet` to be a SIGNER on the transaction
     (src/lib/solana.ts, `signedByPayer` — it returns false when the wallet is
     merely mentioned), so the wallet this loop breaks on is provably the one
     that paid. This used to collapse to a boolean and then record wallets[0],
     which attributed every purchase paid from the EXTERNAL wallet to the
     embedded one whenever both were registered.
     `payer === null` is exactly the old `paid === false`, so the 402 below and
     the 502 above are unchanged: an unverifiable payment still credits nothing. */
  let payer: string | null = null;
  try {
    for (const w of wallets) {
      if (
        await verifySolTransfer({
          signature: txSignature,
          toAddress: bought.treasury,
          minLamports: BigInt(bought.lamports),
          fromWallet: w,
        })
      ) {
        payer = w;
        break;
      }
    }
  } catch (e) {
    console.warn("[dex/boosts] verification unavailable", e);
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }

  if (!payer) {
    return NextResponse.json({ error: "PAYMENT_NOT_VERIFIED" }, { status: 402 });
  }

  /* ── REPLAY GUARD, PART 2: the one that actually holds ───────────────────
     P2002 on txSignature means another request banked this same payment
     first. That is a 409, not a 500: the caller's payment is fine, it has
     simply already been redeemed. */
  try {
    await prisma.dexBoostPurchase.create({
      data: {
        ticker: bought.ticker,
        userId: user.id,
        quantity: bought.quantity,
        lamports: BigInt(bought.lamports),
        payerWallet: payer,
        txSignature,
      },
    });
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2002") {
      return NextResponse.json({ error: "TX_ALREADY_USED" }, { status: 409 });
    }
    throw e;
  }

  const score = await scoreFor(bought.ticker);
  return NextResponse.json({ ok: true, ticker: bought.ticker, score });
}

/**
 * GET — every ticker's Boost Score. Public: these scores ARE the leaderboard,
 * rendered on the DEX rail to signed-out visitors, and they contain no
 * personal data (no buyer, no wallet, no amount — just ticker → count).
 */
export async function GET() {
  /* ⚠️ `treasury` AND `solPerBoost` ARE PUBLISHED HERE ON PURPOSE, and it is
     not a convenience — it removes a whole class of silent failure.

     The client builds the transfer; this route verifies it. If the client
     paid an address derived from NEXT_PUBLIC_PLATFORM_TREASURY while this
     route checked SOLANA_TREASURY_ADDRESS, and those two ever disagreed —
     different env, a rotation applied to one and not the other, a typo —
     then EVERY purchase would send real SOL and then fail verification with
     402. The user's money would be gone and they would get nothing, and
     nothing in the code would look wrong.

     So the payer is told, by the verifier, exactly where to pay and exactly
     what it costs. Both are public facts (a chain address and a price already
     printed in the UI), so publishing them discloses nothing. The purchase
     window asks POST for them, which also knows who is paying; they stay here
     for one that was loaded before it did. */
  const treasury = process.env.SOLANA_TREASURY_ADDRESS ?? null;

  try {
    const rows = await prisma.dexBoostPurchase.groupBy({
      by: ["ticker"],
      _sum: { quantity: true },
    });
    const scores: Record<string, number> = {};
    for (const r of rows) scores[r.ticker] = r._sum.quantity ?? 0;
    return NextResponse.json({
      scores,
      solPerBoost: SOL_PER_BOOST,
      treasury,
    });
  } catch (e) {
    // An empty map degrades to "no boosts yet" — the rail's own empty-state,
    // which it already handles by skipping its turn in the carousel. Better
    // than a 500 on a surface that is mostly decorative.
    console.warn("[dex/boosts] score read failed", e);
    return NextResponse.json({
      scores: {},
      solPerBoost: SOL_PER_BOOST,
      treasury,
    });
  }
}

async function scoreFor(ticker: string): Promise<number> {
  const agg = await prisma.dexBoostPurchase.aggregate({
    where: { ticker },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? 0;
}
