// Public merch storefront. Lists every active MerchItem in a grid with
// USDC + Stripe checkout. The previous "Coming Soon" teaser is gone now
// that the catalog is admin-managed.
import { Shirt } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { MerchCheckoutCard } from "./MerchCheckoutCard";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Merch Store · Sigma",
};

export default async function MerchPage() {
  const items = await prisma.merchItem.findMany({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  });

  // Same flag POST /api/merch/[id]/checkout gates on (it 503s while merch
  // orders have nowhere to be recorded). Resolved here, server-side, so the
  // storefront can say "checkout unavailable" up front instead of rendering a
  // live Buy button that can only ever fail — the env var is not
  // NEXT_PUBLIC_, so the card cannot read it itself.
  const checkoutEnabled = process.env.MERCH_CHECKOUT_ENABLED === "1";

  return (
    <div className="space-y-6">
      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            <Shirt size={18} className="text-white" />
          </span>
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Merch Store</h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          Sigma drops — apparel, accessories, and limited-run collabs.
          Pay with <span className="text-white font-semibold">USDC</span> via
          your connected Solana wallet, or{" "}
          <span className="text-white font-semibold">card</span> via Stripe.
        </p>
        {/* Said at the top, not only on each disabled button (audit F076):
            with checkout off nothing on this page can be bought. On a phone
            each item's own button says it. */}
        {!checkoutEnabled ? (
          <p className="mt-2 text-[12.5px] font-semibold text-amber-300 max-lg:hidden">
            Checkout opens soon — nothing here can be purchased yet.
          </p>
        ) : null}
      </header>

      {items.length === 0 ? (
        <Card className="p-10 text-center text-ink-300">
          <Shirt size={28} className="mx-auto mb-2 text-ink-500" />
          <div className="font-bold mb-1">The catalog is empty</div>
          <div className="text-xs text-ink-400 max-w-sm mx-auto">
            New drops land here as soon as the team publishes them. Check
            back soon, or follow @
            <strong className="text-white">sigma</strong> for drop
            announcements.
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((item) => (
            <MerchCheckoutCard
              key={item.id}
              checkoutEnabled={checkoutEnabled}
              item={{
                id: item.id,
                name: item.name,
                description: item.description,
                imageUrl: item.imageUrl,
                priceUsdCents: item.priceUsdCents,
                stripeProductId: item.stripeProductId,
              }}
            />
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-3 text-[12px] text-ink-300 max-w-prose">
        Final pricing, taxes, shipping, and refund policy are surfaced at
        Stripe checkout. USDC payments are non-refundable once the on-chain
        transfer confirms.
      </div>
    </div>
  );
}
