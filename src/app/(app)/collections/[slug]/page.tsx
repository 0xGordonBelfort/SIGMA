// /collections/[slug] — a collection's profile page.
//
// Every NFT collection ships with one. That is the point of Bug 4: a
// collection is not a row in a grid, it is a place — the same way a pre-sale
// or a creator token gets a community and a page. The create flow requires the
// banner and the graphic precisely so this page always has something to render.
//
// The two images do different jobs and are NOT interchangeable:
//   bannerUrl — the wide hero at the top of THIS page.
//   avatarUrl — the main graphic, which fronts the collection everywhere it is
//               browsed (the marketplace grid, the carousel, the cue card).
//
// Chat lives at the room key `col-<collectionId>`, added to the room parser
// alongside c- / p- / sq-. Deliberately NOT token-gated: gating would mean
// "holds an item from this collection", which reads the Mint catalog — and no
// mint adapter is wired yet, so a gate would refuse everyone including the
// creator. Recorded rather than silently left open.

import { notFound } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { demoCollectionBySlug, getCollectionBySlug } from "@/lib/collections/getCollections";
import { getDemoMode } from "@/lib/demoModeServer";
import { CollectionCommunity } from "@/components/collections/CollectionCommunity";
import { CollectionItemGrid } from "@/components/collections/CollectionItemGrid";
import { CollectionRenderPanel } from "@/components/collections/CollectionRenderPanel";
import { CollectionBrandHero } from "@/components/collections/CollectionBrandHero";
import { PublicMintButton } from "@/components/collections/PublicMintButton";
import { profileHref } from "@/lib/marketplace/identity";
import { collectionHref } from "@/lib/collections/landingFixtures";

export const dynamic = "force-dynamic";

export default async function CollectionProfilePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const viewer = await getCurrentUser();
  // Real rows first; a marketplace SAMPLE card's slug resolves only for a
  // viewer whose demo switch is on (founder 2026-11-10: mock collections
  // route through like real ones). Off, a sample slug is a 404 as before.
  const c =
    (await getCollectionBySlug(slug, viewer?.id ?? null)) ??
    demoCollectionBySlug(slug, await getDemoMode());
  if (!c) notFound();

  const minted = c.supply > 0 ? Math.round((c.minted / c.supply) * 100) : 0;
  const priceLabel =
    c.mintPriceUsd != null
      ? c.mintPriceUsd > 0
        ? `$${c.mintPriceUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
        : "Free"
      : "—";
  // The carousel's hover button. It says what the mint surface will offer,
  // never more: only a LIVE drop with supply left reads "Mint".
  const soldOut = c.status === "SOLD_OUT" || (c.supply > 0 && c.minted >= c.supply);
  const mintLabel = soldOut
    ? "Sold out · view pieces"
    : c.status === "LIVE"
      ? c.mintPriceUsd != null
        ? `Mint · ${priceLabel}`
        : "Mint"
      : "View pieces";

  return (
    <div className="mx-auto w-full max-w-[900px] pb-16">
      {/* ── Banner hero (2026-11-11, the Diamond tab's pattern): blurred
             banner, the figures on the left, a square cycling the minted
             pieces on the right. It replaced both the plain banner and the
             stat grid + on-chain mint panel that sat below the identity row. ── */}
      <CollectionBrandHero
        collectionId={c.demo ? null : c.id}
        mintHref={collectionHref(c.slug)}
        mintLabel={mintLabel}
        bannerUrl={c.bannerUrl ?? null}
        avatarUrl={c.avatarUrl ?? null}
        glyph={c.glyph}
        stats={[
          { label: "Items", value: c.supply.toLocaleString() },
          { label: "Minted", value: `${c.minted.toLocaleString()} · ${minted}%` },
          // mintPriceUsd IS dollars. `mintPrice` is NATIVE (SOL/diamonds),
          // so prefixing it with "$" would print a SOL figure as a price.
          // Withheld when absent rather than converted (no live rate here).
          { label: "Mint price", value: priceLabel },
          { label: "Status", value: c.status.replace("_", " ") },
        ]}
      />

      {/* ── Identity row: the GRAPHIC, not the banner ── */}
      <div className="relative z-10 -mt-10 flex items-end gap-4 px-4 sm:px-6">
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl border-2 border-ink-900 bg-ink-800 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.9)]">
          {c.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
          ) : (
            <div className="grid h-full w-full place-items-center text-[34px]">{c.glyph}</div>
          )}
        </div>
        <div className="min-w-0 flex-1 pb-1">
          <h1 className="truncate text-[22px] font-extrabold tracking-tight text-white">
            {c.name}
          </h1>
          <p className="truncate text-[12.5px] text-ink-400">
            {c.symbol ? `${c.symbol} · ` : ""}by{" "}
            {c.demo ? (
              // A sample's creator is a stand-in handle, not an account.
              <span className="text-ink-300">@{c.creator.username}</span>
            ) : (
              <Link
                // Was `/${username}` — a route that does not exist (404).
                // profileHref spells the marketplace's one profile URL.
                href={profileHref(c.creator.username) ?? "/feed"}
                className="text-blue-400 hover:underline"
              >
                @{c.creator.username}
              </Link>
            )}
          </p>
        </div>
        {/* The mint surface — where marketplace cards land (2026-11-11);
            the brand page links back to it. */}
        <Link
          href={collectionHref(c.slug)}
          data-testid="collection-mint-link"
          className="mb-1 shrink-0 rounded-xl border border-ink-600 bg-ink-900/80 px-3 py-1.5 text-[12px] font-bold text-white transition-colors hover:border-ink-400"
        >
          Mint &amp; minted pieces
        </Link>
      </div>

      {c.description ? (
        <p className="mt-4 max-w-[65ch] px-4 text-[14px] leading-relaxed text-ink-200 sm:px-6">
          {c.description}
        </p>
      ) : null}

      {/* Render controls — creator only. Enqueues and polls; the button
          never waits for the job. The stat grid and the on-chain mint panel
          that sat here were removed 2026-11-11: the figures moved into the
          banner, and the creator's chain panel lives on the mint surface
          (/collections/[slug]/mint) beside the minted pieces. */}
      {c.viewerIsCreator ? (
        <div className="mt-6 px-4 sm:px-6">
          <CollectionRenderPanel collectionId={c.id} />
        </div>
      ) : null}

      {/* Buyers: the paid mint, when the creator opened the collection and
          the viewer is signed in. The creator mints free from the panel. */}
      {!c.viewerIsCreator && viewer && c.publicMint && c.chain === "SOLANA" ? (
        <div className="mt-6 px-4 sm:px-6">
          <PublicMintButton collectionId={c.id} name={c.name} minted={c.minted} supply={c.supply} />
        </div>
      ) : null}

      {/* Items — paginated and lazy-loaded from the first render. A
          10,000-piece collection must open as fast as a 40-piece one, so this
          never asks for "all items". */}
      {/* A SAMPLE has no items and no community behind it: both read and
          write by collection id, and a demo id names no row. Say so instead
          of rendering two panels that would fail on their first fetch. */}
      {c.demo ? (
        <p className="mt-8 px-4 text-[13px] text-ink-400 sm:px-6">
          Sample collection, shown with demo data on. Items and community open on real drops.
        </p>
      ) : (
        <>
          <CollectionItemGrid collectionId={c.id} glyph={c.glyph} />

          <div className="mt-8 px-4 sm:px-6">
            <CollectionCommunity collectionId={c.id} name={c.name} />
          </div>
        </>
      )}
    </div>
  );
}
