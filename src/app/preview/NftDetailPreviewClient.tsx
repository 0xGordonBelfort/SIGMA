"use client";

// LAYER TWO of the marketplace — the NFT DETAIL page, on the dev-only
// /preview route. Reached by clicking an item in the collection grid.
//
// This is the last screen before a purchase, so its job is to put everything
// a buyer needs in one place: what it is, who holds it, what it last traded
// for, what the floor is, how rare it is, and the two actions. Ported from
// OpenSea's item page (founder 2026-10-08) with Sigma's design language
// winning the conflicts — our palette, our corner scale, Sigma green for the
// primary action rather than their blue.
//
// DESIGN MOUNT. Buy Now and Make Offer are inert: there is no listing index
// and no buy path behind them yet.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Globe,
  Heart,
  LayoutGrid,
  List,
  MoreHorizontal,
  X,
} from "lucide-react";
import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { useDockUx } from "@/components/dock/DockUxContext";
import { XLogo } from "@/components/icons/XLogo";
import { BleedColumn, NftArt, Seal } from "./CollectionPreviewClient";
import { DEMO_COLLECTION, usd, type DemoNft } from "@/lib/marketplace-demo";
import { cn } from "@/lib/utils";

const c = DEMO_COLLECTION;

function IconBtn({
  label,
  children,
  active,
  onClick,
}: {
  label: string;
  children: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-lg border transition",
        active
          ? "border-green-400/50 bg-green-400/10 text-green-300"
          : "border-ink-700 bg-ink-800 text-ink-300 hover:border-white/20 hover:text-white"
      )}
    >
      {children}
    </button>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-ink-700 px-2 text-[11px] font-bold uppercase tracking-wide text-ink-300">
      {children}
    </span>
  );
}

function Panel({
  title,
  icon,
  children,
  open: initial = false,
}: {
  title: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  open?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-[14px] font-extrabold text-white transition hover:bg-white/[0.03]"
      >
        {icon}
        {title}
        <ChevronDown size={16} className={cn("ml-auto text-ink-400 transition-transform", open && "rotate-180")} />
      </button>
      {open && children && <div className="border-t border-ink-700/70 p-4">{children}</div>}
    </section>
  );
}

/* ── Traits ──────────────────────────────────────────────────────── */

function Traits({ nft }: { nft: DemoNft }) {
  const [list, setList] = useState(false);
  return (
    <section className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800">
      <div className="flex items-center gap-2.5 px-4 py-3 text-[14px] font-extrabold text-white">
        <span className="inline-grid h-6 w-6 place-items-center rounded-md border border-ink-700 text-green-400">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden>
            <path d="M12 2 22 12 12 22 2 12z" />
          </svg>
        </span>
        Traits
        <ChevronDown size={16} className="ml-auto rotate-180 text-ink-400" />
      </div>
      <div className="border-t border-ink-700/70 p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
            Traits {nft.traits.length}
          </span>
          <span className="flex items-center gap-1">
            <IconBtn label="Grid view" active={!list} onClick={() => setList(false)}>
              <LayoutGrid size={14} />
            </IconBtn>
            <IconBtn label="List view" active={list} onClick={() => setList(true)}>
              <List size={14} />
            </IconBtn>
          </span>
        </div>
        <div className={cn("grid gap-2.5", list ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3")}>
          {nft.traits.map((t) => (
            <div key={t.label} className="rounded-lg border border-ink-700 bg-ink-900/40 p-3">
              <div className="text-[9.5px] uppercase tracking-[0.14em] text-ink-500">{t.label}</div>
              <div className="mt-1 truncate text-[13px] font-bold text-white">{t.value}</div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-green-400/10 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-green-300">
                  {t.count.toLocaleString()}
                  <em className="not-italic text-green-400/80">{t.pct}%</em>
                </span>
                <span className="text-[12px] font-bold tabular-nums text-ink-300">{usd(c.floorUsd)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── The view ────────────────────────────────────────────────────── */

function NftBody() {
  const router = useRouter();
  const params = useSearchParams();
  const { setDockExtended } = useDockUx();
  const [liked, setLiked] = useState(false);

  useEffect(() => {
    setDockExtended(false);
  }, [setDockExtended]);

  // WHICH ITEM THIS PAGE IS SHOWING.
  //
  // Two parameter spellings, on purpose. The NFT semi-expanded modal's ⤢
  // expands to this page and addresses the item the way the rest of the
  // marketplace now does — `?collection=<id-or-slug>&index=<0-based>`, the
  // same key pair every /api/marketplace route takes. The older in-page
  // filmstrip still links `?id=<fixture item id>`, which only means anything
  // for the fixture run this page renders.
  //
  // `index` therefore WINS when present. Without this the modal's expand
  // landed on the right surface showing the WRONG item — it fell through to
  // index 0 every time, which reads as "expand is broken" rather than as a
  // parameter mismatch.
  //
  // ⚠️ This page is still fixture-backed, so `index` is read against the
  // fixture run rather than against the real collection. Wiring it to
  // useItem(collection, index) is the next step for this layer; the parameter
  // contract is already the real one, so that change is local to this hook.
  const idx = useMemo(() => {
    const rawIndex = params?.get("index");
    if (rawIndex != null && rawIndex !== "") {
      const n = Number(rawIndex);
      if (Number.isInteger(n) && n >= 0 && c.items_.length > 0) {
        // Modulo rather than a bounds refusal: the real collection is larger
        // than the fixture run, so an in-range real index can still exceed it,
        // and showing a stable item beats showing an error on a design mount.
        return n % c.items_.length;
      }
    }
    const id = params?.get("id");
    const i = c.items_.findIndex((n) => n.id === id);
    return i >= 0 ? i : 0;
  }, [params]);
  const nft = c.items_[idx];
  const go = (next: number) => {
    const n = c.items_[(next + c.items_.length) % c.items_.length];
    router.push(`/preview?view=nft&id=${n.id}`);
  };

  const stats = [
    { label: "Best offer", value: usd(nft.priceUsd * 0.94) },
    { label: "Last sale", value: nft.lastSaleUsd ? usd(nft.lastSaleUsd) : "—" },
    { label: "Collection floor", value: usd(c.floorUsd) },
    { label: "Rarity", value: `#${nft.rank.toLocaleString()}` },
  ];

  return (
    <div className="-mx-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      <BleedColumn className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <div
          data-testid="nft-scroll-region"
          className="no-scrollbar px-5 pt-3 lg:flex-1 lg:min-h-0 lg:overflow-y-auto"
          style={{ scrollbarWidth: "none" }}
        >
          {/* FILMSTRIP — prev / the collection's run / next, and a close that
              returns to the collection. The shell's own back button does the
              same thing; this is the in-page twin from the reference. */}
          <div className="mb-4 flex items-center gap-2">
            <IconBtn label="Previous item" onClick={() => go(idx - 1)}>
              <ChevronLeft size={16} />
            </IconBtn>
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
              {c.items_.map((n, i) => (
                <button
                  key={n.id}
                  type="button"
                  aria-label={`${c.name} #${n.num}`}
                  aria-current={i === idx}
                  onClick={() => router.push(`/preview?view=nft&id=${n.id}`)}
                  className={cn(
                    "shrink-0 overflow-hidden rounded-md border transition",
                    i === idx ? "border-green-400" : "border-ink-700 opacity-60 hover:opacity-100"
                  )}
                >
                  <NftArt item={artOf(n)} className="block h-9 w-9" />
                </button>
              ))}
            </div>
            <IconBtn label="Next item" onClick={() => go(idx + 1)}>
              <ChevronRight size={16} />
            </IconBtn>
            <IconBtn label="Close" onClick={() => router.push("/preview?view=collection")}>
              <X size={16} />
            </IconBtn>
          </div>

          {/* ART left, everything else right. */}
          <div className="grid gap-6 pb-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,46%)_minmax(0,1fr)]">
            <div className="min-w-0">
              <NftArt item={artOf(nft)} className="block aspect-square w-full overflow-hidden rounded-xl border border-ink-700" />
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h1 className="m-0 text-[26px] font-extrabold tracking-[-0.02em] text-white">
                    {c.name} #{nft.num}
                  </h1>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <IconBtn label="Website"><Globe size={15} /></IconBtn>
                    <IconBtn label="X"><XLogo size={13} /></IconBtn>
                    <IconBtn label="Copy token address"><Copy size={15} /></IconBtn>
                    <IconBtn label={liked ? "Unlike" : "Like"} active={liked} onClick={() => setLiked((l) => !l)}>
                      <Heart size={15} className={liked ? "fill-green-400" : undefined} />
                    </IconBtn>
                    <IconBtn label="More"><MoreHorizontal size={16} /></IconBtn>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] font-bold text-white">
                    <NftArt item={artOf(c.items_[0])} className="h-4 w-4 rounded-sm" />
                    {c.name}
                    {c.verified && <Seal size={12} />}
                  </span>
                  <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] text-ink-300">
                    Owned by <b className="font-bold text-white">@{c.creator}</b>
                  </span>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <Chip>{c.standard}</Chip>
                  <Chip>{c.chain}</Chip>
                  <Chip>Token #{nft.num}</Chip>
                </div>
              </div>

              {/* The numbers a buyer checks, then the price, then the two
                  actions — the reference's order, which is the right one. */}
              <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                  {stats.map((s) => (
                    <div key={s.label}>
                      <div className="whitespace-nowrap text-[9.5px] uppercase tracking-[0.14em] text-ink-500">{s.label}</div>
                      <div className="mt-1 text-[14px] font-extrabold tabular-nums text-white">{s.value}</div>
                    </div>
                  ))}
                </div>

                <div className="mt-5 border-t border-ink-700/70 pt-4">
                  <div className="text-[9.5px] uppercase tracking-[0.14em] text-ink-500">Buy for</div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-3">
                    <span className="text-[30px] font-extrabold tabular-nums tracking-[-0.02em] text-white">
                      {usd(nft.priceUsd)}
                    </span>
                    {/* No countdown: these are fixed-price listings, not
                        auctions (founder 2026-10-08), so the line beside the
                        price says whether it is for sale at all. */}
                    <span className="text-[11px] font-bold uppercase tracking-wide text-ink-400">
                      {nft.listed ? "Listed now" : "Not listed"}
                    </span>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      className="h-11 flex-1 rounded-lg border border-ink-700 bg-ink-900 text-[14px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98]"
                    >
                      Make offer
                    </button>
                    <button
                      type="button"
                      className="h-11 flex-1 rounded-lg bg-green-400 text-[14px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98]"
                    >
                      Buy now
                    </button>
                  </div>
                </div>
              </div>

              <DetailTabs nft={nft} />
            </div>
          </div>
        </div>
      </BleedColumn>
    </div>
  );
}

const TABS = ["Details", "Orders", "Activity"] as const;

function DetailTabs({ nft }: { nft: DemoNft }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Details");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-5 border-b border-ink-700">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "-mb-px border-b-2 pb-2.5 text-[13.5px] font-bold transition",
              tab === t ? "border-green-400 text-white" : "border-transparent text-ink-400 hover:text-white"
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Details" ? (
        <>
          <Traits nft={nft} />
          <Panel title="Price history" />
          <Panel title="About">
            <p className="m-0 text-[13px] leading-relaxed text-ink-300">{c.about}</p>
          </Panel>
          <Panel title="Blockchain details">
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-[12.5px]">
              {[
                ["Contract", c.address],
                ["Token ID", String(nft.num)],
                ["Token standard", c.standard],
                ["Chain", c.chain],
                ["Creator fee", `${c.royaltyPct}%`],
              ].map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-500">{k}</dt>
                  <dd className="m-0 truncate font-semibold text-white">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel title="More from this collection" />
        </>
      ) : (
        <div className="rounded-xl border border-ink-700 bg-ink-800 px-4 py-10 text-center text-[12.5px] text-ink-400">
          No {tab.toLowerCase()} yet — this is a design mount, so there is no
          order book or event feed behind it.
        </div>
      )}
    </div>
  );
}

/** Adapt a fixture NFT to the shape NftArt now takes.
 *
 *  NftArt was widened to render REAL composited art (GeneratedItem.imageUrl)
 *  with the generated SVG as the null fallback, so its prop is
 *  `{ imageUrl, art }` — a MarketItem's own fields. This page still renders
 *  DemoNft fixtures, which carry `bg`/`fig` and no image, so the conversion
 *  lives here at the boundary. Widening the component to accept both shapes
 *  instead would put a fixture type back into the production render path. */
function artOf(n: DemoNft): { imageUrl: string | null; art: { bg: string; fig: DemoNft["fig"] } } {
  return { imageUrl: null, art: { bg: n.bg, fig: n.fig } };
}

export function NftDetailPreviewClient() {
  return (
    <TerminalModeProvider>
      <AppShell
        username="degen"
        userId="preview-user"
        displayName="Degen"
        avatarUrl={null}
        points={12480}
        viewerBadges={[]}
        linkedAccounts={[]}
      >
        <NftBody />
      </AppShell>
    </TerminalModeProvider>
  );
}
