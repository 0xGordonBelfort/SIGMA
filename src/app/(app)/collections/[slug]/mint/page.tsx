// /collections/[slug]/mint — a collection's MINT SURFACE: where every
// marketplace collection card lands (founder 2026-11-11: "open the
// collection's mint surface — the item grid with all minted pieces —
// instead" of the brand page).
//
// The brand page (/collections/[slug]: banner, story, community) is one
// click away from here via the "Collection page" link in the header — it is
// not replaced, only no longer the card's destination.
//
// What this page carries, top to bottom:
//   • a compact identity row (graphic, name, creator) + the brand-page link;
//   • the mint figures (minted / supply, price, status);
//   • the mint action — the creator's chain panel, or a buyer's public mint
//     when the creator opened one (the same gates as the brand page);
//   • every MINTED piece (MintedItemGrid → /api/collections/[id]/minted —
//     the Mint catalog, not the generated pool).
//
// A demo SAMPLE (viewer's demo switch on) has no row behind it, so it shows
// the sample note instead of panels that would fail on their first fetch —
// the brand page's own rule.
//
// A phone has one page for a collection (collections/phone/OneCollection): here it opens
// with the drawer to mint it, where it can be.

import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { demoCollectionBySlug, getCollectionBySlug } from "@/lib/collections/getCollections";
import { getDemoMode } from "@/lib/demoModeServer";
import { collectionBrandHref } from "@/lib/collections/href";
import { profileHref } from "@/lib/marketplace/identity";
import { CollectionChainPanel } from "@/components/collections/CollectionChainPanel";
import { PublicMintButton } from "@/components/collections/PublicMintButton";
import { MintedItemGrid } from "@/components/collections/MintedItemGrid";
import { CollectionPhone } from "@/components/collections/phone/CollectionPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import type { CollectionVM } from "@/lib/collections/types";
import { likelyPhone } from "@/lib/likelyPhone";
import { forPhone, isNone } from "../../forPhone";

export const dynamic = "force-dynamic";

export default async function CollectionMintPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const viewer = await getCurrentUser();
  const c =
    (await getCollectionBySlug(slug, viewer?.id ?? null)) ??
    demoCollectionBySlug(slug, await getDemoMode());
  const onPhone = await likelyPhone();
  if (!c) {
    if (!onPhone || (await isNone(slug))) notFound();
    return <CollectionPhone row={null} />;
  }
  const phone = <CollectionPhone row={await forPhone(c)} mint />;
  return <TwoLayouts desktop={onPhone ? phone : <Desktop c={c} viewer={viewer} />} phone={phone} likelyPhone={onPhone} />;
}

function Desktop({ c, viewer }: { c: CollectionVM; viewer: Awaited<ReturnType<typeof getCurrentUser>> }) {
  const pct = c.supply > 0 ? Math.round((c.minted / c.supply) * 100) : 0;
  const brandHref = collectionBrandHref(c.slug);

  return (
    <div className="mx-auto w-full max-w-[900px] pb-16" data-testid="collection-mint-surface">
      {/* ── Identity + the way to the brand page ── */}
      <div className="flex items-center gap-4 px-4 pt-2 sm:px-6">
        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-ink-700 bg-ink-800">
          {c.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
          ) : (
            <div className="grid h-full w-full place-items-center text-[24px]">{c.glyph}</div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[20px] font-extrabold tracking-tight text-white">{c.name}</h1>
          <p className="truncate text-[12.5px] text-ink-400">
            {c.symbol ? `${c.symbol} · ` : ""}by{" "}
            {c.demo ? (
              <span className="text-ink-300">@{c.creator.username}</span>
            ) : (
              <Link
                href={profileHref(c.creator.username) ?? "/feed"}
                className="text-blue-400 hover:underline"
              >
                @{c.creator.username}
              </Link>
            )}
          </p>
        </div>
        <Link
          href={brandHref}
          data-testid="collection-brand-link"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-ink-600 px-3 py-1.5 text-[12px] font-bold text-white transition-colors hover:border-ink-400"
        >
          Collection page
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* ── The mint figures. USD only — the brand page's rule: mintPriceUsd
             IS dollars, mintPrice is native and never gets a "$". ── */}
      <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-ink-700 bg-ink-700 sm:grid-cols-3">
        <Stat label="Minted" value={`${c.minted.toLocaleString()} / ${c.supply.toLocaleString()} · ${pct}%`} />
        <Stat
          label="Mint price"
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

      {c.demo ? (
        <p className="mt-8 px-4 text-[13px] text-ink-400 max-lg:hidden sm:px-6">
          Sample collection, shown with demo data on. Minting and minted pieces open on real drops.
        </p>
      ) : (
        <>
          {/* The mint action — same gates as the brand page. */}
          {c.viewerIsCreator ? (
            <div className="mt-6 px-4 sm:px-6">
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
            </div>
          ) : viewer && c.publicMint && c.chain === "SOLANA" ? (
            <div className="mt-6 px-4 sm:px-6">
              <PublicMintButton collectionId={c.id} name={c.name} minted={c.minted} supply={c.supply} />
            </div>
          ) : !viewer && c.publicMint ? (
            <p className="mt-6 px-4 text-[13px] text-ink-400 sm:px-6">
              <Link href="/login" className="font-bold text-blue-400 hover:underline">
                Sign in
              </Link>{" "}
              to mint.
            </p>
          ) : null}

          <MintedItemGrid collectionId={c.id} collectionKey={c.slug} glyph={c.glyph} />
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-ink-900 px-4 py-3">
      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">{label}</div>
      <div className="mt-0.5 text-[15px] font-bold tabular-nums text-white">{value}</div>
    </div>
  );
}
