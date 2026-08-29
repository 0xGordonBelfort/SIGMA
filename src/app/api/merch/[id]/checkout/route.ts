// Merch checkout — the dual-rail SHAPE of Super Chats and the org
// subscription. Card path mints a Stripe Checkout session; USDC path
// returns the treasury wallet + amount so the client signs an SPL
// transfer with their Phantom wallet.
//
// ⚠️ INCOMPLETE MONEY PATH — KILL-SWITCHED OFF BY DEFAULT. Unlike those two
// rails, NEITHER rail here can be completed, so read this before touching
// MERCH_CHECKOUT_ENABLED (unset in .env.example; DEPLOY_DEVNET.md lists
// leaving it unset as the money-safe setting, and /merch renders the Buy
// button disabled while it is off):
//   • CARD: the session is real, but processStripeEvent has no
//     metadata.kind === "merch" branch. A completed merch session is
//     mode:"payment", so session.subscription is null and the handler exits
//     at its `if (!subId) break` — there is no MerchOrder model, nothing is
//     recorded, nothing is fulfilled, and the charge is simply dropped.
//   • USDC: the quote is real, but src/app/api/merch holds only route.ts,
//     [id]/route.ts and this file — no confirm endpoint — so a signature the
//     buyer produces can never be redeemed for the item.
// Do not flip the flag until a MerchOrder model, a webhook branch for it,
// and a USDC confirm route all exist.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { stripe } from "@/lib/stripe";

const Schema = z.object({
  method: z.enum(["CARD", "USDC"]),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Money-safety gate: one-time merch payments are not yet recorded — the
  // Stripe webhook handles only subscriptions, there is no MerchOrder model,
  // and the USDC fulfilment/confirm path is a TODO. Accepting money here would
  // take funds with no order record, so checkout is disabled unless explicitly
  // enabled. Flip MERCH_CHECKOUT_ENABLED=1 once fulfilment is wired.
  if (process.env.MERCH_CHECKOUT_ENABLED !== "1") {
    return NextResponse.json(
      { error: "MERCH_CHECKOUT_DISABLED" },
      { status: 503 }
    );
  }

  const { id } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let method: z.infer<typeof Schema>["method"];
  try {
    ({ method } = Schema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const item = await prisma.merchItem.findUnique({ where: { id } });
  if (!item || !item.active) {
    return NextResponse.json({ error: "ITEM_UNAVAILABLE" }, { status: 404 });
  }

  if (method === "CARD") {
    // Prefer the admin-supplied Stripe Price/Product ID when set; fall
    // back to a one-shot price_data line item for items that haven't been
    // wired up in the Stripe dashboard yet.
    const lineItem: any = item.stripeProductId
      ? { price: item.stripeProductId, quantity: 1 }
      : {
          quantity: 1,
          price_data: {
            currency: "usd",
            product_data: {
              name: item.name,
              ...(item.description ? { description: item.description } : {}),
              ...(item.imageUrl ? { images: [item.imageUrl] } : {}),
            },
            unit_amount: item.priceUsdCents,
          },
        };

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: user.email,
      client_reference_id: user.id,
      line_items: [lineItem],
      metadata: {
        kind: "merch",
        itemId: item.id,
        userId: user.id,
      },
      success_url: `${process.env.NEXT_PUBLIC_APP_URL}/merch?bought=${item.id}`,
      cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/merch?cancel=1`,
    });
    return NextResponse.json({ checkoutUrl: session.url });
  }

  // USDC path — return the treasury wallet + atomic amount. Client
  // signs the SPL transfer with Phantom and we record the tx hash via
  // a follow-up confirm endpoint (TODO when fulfilment is wired).
  const destination = process.env.SOLANA_TREASURY_ADDRESS;
  const mint = process.env.NEXT_PUBLIC_USDC_MINT;
  if (!destination || !mint) {
    return NextResponse.json(
      { error: "USDC_NOT_CONFIGURED" },
      { status: 500 }
    );
  }
  return NextResponse.json({
    usdc: {
      destination,
      mint,
      priceUsd: item.priceUsdCents / 100,
      // USDC has 6 decimals; cents × 10_000 keeps the math exact.
      amountAtomic: item.priceUsdCents * 10_000,
    },
    item: {
      id: item.id,
      name: item.name,
      priceUsdCents: item.priceUsdCents,
    },
  });
}
