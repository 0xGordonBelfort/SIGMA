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
// "holds an item from this collection", which reads the Mint catalog. Solana
// mints ARE recorded there now (creator mints via /mints, paid mints via
// /mint/submit), but no holder gate has been built on top of it, and other
// chains record nothing yet. Recorded rather than silently left open.
//
// A phone has the marketplace's own page of a collection here, standing by itself
// (collections/phone/OneCollection).

import { notFound } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { demoCollectionBySlug, getCollectionBySlug, LANDING_SAMPLE_WORDS } from "@/lib/collections/getCollections";
import { getDemoMode } from "@/lib/demoModeServer";
import { CollectionCommunity } from "@/components/collections/CollectionCommunity";
import { CollectionItemGrid } from "@/components/collections/CollectionItemGrid";
import { CollectionRenderPanel } from "@/components/collections/CollectionRenderPanel";
import { CollectionTraitsPanel } from "@/components/collections/CollectionTraitsPanel";
import { CollectionChainPanel } from "@/components/collections/CollectionChainPanel";
import { PublicMintButton } from "@/components/collections/PublicMintButton";
import { EvmCollectionChainPanel } from "@/components/collections/EvmCollectionChainPanel";
import { EvmPublicMintButton } from "@/components/collections/EvmPublicMintButton";
import { CollectionPhone } from "@/components/collections/phone/CollectionPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import type { CollectionVM } from "@/lib/collections/types";
import { likelyPhone } from "@/lib/likelyPhone";
import { forPhone, isNone } from "../forPhone";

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
  const onPhone = await likelyPhone();
  if (!c) {
    if (!onPhone || (await isNone(slug))) notFound();
    return <CollectionPhone row={null} />;
  }
  const phone = <CollectionPhone row={await forPhone(c)} />;
  return <TwoLayouts desktop={onPhone ? phone : <Desktop c={c} viewer={viewer} />} phone={phone} likelyPhone={onPhone} />;
}

function Desktop({ c, viewer }: { c: CollectionVM; viewer: Awaited<ReturnType<typeof getCurrentUser>> }) {
  const minted = c.supply > 0 ? Math.round((c.minted / c.supply) * 100) : 0;

  return (
    <div className="mx-auto w-full max-w-[900px] pb-16">
      {/* ── Banner hero ── */}
      <div className="relative h-[180px] w-full overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 sm:h-[220px]">
        {c.bannerUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={c.bannerUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
      </div>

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
              <Link href={`/profile/${c.creator.username}`} className="text-blue-400 hover:underline">
                @{c.creator.username}
              </Link>
            )}
          </p>
        </div>
      </div>

      {c.description ? (
        // The sample's own label is the desktop's alone.
        <p className={`mt-4 max-w-[65ch] px-4 text-[14px] leading-relaxed text-ink-200 sm:px-6${c.description === LANDING_SAMPLE_WORDS ? " max-lg:hidden" : ""}`}>
          {c.description}
        </p>
      ) : null}

      {/* ── Stats. USD only: mintPrice is already display-USD from the
             serializer, and no native unit appears anywhere on this page. ── */}
      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-ink-700 bg-ink-700 px-0 sm:grid-cols-4">
        <Stat label="Items" value={c.supply.toLocaleString()} />
        <Stat label="Minted" value={`${c.minted.toLocaleString()} · ${minted}%`} />
        <Stat
          label="Mint price"
          // mintPriceUsd IS dollars. `mintPrice` is NATIVE (SOL/diamonds), so
          // prefixing it with "$" would print a SOL figure as a price — the
          // exact unit lie the USD rule exists to stop. Withheld when absent
          // rather than converted here: this is a server component with no
          // live rate, and inventing one is worse than an em-dash.
          value={
            c.mintPriceUsd != null
              ? c.mintPriceUsd > 0
                ? `$${c.mintPriceUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                : "Free"
              : "—"
          }
        />
        <Stat label="Status" value={c.status.replace("_", " ")} />
      </div>

      {/* Render controls — creator only. Enqueues and polls; the button
          never waits for the job. */}
      {c.viewerIsCreator ? (
        <div className="mt-6 space-y-4 px-4 sm:px-6">
          {/* The chain leg and the mint — creator-only, Solana. Every figure
              it shows comes back from the server after a chain read. */}
          <CollectionChainPanel
            collectionId={c.id}
            name={c.name}
            royaltyBps={c.royaltyBps ?? 0}
            onChain={!!c.onChain}
            collectionMint={c.collectionMint ?? null}
            chain={c.chain ?? null}
            minted={c.minted}
            supply={c.supply}
            publicMint={!!c.publicMint}
          />
          {/* The EVM twin (Robinhood / Ethereum): deploy from the creator's
              embedded wallet, then proceeds and claim. Renders nothing on a
              Solana row, as the Solana panel renders nothing on an EVM one. */}
          <EvmCollectionChainPanel
            collectionId={c.id}
            chain={c.chain ?? null}
            royaltyBps={c.royaltyBps ?? 0}
            onChain={!!c.onChain}
            contractAddress={c.contractAddress ?? null}
          />
          {/* Generative pieces: layers → generate (audit F010). The render
              panel below appears once a pool exists. A sample row has no
              real id to write against. */}
          {!c.demo ? <CollectionTraitsPanel collectionId={c.id} supply={c.supply} /> : null}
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

      {/* EVM buyers (and the creator — on EVM anyone may mint, paying the
          contract's price): shown once the deploy is recorded and the viewer
          is signed in. Every figure is read from the contract. */}
      {viewer && !c.demo && (c.chain === "ROBINHOOD" || c.chain === "ETHEREUM") && c.onChain && c.contractAddress ? (
        <div className="mt-6 px-4 sm:px-6">
          <EvmPublicMintButton
            collectionId={c.id}
            name={c.name}
            chain={c.chain}
            contractAddress={c.contractAddress}
            priceUsd={c.mintPriceUsd ?? null}
            minted={c.minted}
            supply={c.supply}
          />
        </div>
      ) : null}

      {/* Items — paginated and lazy-loaded from the first render. A
          10,000-piece collection must open as fast as a 40-piece one, so this
          never asks for "all items". */}
      {/* A SAMPLE has no items and no community behind it: both read and
          write by collection id, and a demo id names no row. Say so instead
          of rendering two panels that would fail on their first fetch. */}
      {c.demo ? (
        <p className="mt-8 px-4 text-[13px] text-ink-400 max-lg:hidden sm:px-6">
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-ink-900 px-4 py-3">
      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
        {label}
      </div>
      <div className="mt-0.5 text-[15px] font-bold tabular-nums text-white">{value}</div>
    </div>
  );
}
