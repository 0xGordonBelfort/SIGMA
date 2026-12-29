import { after, NextResponse } from "next/server";
import { z } from "zod";
import { Connection } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { catchUp } from "@/lib/execution/advanceIntent";
import { quoteSale } from "@/lib/execution/sale";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { MAX_SLIPPAGE_BPS, MAX_SLIPPAGE_PCT } from "@/lib/trading/slippage";
import { resolveWallet } from "@/lib/wallets/resolve";

// POST /api/intents/sell: price and build the sale of a coin or a stock the user
// holds on Solana, for dollars into their balance.
//
// The other half of /api/intents/quote. The answer has the same shape, so it is
// signed, sent, followed and given up the same way (useSignAndSubmit, /submit,
// /[id], /cancel). This route neither signs nor sends. What it does is in
// lib/execution/sale.ts.
//
// A coin launched on Sigma never comes through here: its market is its own curve
// or pool.

const BodySchema = z
  .object({
    token: z.string().min(32).max(44),
    /** Units of the coin, as the chain counts them. Never more than a 64-bit
     *  number has digits: reading a longer one is work the caller chooses. */
    amountRaw: z.string().regex(/^[0-9]+$/).max(20).optional(),
    /** Or a share of what is held, so "everything" is what is there when it is
     *  built and not what a screen last read. */
    shareBps: z.number().int().min(1).max(10_000).optional(),
    slippagePct: z.number().min(0).max(MAX_SLIPPAGE_PCT),
    /** So a double tap is one sale. */
    idempotencyKey: z.string().min(8).max(128),
    /** What a launch's sale brought, back into dollars (lib/execution/conversion.ts):
     *  the wallet it was brought to. */
    conversion: z.string().min(32).max(64).optional(),
  })
  .refine((b) => (b.amountRaw == null) !== (b.shareBps == null), {
    message: "Supply exactly one of amountRaw or shareBps",
  });

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { error: "UNAUTHENTICATED", detail: "You need to be signed in to trade." },
      { status: 401 }
    );
  }
  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: "INVALID_BODY", detail: "That order was malformed and wasn't placed. Nothing was sold." },
      { status: 400 }
    );
  }
  const { token, amountRaw, shareBps, slippagePct, idempotencyKey, conversion } = body.data;

  const answer = await quoteSale({
    userId: user.id,
    wallet: await resolveWallet(user.id, "solana"),
    token,
    amount: amountRaw != null ? { raw: BigInt(amountRaw) } : { shareBps: shareBps! },
    slippageBps: Math.min(MAX_SLIPPAGE_BPS, Math.round(slippagePct * 100)),
    key: idempotencyKey,
    conversion,
  });

  // Whatever an earlier order of theirs left open is closed after the answer.
  after(() =>
    catchUp(
      user.id,
      new Connection(mainnetRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true })
    )
  );
  return NextResponse.json(answer.body, { status: answer.status });
}
