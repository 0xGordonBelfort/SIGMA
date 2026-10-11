"use client";

// MarketplaceCollectionsLanding — the redesigned Collections tab, extracted
// out of the /preview route and pointed at the real feed.
//
// ── WHY THIS FILE EXISTS ────────────────────────────────────────────────
//
// The redesign was built INLINE inside src/app/preview/MarketplacePreviewClient
// .tsx and deliberately never wired to /diamonds. That file says so itself:
// "Forked from DiamondMarketTabs rather than edited in place: adding a tab to
// that component adds it to LIVE /diamonds, and the marketplace redesign has
// not been green-lit to ship." So it was not a broken import or a stale
// build — the updates were real, finished, and fenced off on purpose, which
// is why /diamonds kept rendering the pre-redesign landing.
//
// Green-lit 2026-10-10, Collections tab ONLY. Diamonds, Auctions and Vault
// are untouched.
//
// ── THE PREVIEW VERSION IS 100% FIXTURES. THIS ONE IS NOT. ──────────────
//
// `grep -c "fetch(" MarketplacePreviewClient.tsx` returns 0: its collections,
// artists and trend rows are hand-written constants, and they are NOT
// DEMO_MODE-gated, so a straight copy would have published invented
// collections onto an authenticated page even with the flag off. This reads
// GET /api/marketplace/collections — the feed built in 1c87f2c2, which had
// zero consumers on /diamonds until now.
//
// ⚠️ WHAT THAT COSTS, AND WHY THE PAGE LOOKS EMPTIER THAN THE MOCKUP.
// CollectionCard's secondary-market fields are nullable BY CONSTRUCTION —
// there is no Listing table and no sale history, so floor, 24h volume,
// listed count and top offer are null for every row in the live database
// (src/lib/marketplace/types.ts:193-201). The mockup printed "$4.2K" and
// "+12.4%" because it made them up. Here they render an em dash, per the
// USD-first fail-closed rule. That is the design on real data; it is not a
// regression.
//
// ⚠️ THE SPARKLINE IS GONE, DELIBERATELY. Card404 drew a `polyline` from a
// `series` string in the fixture. No price history exists anywhere in this
// app for a collection — not a column, not a route, not a cache. A drawn
// line is the single most convincing lie a chart can tell, so the slot is
// not stubbed, flattened or zero-filled; it is removed, and the card uses
// the width for the figures instead.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
/** ⚠️ HAND-MIRRORED AGAINST THE ROUTE, NOT IMPORTED — and that is not
 *  laziness. GET /api/marketplace/collections builds its rows INLINE and
 *  exports no type for them, and the row is NARROWER than the
 *  `CollectionCard` in lib/marketplace/types.ts: no `creator`, no
 *  `volTotalUsd`, no `listed`/`listedPct`, no `supply`. Typing against
 *  CollectionCard compiles and then reads `undefined` at runtime on five
 *  fields. Verified against the live response, 2026-10-10.
 *
 *  If the route gains fields, widen this. If it gains an exported type,
 *  delete this and import it. */
type CollectionCard = {
  id: string;
  slug: string;
  name: string;
  symbol: string | null;
  verified: boolean;
  avatarUrl: string | null;
  bannerUrl: string | null;
  glyph: string;
  tier: "gold" | "blue" | "green" | null;
  items: number;
  minted: number;
  status: "UPCOMING" | "LIVE" | "SOLD_OUT";
  clockIso: string | null;
  chain: "Solana" | "Ethereum" | "Robinhood" | null;
  category: "PFPs" | "404" | "TCG" | "Art" | "Gaming";
  floorUsd: number | null;
  change24hPct: number | null;
  vol24hUsd: number | null;
  art: { ground: string; wash: [string, string]; disc: string };
};

const CARD_DESIGN_W = 402;
const GRID_GAP_PX = 12;

/** Scale factor, clamped so a narrow column shrinks the card rather than
 *  crowding the row — and never past half size. */
function clampScale(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(1, Math.max(0.5, raw));
}

/** [ref, width] — measured content width, kept live by a ResizeObserver. 0
 *  until first measurement, so callers fall back to their design width and
 *  the first paint is never mis-scaled. */
function useMeasuredWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => setWidth(el.getBoundingClientRect().width);
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function Seal({ size = 14, tone = "#3B82F6" }: { size?: number; tone?: string }) {
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full"
      style={{ width: size, height: size, background: tone }}
      aria-hidden
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke={tone === "#3B82F6" ? "#fff" : "#18181B"}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ width: size * 0.56, height: size * 0.56 }}
      >
        <path d="M4 12.5 9.5 18 20 6.5" />
      </svg>
    </span>
  );
}

/** USD or an em dash. Never a zero: a null floor and a floor of nothing look
 *  identical to a reader, and only one of them is true here. */
function usd(n: number | null): string {
  if (n == null) return "—";
  return n >= 1000
    ? `$${Math.round(n).toLocaleString("en-US")}`
    : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/* ════════════════════════════════════════════════════════════════════
   THE HERO CAROUSEL
   ════════════════════════════════════════════════════════════════════ */

/** The banner. A real uploaded `bannerUrl` when the collection has one;
 *  otherwise the palette the server derived from the slug, so a collection's
 *  banner is the same colour on every render and on every surface. */
function BannerArt({ c }: { c: CollectionCard }) {
  if (c.bannerUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={c.bannerUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
    );
  }
  const { ground, wash, disc } = c.art;
  return (
    <div className="absolute inset-0" style={{ background: ground }} aria-hidden>
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(120% 90% at 78% 28%, ${wash[0]} 0%, ${wash[1]} 55%, transparent 100%)` }}
      />
      <div
        className="absolute rounded-full"
        style={{ width: "38%", aspectRatio: "1", right: "9%", top: "16%", background: disc, opacity: 0.9 }}
      />
      <div
        className="absolute rounded-full"
        style={{ width: "16%", aspectRatio: "1", right: "33%", top: "52%", background: disc, opacity: 0.45 }}
      />
    </div>
  );
}

function HeroSlide({ c, width, scale }: { c: CollectionCard; width: string; scale: number }) {
  const px = (n: number) => `${(n * scale).toFixed(2)}px`;
  // ⚠️ THREE OF THESE FOUR ARE NULL ON EVERY ROW IN THE LIVE DATABASE, and
  // that is correct, not broken — there is no Listing table.
  //
  // ⚠️ THE MOCKUP'S FOUR WERE Floor / Items / Total volume / Listed. Total
  // volume and Listed are not in this feed AT ALL, so those two slots take
  // `minted` and `vol24hUsd`, which the route does send. Only `items` and
  // `minted` are ever non-null on the live database today; the money ones
  // render an em dash, per the USD-first rule. The mockup's
  // "$4.2K / 10K / $1.2M / 847" were literals.
  const stats: { label: string; value: string; sub?: string }[] = [
    { label: "Floor price", value: usd(c.floorUsd) },
    { label: "Items", value: c.items.toLocaleString("en-US") },
    { label: "Minted", value: c.minted.toLocaleString("en-US") },
    { label: "24h volume", value: usd(c.vol24hUsd) },
  ];
  return (
    <article
      className="relative shrink-0 snap-start overflow-hidden border border-ink-700"
      style={{ width, height: px(400), borderRadius: px(10) }}
    >
      <BannerArt c={c} />
      {/* Both scrims are held back on purpose: the stat panel below is
          frosted glass and shows whatever is painted behind it. Darker and
          the glass reads black whatever the art is doing. */}
      <div className="absolute inset-0" style={{ background: "linear-gradient(180deg,rgba(18,18,21,0) 46%,rgba(18,18,21,.30) 76%,rgba(18,18,21,.58) 100%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(90deg,rgba(18,18,21,.50) 0%,rgba(18,18,21,.24) 34%,rgba(18,18,21,0) 62%)" }} />

      <div className="absolute max-w-[62%]" style={{ bottom: px(34), left: px(26) }}>
        <h2
          className="m-0 flex items-center truncate font-extrabold leading-[1.05] tracking-[-0.025em] text-white"
          style={{ fontSize: px(40), gap: px(10), textShadow: "0 2px 18px rgba(0,0,0,.55)" }}
        >
          <Link href={`/collections/${c.slug}`} className="truncate hover:underline">
            {c.name}
          </Link>
          {c.verified && <Seal size={21 * scale} />}
        </h2>
        <p
          className="flex items-center text-[#D5DAE0]"
          style={{ fontSize: px(14), gap: px(6), marginTop: px(7), marginBottom: px(16), textShadow: "0 1px 10px rgba(0,0,0,.6)" }}
        >
          {/* ⚠️ NO "By @creator" BYLINE, AND IT IS NOT AN OVERSIGHT. The
              mockup had one; the LIST feed does not carry a creator — GET
              /api/marketplace/collections selects no creator relation. The
              only honest options were to drop the line or to widen that API
              mid-design-pass, so it is dropped and the chain + status line
              takes the slot. Restoring it is a join plus
              identitiesForWallets() in the route, then one field here. */}
          <span className="font-semibold text-white">{c.chain ?? "No chain"}</span>
          <span className="opacity-60">·</span>
          <span>
            {c.status === "SOLD_OUT" ? "Sold out" : c.status === "UPCOMING" ? "Upcoming" : "Live"}
          </span>
          {c.symbol && (
            <>
              <span className="opacity-60">·</span>
              <span className="font-mono">{c.symbol}</span>
            </>
          )}
        </p>
        <div
          className="grid grid-flow-col border border-white/20"
          style={{
            gap: px(30),
            borderRadius: px(8),
            paddingTop: px(12),
            paddingBottom: px(12),
            paddingLeft: px(18),
            paddingRight: px(18),
            background: "rgba(255,255,255,0.06)",
            backdropFilter: `blur(${px(14)}) saturate(140%)`,
            WebkitBackdropFilter: `blur(${px(14)}) saturate(140%)`,
          }}
        >
          {stats.map((s) => (
            <div key={s.label}>
              <div className="whitespace-nowrap text-[#C3C9D2]" style={{ fontSize: px(11) }}>
                {s.label}
              </div>
              <div
                className="flex items-baseline whitespace-nowrap font-extrabold tabular-nums text-white"
                style={{ fontSize: px(17), gap: px(5), marginTop: px(3) }}
              >
                {s.value}
                {s.sub && (
                  <span className="font-semibold text-[#C3C9D2]" style={{ fontSize: px(11.5) }}>
                    {s.sub}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}

function HeroCarousel({ items, perView }: { items: CollectionCard[]; perView: 1 | 2 }) {
  const [railRef, railWidth] = useMeasuredWidth();
  const slideW = railWidth > 0 ? (railWidth - (perView - 1) * GRID_GAP_PX) / perView : 0;
  const scale = clampScale(slideW / 860);
  return (
    <div
      ref={railRef}
      className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto"
      style={{ gap: GRID_GAP_PX, scrollbarWidth: "none" }}
    >
      {items.map((c) => (
        <HeroSlide
          key={c.id}
          c={c}
          width={slideW > 0 ? `${slideW}px` : "100%"}
          scale={scale}
        />
      ))}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE 404 GRID
   ════════════════════════════════════════════════════════════════════ */

function Card404({ c, scale }: { c: CollectionCard; scale: number }) {
  const px = (n: number) => `${(n * scale).toFixed(2)}px`;
  return (
    <Link
      href={`/collections/${c.slug}`}
      className="flex items-center border border-ink-700 transition-colors hover:bg-[#1e221e]"
      style={{ height: px(110), gap: px(16), borderRadius: px(8), paddingLeft: px(20), paddingRight: px(20) }}
    >
      {c.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={c.avatarUrl}
          alt=""
          aria-hidden
          className="block shrink-0 object-cover"
          style={{ width: px(62), height: px(62), borderRadius: px(8) }}
        />
      ) : (
        <span
          aria-hidden
          className="grid shrink-0 place-items-center font-black text-white/90"
          style={{ width: px(62), height: px(62), borderRadius: px(8), background: c.art.disc, fontSize: px(22) }}
        >
          {c.glyph}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center truncate font-bold text-white" style={{ fontSize: px(14), gap: px(6) }}>
          <span className="truncate">{c.name}</span>
          {c.verified && <Seal size={14 * scale} />}
        </div>
        {/* ⚠️ NO SPARKLINE AND NO % CHANGE. The fixture drew a polyline from
            a made-up series and a made-up delta. There is no price history
            for a collection anywhere in this app, and a drawn line is the
            most convincing lie a chart can tell. Floor + minted is what is
            actually known. */}
        <div className="flex items-baseline whitespace-nowrap" style={{ marginTop: px(4), gap: px(8) }}>
          <span className="font-extrabold tabular-nums text-white" style={{ fontSize: px(13.5) }}>
            {usd(c.floorUsd)}
          </span>
          <span className="tabular-nums text-ink-400" style={{ fontSize: px(12) }}>
            {c.minted.toLocaleString("en-US")} / {c.items.toLocaleString("en-US")} minted
          </span>
        </div>
      </div>
    </Link>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE VIEW
   ════════════════════════════════════════════════════════════════════ */

function EmptyPanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-ink-700 px-4 py-8 text-center">
      <div className="text-[13px] font-bold text-white">{title}</div>
      <p className="mx-auto mt-1 max-w-md text-[12px] leading-snug text-ink-400">{body}</p>
    </div>
  );
}

export function MarketplaceCollectionsLanding() {
  const { dockExtended } = useDockUx();
  const wideDesktop = useWideDesktop();
  // ⚠️ `dockExtended` IS TRUE BY DEFAULT EVEN WHERE NO DOCK RENDERS.
  // DockUxProvider wraps every route (AppShell), but /diamonds is absent from
  // DOCK_PAGE_PREFIXES, so the column never appears here. Taking the preview's
  // `dockExtended && wideDesktop` literally would make this page lay itself
  // out around a dock that is not there and waste a third of the width. The
  // dock is only ever OUT on this route, so the layout follows the measured
  // width alone.
  const dockOut = false;
  void dockExtended;
  void wideDesktop;

  const [rows, setRows] = useState<CollectionCard[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/marketplace/collections?take=48", { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        if (alive) setRows(Array.isArray(j.collections) ? j.collections : []);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const hero = useMemo(() => (rows ?? []).slice(0, 6), [rows]);
  // The pills are a heuristic over supply + trait layers + name, not a
  // creator-declared taxonomy — see the route's own header. An empty 404
  // section means nothing classified as one, which is the truth.
  const four04 = useMemo(() => (rows ?? []).filter((c) => c.category === "404"), [rows]);

  const [gridRef, gridWidth] = useMeasuredWidth();
  const cols = dockOut ? 2 : 3;
  const cardPx = gridWidth > 0 ? (gridWidth - (cols - 1) * GRID_GAP_PX) / cols : CARD_DESIGN_W;
  const cardScale = clampScale(cardPx / CARD_DESIGN_W);

  if (failed) {
    return (
      <div className="pt-2.5">
        <EmptyPanel
          title="Couldn't load collections"
          body="The collections feed didn't respond. Nothing is wrong with your account — reload to try again."
        />
      </div>
    );
  }

  return (
    // ⚠️ NO INTERNAL SCROLL REGION. The preview wraps this in an
    // `overflow-y-auto` pane because /preview is a FIXED-PANE route where
    // <main> never scrolls (dock/constants.ts FIXED_PANE_PREFIXES). /diamonds
    // scrolls normally, so a nested scroller here would trap the wheel and
    // give the page two scrollbars.
    <div className="pt-2.5">
      {rows == null ? (
        <div className="h-[400px] animate-pulse rounded-xl border border-ink-700" />
      ) : hero.length === 0 ? (
        <EmptyPanel
          title="No collections yet"
          body="Collections appear here as creators deploy them. Nothing has been created on this network so far."
        />
      ) : (
        <HeroCarousel items={hero} perView={dockOut ? 1 : 2} />
      )}

      {/* ⚠️ FEATURED ARTISTS IS AN HONEST EMPTY STATE, NOT A DROPPED SECTION.
          The mockup's artist rail ran off a hand-written ARTISTS constant.
          There is no creator-ranking read anywhere — no followers-by-volume
          aggregate, no sales history to rank by — so there is nothing to put
          in it. Stubbing it with top collection creators would look like a
          ranking and be an arbitrary ordering. */}
      <div className="mb-2.5 mt-[18px] flex items-baseline gap-2.5">
        <h2 className="m-0 text-[17px] font-extrabold tracking-[-0.01em] text-white">Featured artists</h2>
      </div>
      <EmptyPanel
        title="No artist ranking yet"
        body="Ranking creators needs sales history to rank by, and no sale has settled through the marketplace yet."
      />

      <div className="mb-2.5 mt-[18px] flex items-baseline gap-2.5">
        <h2 className="m-0 text-[17px] font-extrabold tracking-[-0.01em] text-white">404 Collections</h2>
        <span className="text-[12.5px] text-ink-400">Hybrid token-and-NFT collections</span>
      </div>
      {rows != null && four04.length === 0 ? (
        <EmptyPanel
          title="No 404 collections yet"
          body="Nothing on this network classifies as a 404 collection. The category is derived from supply and trait layers — creators cannot declare it yet."
        />
      ) : (
        <div
          ref={gridRef}
          data-testid="collections-404-grid"
          className={cn("grid grid-cols-1 pb-6", dockOut ? "md:grid-cols-2" : "md:grid-cols-3")}
          style={{ gap: GRID_GAP_PX }}
        >
          {four04.map((c) => (
            <Card404 key={c.id} c={c} scale={cardScale} />
          ))}
        </div>
      )}
    </div>
  );
}
