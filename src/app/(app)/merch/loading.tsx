// Instant fallback for /merch. Next.js renders this synchronously as
// the Suspense fallback while page.tsx reads the active MerchItem
// catalog from Prisma (force-dynamic — the catalog is admin-managed).
//
// Why it exists: without a loading.tsx the sidebar click leaves the
// previous screen frozen until the DB read resolves. The header (icon
// tile + title + blurb) is static copy from the page, reproduced 1:1;
// pulsing tiles below mirror MerchCheckoutCard's geometry (4:3 image +
// name/description + buy pill) in the same 1/2/3-column grid so nothing
// reflows when the real catalog swaps in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Shirt } from "lucide-react";

/** One product-card placeholder — 4:3 image + name + copy + buy pill. */
function MerchCardSkeleton() {
  return (
    <div className="rounded-2xl border border-ink-600 overflow-hidden bg-ink-900/40 flex flex-col">
      <div className="aspect-[4/3] bg-ink-800" />
      <div className="p-3 flex-1 flex flex-col gap-2">
        <div className="h-4 w-2/3 rounded-full bg-ink-800" />
        <div className="h-3 w-full rounded-full bg-ink-800" />
        <div className="h-3 w-3/4 rounded-full bg-ink-800" />
        <div className="mt-auto h-10 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function MerchLoading() {
  return (
    <div className="space-y-6">
      {/* ── Header: copied 1:1 from the page (all static copy). ── */}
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
      </header>

      {/* Catalog grid — same 1/2/3-column layout as the real page. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 animate-pulse">
        {Array.from({ length: 6 }).map((_, i) => (
          <MerchCardSkeleton key={i} />
        ))}
      </div>

      {/* Checkout fine-print strip placeholder. */}
      <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-3 animate-pulse">
        <div className="h-3 w-3/4 rounded-full bg-ink-800" />
      </div>

      <span className="sr-only">Loading merch store…</span>
    </div>
  );
}
