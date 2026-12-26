"use client";

// MarketplaceCollectionsLanding — the Collections tab on /diamonds.
//
// ── THE COMPLETE DESIGN, NOT A REDUCTION ────────────────────────────────
//
// The marketplace redesign was built INLINE in src/app/preview/
// MarketplacePreviewClient.tsx and deliberately fenced off — that file says
// so itself: "adding a tab to that component adds it to LIVE /diamonds, and
// the marketplace redesign has not been green-lit to ship."
//
// Green-lit 2026-10-10. My first pass extracted a REDUCED version: real API
// rows, but no dock, no rail carousel, and honest empty states where the
// design had Featured Artists and 404 Collections. The founder's correction,
// 2026-10-11: "The full design — dock open by default with Collections up,
// trending NFTs carousel, Dex Boost/Dex Trending two-sided carousel,
// Featured Artists and 404 Collections mock data — was built inline in the
// /preview route and never carried over. Restore the complete design into
// the live Collections tab, not a reduced extraction."
//
// So this is the whole thing, carried over section for section.
//
// ⚠️ THE FIXTURES FOLLOW THE VIEWER'S DEMO SWITCH (founder 2026-10-19,
// reversing the 2026-10-11 sanction that rendered them un-gated for beta).
// COLLECTIONS / ARTISTS / TRENDING below are hand-written:
//   • The hero prefers REAL rows from GET /api/marketplace/collections. With
//     the switch on, the fixture fills an empty or failed feed; off, the hero
//     shows the real rows or a "No collections yet" state, never an invented
//     one. Floors and volumes the database cannot know stay an em dash.
//   • Featured Artists and the 404 grid have no read layer at all — there is
//     no creator ranking and nothing links a token to a collection — so they
//     are fixtures outright and render ONLY with the switch on. Off, both
//     sections are hidden.
//
// ⚠️ THIS PAGE NOW NEEDS THE DOCK. /diamonds was absent from
// DOCK_PAGE_PREFIXES and FIXED_PANE_PREFIXES; both gained it in the same
// commit. The layout BRANCHES on `dockOut` (hero 1-up vs 2-up, artists 3-up
// vs 4-up, 404 grid 2-up vs 3-up), and BleedColumn + the internal scroll
// region assume a fixed-pane route where <main> never scrolls. Remove
// /diamonds from either list and this tab lays itself out around a column
// that is not there.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { landingFixtureById } from "@/lib/collections/landingFixtures";
import { collectionHref } from "@/lib/collections/href";
import { Palette } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { setTrendingCategory } from "@/lib/launchpad/useTrendingCategory";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { EmptyMark } from "@/components/ui/EmptyList";

/** The row GET /api/marketplace/collections actually sends — hand-mirrored,
 *  because that route builds its rows inline and exports no type, and the
 *  row is NARROWER than lib/marketplace/types.ts's MarketCollection (no
 *  creator, no volTotalUsd, no listed, no supply). */
type CollectionCard = {
  id: string;
  slug: string;
  name: string;
  symbol: string | null;
  verified: boolean;
  avatarUrl: string | null;
  bannerUrl: string | null;
  glyph: string;
  items: number;
  minted: number;
  status: "UPCOMING" | "LIVE" | "SOLD_OUT";
  chain: "Solana" | "Ethereum" | "Robinhood" | null;
  category: "PFPs" | "404" | "TCG" | "Art" | "Gaming";
  floorUsd: number | null;
  vol24hUsd: number | null;
  art: { ground: string; wash: [string, string]; disc: string };
};

const CARD_DESIGN_W = 402;
const GRID_GAP_PX = 12;
/** Hero slide design width + the gap between slides. */
const HERO_GAP_PX = 12;
const HERO_DESIGN_W = 816;
/** Auto-advance cadence for the hero rail. */
const HERO_INTERVAL_MS = 3500;


/** Clamp a raw ratio into the usable band. The design size is the CEILING —
 *  blocks get smaller with the screen, they do not inflate past the size they
 *  were drawn at — and 0.5 is the floor, below which text stops being text. */
function clampScale(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(1, Math.max(0.5, raw));
}


/** [ref, width] — the measured content width of whatever the ref is put on,
 *  kept live by a ResizeObserver. 0 until the first measurement, so callers
 *  fall back to their design width and the first paint is never mis-scaled. */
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
      <svg viewBox="0 0 24 24" fill="none" stroke={tone === "#3B82F6" ? "#fff" : "#18181B"} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" style={{ width: size * 0.56, height: size * 0.56 }}>
        <path d="M4 12.5 9.5 18 20 6.5" />
      </svg>
    </span>
  );
}

/** FullMainBleed's measurement with a className of its own.
 *
 *  /preview is a FIXED-PANE route (dock/constants.ts): <main> is exactly the
 *  row's height and never scrolls, so a page here has to carry its OWN
 *  internal scroll region — the profile's pattern. FeedTabs' FullMainBleed
 *  renders a bare <div>, which cannot join that height chain, and putting the
 *  bleed INSIDE the scroll region instead hangs 848px of content off a 696px
 *  box — `overflow-y:auto` computes the other axis to `auto` too and you get
 *  the horizontal scrollbar this view is not allowed to have. So the bleed is
 *  the flex column, and the scroll region lives inside it. */
function BleedColumn({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [bleed, setBleed] = useState<{ w: number; ml: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    const main = el?.closest("main");
    const host = el?.parentElement;
    if (!el || !main || !host) return;
    const compute = () => {
      const mr = main.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      setBleed({ w: Math.round(mr.width), ml: Math.round(mr.left - hr.left) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(main);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-testid="marketplace-bleed"
      className={className}
      style={bleed ? { width: bleed.w, marginLeft: bleed.ml } : undefined}
    >
      {children}
    </div>
  );
}

interface HeroCollection {
  id: string;
  /** Where the slide opens: /collections/[slug]. A real row's own slug; a
   *  fixture slide's comes from lib/collections/landingFixtures.ts. */
  slug?: string;
  /** ⚠️ REAL UPLOADED ARTWORK, WHEN THERE IS ANY. Absent on every fixture
   *  slide — those are drawn from the `art` palette below. A real
   *  collection that HAS a banner should show it rather than a procedural
   *  stand-in, which is the one place the fixture path and the real path
   *  must not look the same. */
  bannerUrl?: string | null;
  name: string;
  /** Null on a real row with the demo switch off: the feed carries no
   *  creator, and a handle made up from the symbol would name an account
   *  that may not exist. */
  creator: string | null;
  /** Drives the seal beside the name. Off the demo switch, a real row's
   *  own flag — never assumed. */
  verified: boolean;
  floor: string;
  items: string;
  volume: string;
  listed: string;
  listedPct: string;
  /** Banner palette: ground, the three nested orbs right, the pair left,
   *  the horizon rule, the accent dash and the sparkle tone. */
  art: {
    ground: string;
    orb: [string, string, string, string];
    side: [string, string, string];
    rule: string;
    accent: string;
    spark: string;
  };
  /** The three items shown bottom-right — one palette each. */
  trio: { bg: string; skin: string; hat: string; torso: string; tie: string }[];
}

/** Six collections, each carrying its OWN name, creator, four stats, banner
 *  and three items (founder 2026-10-08) — the carousel advances the whole
 *  block, not just the picture behind it. Fixtures: there is no collections
 *  feed yet. */
const COLLECTIONS: HeroCollection[] = [
  {
    id: "vault",
    name: "Vault Diamonds",
    creator: "sigma",
    verified: true,
    floor: "$3,610.73",
    items: "4,444",
    volume: "$7.8M",
    listed: "84",
    listedPct: "(1.9%)",
    art: {
      ground: "#140E22",
      orb: ["#2A1B4D", "#3C2470", "#5A32A8", "#8257E0"],
      side: ["#1C2A4A", "#27406E", "#3A63A8"],
      rule: "#6B4BC2",
      accent: "#4ADE80",
      spark: "#A98BF0",
    },
    trio: [
      { bg: "#2E6B5E", skin: "#C98F63", hat: "#1D1A2E", torso: "#1F2A44", tie: "#E2E8F0" },
      { bg: "#6B4BC2", skin: "#E8B88A", hat: "#F2D65C", torso: "#2B2B33", tie: "#4ADE80" },
      { bg: "#B4453A", skin: "#D9A06B", hat: "#8A2E26", torso: "#242429", tie: "#8257E0" },
    ],
  },
  {
    id: "netizens",
    name: "Netizens",
    creator: "netizens",
    verified: true,
    floor: "$35.10",
    items: "2,494",
    volume: "$1.2M",
    listed: "311",
    listedPct: "(12.5%)",
    art: {
      ground: "#0B1526",
      orb: ["#12263F", "#1B3A62", "#2B5790", "#3A63A8"],
      side: ["#102033", "#17304D", "#245080"],
      rule: "#2B5790",
      accent: "#38BDF8",
      spark: "#7FB4E8",
    },
    trio: [
      { bg: "#1B3A62", skin: "#D9A06B", hat: "#0E1B2B", torso: "#102033", tie: "#38BDF8" },
      { bg: "#245080", skin: "#C98F63", hat: "#38BDF8", torso: "#0B1526", tie: "#E2E8F0" },
      { bg: "#2B5790", skin: "#E8B88A", hat: "#17304D", torso: "#1B3A62", tie: "#7FB4E8" },
    ],
  },
  {
    id: "paper",
    name: "Paper Hands",
    creator: "paperhands",
    verified: true,
    floor: "$92.63",
    items: "888",
    volume: "$640K",
    listed: "41",
    listedPct: "(4.6%)",
    art: {
      ground: "#1F0F24",
      orb: ["#331F3A", "#4C2B56", "#7A4489", "#E0A6EE"],
      side: ["#2B1733", "#3E2049", "#64356F"],
      rule: "#7A4489",
      accent: "#F0ABFC",
      spark: "#E0A6EE",
    },
    trio: [
      { bg: "#4C2B56", skin: "#E8B88A", hat: "#1F0F24", torso: "#331F3A", tie: "#E0A6EE" },
      { bg: "#7A4489", skin: "#C98F63", hat: "#E0A6EE", torso: "#2B1733", tie: "#F0ABFC" },
      { bg: "#64356F", skin: "#D9A06B", hat: "#3E2049", torso: "#1F0F24", tie: "#E2E8F0" },
    ],
  },
  {
    id: "candle",
    name: "Green Candle Club",
    creator: "candleclub",
    verified: true,
    floor: "$1.49",
    items: "5,000",
    volume: "$118K",
    listed: "902",
    listedPct: "(18.0%)",
    art: {
      ground: "#081810",
      orb: ["#0E2A1B", "#164026", "#1E5C33", "#4ADE80"],
      side: ["#0C2217", "#133420", "#1C5230"],
      rule: "#1E5C33",
      accent: "#86EFAC",
      spark: "#4ADE80",
    },
    trio: [
      { bg: "#164026", skin: "#C98F63", hat: "#081810", torso: "#0E2A1B", tie: "#4ADE80" },
      { bg: "#1E5C33", skin: "#E8B88A", hat: "#4ADE80", torso: "#0C2217", tie: "#E2E8F0" },
      { bg: "#1C5230", skin: "#D9A06B", hat: "#133420", torso: "#081810", tie: "#86EFAC" },
    ],
  },
  {
    id: "golden",
    name: "Golden Hour",
    creator: "goldenhour",
    verified: true,
    floor: "$32.31",
    items: "1,200",
    volume: "$2.1M",
    listed: "66",
    listedPct: "(5.5%)",
    art: {
      ground: "#1B1407",
      orb: ["#2E2210", "#49351A", "#7A5A24", "#EDD79A"],
      side: ["#241B0C", "#3A2B13", "#5C431C"],
      rule: "#7A5A24",
      accent: "#FBBF24",
      spark: "#EDD79A",
    },
    trio: [
      { bg: "#49351A", skin: "#D9A06B", hat: "#1B1407", torso: "#2E2210", tie: "#EDD79A" },
      { bg: "#7A5A24", skin: "#E8B88A", hat: "#FBBF24", torso: "#241B0C", tie: "#E2E8F0" },
      { bg: "#5C431C", skin: "#C98F63", hat: "#3A2B13", torso: "#1B1407", tie: "#FBBF24" },
    ],
  },
  {
    id: "bigred",
    name: "Big Red Originals",
    creator: "bigred",
    verified: true,
    floor: "$110.96",
    items: "444",
    volume: "$3.4M",
    listed: "12",
    listedPct: "(2.7%)",
    art: {
      ground: "#1C0A0A",
      orb: ["#2E1414", "#4A1D1C", "#7E2B27", "#C0392B"],
      side: ["#250F0F", "#3A1817", "#5E2320"],
      rule: "#7E2B27",
      accent: "#F87171",
      spark: "#E0736A",
    },
    trio: [
      { bg: "#4A1D1C", skin: "#E8B88A", hat: "#1C0A0A", torso: "#2E1414", tie: "#C0392B" },
      { bg: "#7E2B27", skin: "#C98F63", hat: "#C0392B", torso: "#250F0F", tie: "#E2E8F0" },
      { bg: "#5E2320", skin: "#D9A06B", hat: "#3A1817", torso: "#1C0A0A", tie: "#F87171" },
    ],
  },
];

/** The banner itself — a CREATOR UPLOAD in the real thing (image, GIF or
 *  video). Here it is drawn from the collection's palette on one shared
 *  composition so six banners read as six different uploads without six
 *  hand-authored SVGs. `shift` nudges the geometry per slide so they are not
 *  the same picture in different colours. */
function BannerArt({ c, shift }: { c: HeroCollection; shift: number }) {
  // Real artwork wins over the drawn palette.
  if (c.bannerUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={c.bannerUrl}
        alt=""
        aria-hidden
        className="absolute inset-0 h-full w-full object-cover"
      />
    );
  }
  const a = c.art;
  return (
    <svg
      viewBox="0 0 1200 400"
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full"
      role="img"
      aria-label={`${c.name} collection banner`}
    >
      <rect width="1200" height="400" fill={a.ground} />
      <circle cx={980 - shift * 26} cy={120 + shift * 8} r="300" fill={a.orb[0]} />
      <circle cx={930 - shift * 22} cy={96 + shift * 7} r="212" fill={a.orb[1]} />
      <circle cx={892 - shift * 18} cy={78 + shift * 6} r="140" fill={a.orb[2]} />
      <circle cx={868 - shift * 14} cy={62 + shift * 5} r="78" fill={a.orb[3]} />
      <circle cx={250 + shift * 18} cy="300" r="190" fill={a.side[0]} />
      <circle cx={232 + shift * 15} cy="318" r="124" fill={a.side[1]} />
      <circle cx={214 + shift * 12} cy="332" r="62" fill={a.side[2]} />
      <rect x="0" y={236 - shift * 9} width="1200" height="3" fill={a.rule} opacity=".5" />
      <rect x={640 - shift * 30} y={196 + shift * 6} width="190" height="3" fill={a.accent} opacity=".55" />
      <g fill={a.spark} opacity=".45">
        <circle cx={600 + shift * 11} cy="70" r="3" />
        <circle cx={660 + shift * 9} cy="130" r="3" />
        <circle cx={720 + shift * 7} cy="60" r="3" />
        <circle cx={540 - shift * 9} cy="150" r="3" />
        <circle cx={480 - shift * 11} cy="90" r="3" />
        <circle cx={780 + shift * 13} cy="160" r="3" />
        <circle cx={360 - shift * 7} cy="120" r="3" />
        <circle cx="1100" cy={250 + shift * 10} r="3" />
        <circle cx="1040" cy={320 - shift * 10} r="3" />
      </g>
      <g stroke={a.spark} strokeWidth="3" opacity=".6">
        <path d={`M${318 + shift * 14} 150h30M${333 + shift * 14} 135v30`} />
        <path d={`M${1058 - shift * 12} 96h24M${1070 - shift * 12} 84v24`} />
        <path d={`M${700 + shift * 16} 330h24M${712 + shift * 16} 318v24`} />
      </g>
    </svg>
  );
}

/** ONE slide: banner, scrims, the name/creator/stat block bottom-left and the
 *  three items bottom-right. Everything the founder listed travels with the
 *  slide, so advancing the carousel advances all of it together.
 *
 *  EVERY DIMENSION IS `design × scale`. See HERO_DESIGN_W — there is no
 *  "compact variant" any more, because a variant is a breakpoint HOP and the
 *  rule is that the design stays the same and gets smaller. Type, gaps,
 *  padding, radii, the art tiles and the slide's own HEIGHT all run off the
 *  one factor, so the aspect ratio holds and nothing crowds anything.
 *
 *  Collision is structurally impossible as a result: at scale 1 the stat
 *  panel clears the three items, and every term on both sides is multiplied
 *  by the same number, so the clearance scales with them. Percentages
 *  (the title's max-width) are already proportional and stay as they are;
 *  hairline borders stay at 1px rather than going sub-pixel. */
function HeroSlide({
  c,
  index,
  width,
  scale,
}: {
  c: HeroCollection;
  index: number;
  width: string;
  scale: number;
}) {
  const px = (n: number) => `${(n * scale).toFixed(2)}px`;
  const stats = [
    { label: "Floor price", value: c.floor },
    { label: "Items", value: c.items },
    { label: "Total volume", value: c.volume },
    { label: "Listed", value: c.listed, sub: c.listedPct },
  ];
  return (
    <article
      className="relative shrink-0 snap-start overflow-hidden border border-ink-700"
      style={{ width, height: px(400), borderRadius: px(10) }}
    >
      <BannerArt c={c} shift={index} />
      {/* The two scrims are held BACK on purpose: the stat panel below is
          frosted glass, and a frosted panel shows whatever is painted behind
          it — these included. At the original .92 / .80 the glass read black
          whatever the art was doing. */}
      <div className="absolute inset-0" style={{ background: "linear-gradient(180deg,rgba(18,18,21,0) 46%,rgba(18,18,21,.30) 76%,rgba(18,18,21,.58) 100%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(90deg,rgba(18,18,21,.50) 0%,rgba(18,18,21,.24) 34%,rgba(18,18,21,0) 62%)" }} />

      <div className="absolute max-w-[62%]" style={{ bottom: px(34), left: px(26) }}>
        <h2
          className="m-0 flex items-center truncate font-extrabold leading-[1.05] tracking-[-0.025em] text-white"
          style={{ fontSize: px(40), gap: px(10), textShadow: "0 2px 18px rgba(0,0,0,.55)" }}
        >
          {c.name}
          {c.verified && <Seal size={21 * scale} />}
        </h2>
        {c.creator ? (
          <p
            className="flex items-center text-[#D5DAE0]"
            style={{ fontSize: px(14), gap: px(6), marginTop: px(7), marginBottom: px(16), textShadow: "0 1px 10px rgba(0,0,0,.6)" }}
          >
            By <b className="font-semibold text-white">@{c.creator}</b>
            <Seal size={14 * scale} tone="#9AA4B2" />
          </p>
        ) : (
          <div style={{ height: px(16) }} />
        )}
        {/* GLASSMORPHISM, not a black gradient: the fill is a near-transparent
            white and the look comes from blurring + saturating the banner art
            behind it, so grey art reads grey here and blue art reads blue.
            The blur radius scales with everything else — a fixed blur on a
            shrinking panel is exactly the kind of drift this rule forbids. */}
        <div
          className="grid grid-flow-col border border-white/20"
          style={{
            gap: px(30),
            borderRadius: px(8),
            paddingTop: px(12),
            paddingBottom: px(12),
            paddingLeft: px(18),
            paddingRight: px(20),
            background: "rgba(255,255,255,0.08)",
            backdropFilter: `blur(${px(18)}) saturate(1.5)`,
            WebkitBackdropFilter: `blur(${px(18)}) saturate(1.5)`,
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(0,0,0,0.18), 0 10px 30px rgba(0,0,0,0.30)",
          }}
        >
          {stats.map((s) => (
            <div key={s.label}>
              <div
                className="whitespace-nowrap uppercase tracking-[0.15em] text-white/70"
                style={{ fontSize: px(9.5), textShadow: "0 1px 6px rgba(0,0,0,.5)" }}
              >
                {s.label}
              </div>
              <div
                className="whitespace-nowrap font-extrabold tracking-[-0.015em] tabular-nums text-white"
                style={{ fontSize: px(19), marginTop: px(5), textShadow: "0 1px 10px rgba(0,0,0,.55)" }}
              >
                {s.value}
                {s.sub && (
                  <em className="not-italic font-semibold text-white/80" style={{ fontSize: px(13), marginLeft: px(6) }}>
                    {s.sub}
                  </em>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="absolute flex" style={{ bottom: px(34), right: px(26), gap: px(10) }}>
        {c.trio.map((p, i) => (
          <svg
            key={i}
            viewBox="0 0 24 24"
            shapeRendering="crispEdges"
            className="block overflow-hidden border border-white/15"
            style={{ width: px(84), height: px(84), borderRadius: px(8) }}
            role="img"
            aria-label={`${c.name} item ${1184 + i * 7}`}
          >
            <rect width="24" height="24" fill={p.bg} />
            <rect x="6" y="5" width="12" height="3" fill={p.hat} />
            <rect x="6" y="8" width="12" height="11" fill={p.skin} />
            <rect x="8" y="12" width="2" height="2" fill="#15131F" />
            <rect x="14" y="12" width="2" height="2" fill="#15131F" />
            <rect x="9" y="16" width="6" height="1" fill="#7A4B2E" />
            <rect x="5" y="19" width="14" height="5" fill={p.torso} />
            <rect x="11" y="19" width="2" height="5" fill={p.tie} />
          </svg>
        ))}
      </div>
      {/* THE WAY IN (founder 2026-11-10). A stretched link LAST, so it sits
          above the two full-cover scrims — a link inside the text block
          would be under them and take no clicks. Nothing else on the slide
          is interactive, so covering it all costs nothing. */}
      {c.slug ? (
        <Link
          href={collectionHref(c.slug)}
          aria-label={`Open ${c.name}`}
          className="absolute inset-0 z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
          style={{ borderRadius: px(10) }}
        />
      ) : null}
    </article>
  );
}

/** Below this, two-up stops being worth it: 560 is scale 0.69, and under it
 *  the stat labels scale past reading (0.55 puts them at ~5px). The answer is
 *  to REFLOW to one banner — which makes the slide wide again and the scale
 *  high again — not to put a floor under the type, because a block whose type
 *  stops scaling while its box keeps shrinking is the bunching the rule
 *  forbids. Only reachable well below the widths the dock retracts at. */
const HERO_MIN_SLIDE_W = 560;

/** The hero's slot when there is nothing real to show and the viewer's demo
 *  switch is off — the AuctionsView empty-board grammar. Nothing while the
 *  feed is still loading, so "none yet" never flashes ahead of real rows. */
function HeroEmpty({ state }: { state: "loading" | "empty" | "failed" }) {
  if (state === "loading") return null;
  return (
    <div
      data-testid="hero-empty"
      className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center"
    >
      <EmptyMark className="mb-6 lg:hidden" />
      {state === "failed" ? (
        <>
          <p className="text-[13px] font-semibold text-white">Couldn&apos;t load collections</p>
          <p className="mt-1 text-[13px] text-ink-400">Try again in a moment.</p>
        </>
      ) : (
        <>
          <p className="text-[13px] font-semibold text-white">No collections yet</p>
          <p className="mt-1 text-[13px] text-ink-400">
            Collections show up here once a creator launches one.
          </p>
        </>
      )}
    </div>
  );
}

function HeroCarousel({
  perView: wantPerView,
  items,
}: {
  perView: 1 | 2;
  /** ⚠️ A PROP, NOT THE MODULE CONSTANT. The preview read COLLECTIONS
   *  directly; here real rows from /api/marketplace/collections lead and
   *  the fixture is only the fallback, so the slides have to come in. */
  items: HeroCollection[];
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  /** Set while WE are the ones scrolling, so the scroll handler doesn't
   *  treat our own animation as a manual jump and fight it. */
  const selfScrolling = useRef(false);
  /** Bumped by any manual interaction to restart the auto-advance clock. */
  const [clock, setClock] = useState(0);
  /** HELD while the pointer or keyboard focus is on the rail (founder
   *  2026-11-10: "hero slides still don't click through"). The slides are
   *  links, but the rail kept advancing under the pointer: a click whose
   *  press and release land on DIFFERENT slides fires on the scroller, not
   *  the link, so nothing opens — and a click mid-advance opens the NEXT
   *  slide. Featured Artists below already holds on hover; same rule. */
  const [held, setHeld] = useState(false);
  const [measureRef, trackWidth] = useMeasuredWidth();

  // Two-up is the DOCK's call, but it yields to the SCREEN when two would be
  // too narrow to read — reflow, then scale.
  const perView: 1 | 2 =
    wantPerView === 2 &&
    trackWidth > 0 &&
    (trackWidth - HERO_GAP_PX) / 2 < HERO_MIN_SLIDE_W
      ? 1
      : wantPerView;

  const maxIndex = Math.max(0, items.length - perView);
  const slideWidth =
    perView === 2 ? `calc((100% - ${HERO_GAP_PX}px) / 2)` : "100%";
  const slidePx =
    trackWidth > 0
      ? (trackWidth - (perView - 1) * HERO_GAP_PX) / perView
      : HERO_DESIGN_W;
  const scale = clampScale(slidePx / HERO_DESIGN_W);

  const goTo = useCallback((next: number) => {
    const el = trackRef.current;
    if (!el) return;
    const slide = el.firstElementChild as HTMLElement | null;
    if (!slide) return;
    selfScrolling.current = true;
    el.scrollTo({
      left: next * (slide.offsetWidth + HERO_GAP_PX),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
    setIndex(next);
    window.setTimeout(() => {
      selfScrolling.current = false;
    }, 600);
  }, []);

  // Retracting the dock changes how many fit, which can leave the rail
  // parked past its own new end — pull it back in the same pass.
  useEffect(() => {
    setIndex((i) => Math.min(i, maxIndex));
  }, [maxIndex]);

  useEffect(() => {
    if (held) return;
    const id = window.setInterval(() => {
      setIndex((i) => {
        const next = i >= maxIndex ? 0 : i + 1;
        const el = trackRef.current;
        const slide = el?.firstElementChild as HTMLElement | null;
        if (el && slide) {
          selfScrolling.current = true;
          el.scrollTo({
            left: next * (slide.offsetWidth + HERO_GAP_PX),
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
              .matches
              ? "auto"
              : "smooth",
          });
          window.setTimeout(() => {
            selfScrolling.current = false;
          }, 600);
        }
        return next;
      });
    }, HERO_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [maxIndex, clock, held]);

  // Manual scroll → read the index back off the rail and restart the clock,
  // so a flick doesn't get yanked onward a quarter second later.
  const onScroll = useCallback(() => {
    if (selfScrolling.current) return;
    const el = trackRef.current;
    const slide = el?.firstElementChild as HTMLElement | null;
    if (!el || !slide) return;
    const i = Math.round(el.scrollLeft / (slide.offsetWidth + HERO_GAP_PX));
    setIndex(Math.max(0, Math.min(i, maxIndex)));
    setClock((c) => c + 1);
  }, [maxIndex]);

  return (
    <div ref={measureRef}>
      <div
        ref={trackRef}
        onScroll={onScroll}
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
        onFocusCapture={() => setHeld(true)}
        onBlurCapture={() => setHeld(false)}
        data-testid="hero-carousel"
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
        style={{ gap: HERO_GAP_PX, scrollbarWidth: "none" }}
        aria-label="Featured collections"
      >
        {items.map((c, i) => (
          <HeroSlide key={c.id} c={c} index={i} width={slideWidth} scale={scale} />
        ))}
      </div>

      {/* OUTSIDE the banner, a few pixels under its bottom edge and centred on
          the card (founder 2026-10-08) — they used to be overlaid on the art.
          Still a sibling of the rail rather than a child: inside the scroller
          they would slide away with the slides. Same size, same style. */}
      <div className="mt-2.5 flex justify-center gap-1.5">
        {Array.from({ length: maxIndex + 1 }).map((_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Go to ${items[i]?.name ?? `slide ${i + 1}`}`}
            aria-current={i === index}
            onClick={() => {
              goTo(i);
              setClock((c) => c + 1);
            }}
            className={cn(
              "h-[3px] rounded-sm transition-all",
              i === index ? "w-8 bg-white" : "w-[22px] bg-white/25 hover:bg-white/50"
            )}
          />
        ))}
      </div>
    </div>
  );
}

interface Artist {
  id: string;
  name: string;
  handle: string;
  floor: string;
  items: string;
  volume: string;
  change: number;
  /** Full-bleed artwork palette: ground, the two wash fields, the disc, and
   *  the figure's five tones. */
  art: {
    ground: string;
    wash: [string, string];
    disc: string;
    fig: { skin: string; hat: string; torso: string; tie: string };
  };
}

const ARTISTS: Artist[] = [
  { id: "a1", name: "Tobi Makes", handle: "tobimakes", floor: "$42.80", items: "1,204", volume: "$880K", change: 18.4,
    art: { ground: "#1A1030", wash: ["#2E1B55", "#4B2C86"], disc: "#8257E0", fig: { skin: "#E8B88A", hat: "#1D1A2E", torso: "#241A3A", tie: "#4ADE80" } } },
  { id: "a2", name: "Halcy", handle: "halcy", floor: "$118.00", items: "444", volume: "$2.6M", change: -4.2,
    art: { ground: "#07211C", wash: ["#0D3A2F", "#145A48"], disc: "#2E6B5E", fig: { skin: "#C98F63", hat: "#062018", torso: "#0B2F26", tie: "#86EFAC" } } },
  { id: "a3", name: "Nebula", handle: "nebl", floor: "$9.40", items: "6,000", volume: "$415K", change: 61.7,
    art: { ground: "#0A1628", wash: ["#122A49", "#1C4472"], disc: "#3A63A8", fig: { skin: "#D9A06B", hat: "#081220", torso: "#0F2135", tie: "#38BDF8" } } },
  { id: "a4", name: "Pyre", handle: "pyr", floor: "$77.30", items: "888", volume: "$1.9M", change: 7.1,
    art: { ground: "#280D0A", wash: ["#481713", "#6E241D", ], disc: "#C0392B", fig: { skin: "#E8B88A", hat: "#1E0A08", torso: "#36100D", tie: "#F87171" } } },
  { id: "a5", name: "Gilt", handle: "giltworks", floor: "$214.90", items: "320", volume: "$4.1M", change: -11.6,
    art: { ground: "#241A06", wash: ["#3E2E0C", "#634814"], disc: "#EDD79A", fig: { skin: "#C98F63", hat: "#1B1304", torso: "#2E220A", tie: "#FBBF24" } } },
  { id: "a6", name: "Mono", handle: "monocell", floor: "$5.60", items: "10,000", volume: "$302K", change: 2.9,
    art: { ground: "#131316", wash: ["#1F1F24", "#32323A"], disc: "#8B98A5", fig: { skin: "#D9A06B", hat: "#0E0E11", torso: "#1C1C21", tie: "#E2E8F0" } } },
  { id: "a7", name: "Vesper", handle: "vesper", floor: "$33.15", items: "2,048", volume: "$1.1M", change: 24.3,
    art: { ground: "#1F0A22", wash: ["#38123D", "#5A1E62"], disc: "#E0A6EE", fig: { skin: "#E8B88A", hat: "#17071A", torso: "#2A0D2E", tie: "#F0ABFC" } } },
  { id: "a8", name: "Kite", handle: "kiteflies", floor: "$61.05", items: "777", volume: "$1.4M", change: -2.4,
    art: { ground: "#07191F", wash: ["#0D2B35", "#14434F"], disc: "#38BDF8", fig: { skin: "#C98F63", hat: "#051318", torso: "#0A2129", tie: "#7FB4E8" } } },
];

/** The artwork, FULL BLEED — no padding, no inner chrome, no label. At rest a
 *  card is the graphic and nothing else (founder 2026-10-08); the metrics are
 *  the hover state. Drawn per artist from one composition so eight cards read
 *  as eight different works without eight hand-authored SVGs. */
function ArtistArt({ a }: { a: Artist }) {
  const t = a.art;
  return (
    // viewBox REDRAWN for 264x150, not left at 138 and sliced: `slice` would
    // have cropped the sides to cover the taller box, trimming the artwork
    // instead of giving it the room the extra height was for. The figure took
    // the gain — 3.2 to 3.5 — since presence was the point.
    <svg
      viewBox="0 0 264 150"
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full"
      aria-hidden
    >
      <rect width="264" height="150" fill={t.ground} />
      <circle cx="40" cy="142" r="92" fill={t.wash[0]} />
      <circle cx="238" cy="20" r="80" fill={t.wash[1]} />
      <circle cx="196" cy="56" r="41" fill={t.disc} opacity=".85" />
      <g opacity=".5" fill={t.disc}>
        <circle cx="96" cy="28" r="2.5" />
        <circle cx="130" cy="48" r="2.5" />
        <circle cx="72" cy="63" r="2.5" />
        <circle cx="152" cy="19" r="2.5" />
      </g>
      {/* The figure, in the app's own 24-grid pixel grammar, scaled up and
          parked left of centre so the hover panel lands beside it. */}
      <g transform="translate(26,32) scale(3.5)" shapeRendering="crispEdges">
        <rect x="6" y="5" width="12" height="3" fill={t.fig.hat} />
        <rect x="6" y="8" width="12" height="11" fill={t.fig.skin} />
        <rect x="8" y="12" width="2" height="2" fill="#15131F" />
        <rect x="14" y="12" width="2" height="2" fill="#15131F" />
        <rect x="9" y="16" width="6" height="1" fill="#7A4B2E" />
        <rect x="5" y="19" width="14" height="5" fill={t.fig.torso} />
        <rect x="11" y="19" width="2" height="5" fill={t.fig.tie} />
      </g>
    </svg>
  );
}

/** ONE artist card: the artwork, and a metrics panel that only exists on
 *  hover (and on keyboard focus — a reveal nobody can reach is a reveal that
 *  is not there). Every dimension is `design × scale`, the platform rule. */
function ArtistCard({
  a,
  width,
  scale,
}: {
  a: Artist;
  width: string;
  scale: number;
}) {
  const px = (n: number) => `${(n * scale).toFixed(2)}px`;
  const stats = [
    { label: "Floor", value: a.floor },
    { label: "Items", value: a.items },
    { label: "Volume", value: a.volume },
  ];
  // THE WAY IN (founder 2026-11-10): the card IS the link, to the artist's
  // sample collection (lib/collections/landingFixtures.ts, id "artist-<id>").
  // It was a focusable <article> with no handler — a card you could tab to
  // and hover, and nothing happened on click.
  const slug = landingFixtureById(`artist-${a.id}`)?.slug ?? a.handle;
  return (
    <Link
      href={collectionHref(slug)}
      className="group relative block shrink-0 snap-start overflow-hidden border border-ink-700 outline-none focus-visible:ring-2 focus-visible:ring-white"
      style={{ width, height: px(ARTIST_CARD_H), borderRadius: px(8) }}
      aria-label={`Open ${a.name}'s collection, @${a.handle}`}
    >
      <ArtistArt a={a} />

      {/* THE REVEAL. Hidden at rest so the card is pure artwork; a scrim plus
          the handle and the numbers on hover or focus. */}
      <div
        className="absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
        style={{
          background:
            "linear-gradient(0deg,rgba(10,10,12,.92) 0%,rgba(10,10,12,.72) 46%,rgba(10,10,12,.28) 100%)",
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 translate-y-1 opacity-0 transition duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none"
        style={{ padding: px(12) }}
      >
        <div className="flex items-baseline" style={{ gap: px(6) }}>
          <span className="truncate font-extrabold tracking-[-0.01em] text-white" style={{ fontSize: px(14) }}>
            {a.name}
          </span>
          <span className="truncate text-ink-400" style={{ fontSize: px(11.5) }}>
            @{a.handle}
          </span>
          <span
            className={cn("ml-auto font-bold tabular-nums", a.change >= 0 ? "text-green-400" : "text-rose-400")}
            style={{ fontSize: px(11.5) }}
          >
            {a.change >= 0 ? "+" : ""}
            {a.change.toFixed(1)}%
          </span>
        </div>
        <div className="flex" style={{ gap: px(18), marginTop: px(7) }}>
          {stats.map((st) => (
            <div key={st.label}>
              <div className="uppercase tracking-[0.14em] text-ink-400" style={{ fontSize: px(8.5) }}>
                {st.label}
              </div>
              <div className="font-extrabold tabular-nums text-white" style={{ fontSize: px(12.5), marginTop: px(2) }}>
                {st.value}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Link>
  );
}

/** 150, up from 138 (founder 2026-10-08): +12px for the artwork to breathe.
 *  Nothing ABOVE the carousel moves — this grows downward, so 404 Collections
 *  shifts down by exactly 12 and keeps ~70px of its first card row peeking
 *  under the fold, which is still the "more to scroll" signal. */
const ARTIST_CARD_W = 264;
const ARTIST_CARD_H = 150;
const ARTIST_GAP_PX = 12;
const ARTIST_INTERVAL_MS = 5000;

function FeaturedArtists({ perView }: { perView: 3 | 4 }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [measureRef, trackWidth] = useMeasuredWidth();
  const [held, setHeld] = useState(false);

  const cardPx =
    trackWidth > 0
      ? (trackWidth - (perView - 1) * ARTIST_GAP_PX) / perView
      : ARTIST_CARD_W;
  const scale = clampScale(cardPx / ARTIST_CARD_W);
  const cardWidth = `calc((100% - ${(perView - 1) * ARTIST_GAP_PX}px) / ${perView})`;

  useEffect(() => {
    if (held) return;
    const id = window.setInterval(() => {
      const el = trackRef.current;
      const card = el?.firstElementChild as HTMLElement | null;
      if (!el || !card) return;
      const step = card.offsetWidth + ARTIST_GAP_PX;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
      el.scrollTo({
        left: atEnd ? 0 : el.scrollLeft + step,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    }, ARTIST_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [held, perView]);

  return (
    <div ref={measureRef} className="mt-[18px]">
      {/* The rail's own header tile, verbatim grammar from TrendingCueRail:
          h-5 w-5 bordered tile, 12px glyph, 13px black uppercase label. */}
      <div className="mb-1.5 flex items-center gap-2 px-1 text-[13px] font-black uppercase tracking-wider text-amber-300">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-md border border-amber-400/50 bg-amber-400/10 text-amber-300">
          <Palette size={12} />
        </span>
        Featured Artists
      </div>

      <div
        ref={trackRef}
        data-testid="featured-artists"
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
        style={{ gap: ARTIST_GAP_PX, scrollbarWidth: "none" }}
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
        onFocusCapture={() => setHeld(true)}
        onBlurCapture={() => setHeld(false)}
        aria-label="Featured artists"
      >
        {ARTISTS.map((a) => (
          <ArtistCard key={a.id} a={a} width={cardWidth} scale={scale} />
        ))}
      </div>
    </div>
  );
}

interface TrendRow {
  id: string;
  name: string;
  verified: boolean;
  floor: string;
  change: number;
  art: [string, string];
  series: string;
}

/** 404 Collections (founder 2026-10-07, renamed from Trending Collections):
 *  TOKENS PEGGED TO NFTs AND NOTHING ELSE. Graphics and layout are unchanged
 *  — only the name and what qualifies for the section. The rules for it are
 *  still coming, so these stay fixtures. Six of them so the grid tiles whole
 *  rows at BOTH widths (2-up with the dock out, 3-up with it retracted). */
const TRENDING: TrendRow[] = [
  { id: "netizens", name: "Netizens", verified: true, floor: "$35.10", change: 58.3, art: ["#1C2A4A", "#3A63A8"], series: "2,26 12,22 22,23 32,15 42,17 52,9 62,7 72,3" },
  { id: "paper", name: "Paper Hands", verified: true, floor: "$92.63", change: 11.3, art: ["#331F3A", "#E0A6EE"], series: "2,21 12,24 22,18 32,20 42,13 52,15 62,9 72,6" },
  { id: "candle", name: "Green Candle Club", verified: false, floor: "$1.49", change: -7, art: ["#14301F", "#4ADE80"], series: "2,6 12,10 22,8 32,15 42,14 52,21 62,20 72,27" },
  { id: "golden", name: "Golden Hour", verified: true, floor: "$32.31", change: -20.8, art: ["#3A3320", "#EDD79A"], series: "2,5 12,9 22,13 32,12 42,19 52,18 62,25 72,28" },
  { id: "trench", name: "Trenchers", verified: true, floor: "$5.20", change: 4.8, art: ["#2A2030", "#B5A8E6"], series: "2,22 12,19 22,21 32,16 42,18 52,12 62,14 72,8" },
  { id: "bigred", name: "Big Red Originals", verified: false, floor: "$110.96", change: -5.1, art: ["#2E1414", "#C0392B"], series: "2,9 12,7 22,12 32,11 42,16 52,15 62,22 72,24" },
];

/** One 404 card, every dimension `design × scale` — same rule as the hero
 *  slide. A narrower column makes the card SMALLER, not more crowded: the
 *  art, the type, the gaps, the padding, the sparkline and the card's own
 *  height all move together. */
function Card404({ t, scale }: { t: TrendRow; scale: number }) {
  const px = (n: number) => `${(n * scale).toFixed(2)}px`;
  const slug = landingFixtureById(t.id)?.slug;
  return (
    <Link
      href={collectionHref(slug ?? t.id)}
      aria-label={`Open ${t.name}`}
      className="flex items-center border border-ink-700 bg-ink-800 transition-colors hover:border-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      style={{
        height: px(110),
        gap: px(16),
        borderRadius: px(8),
        paddingLeft: px(20),
        paddingRight: px(20),
      }}
    >
      <svg
        viewBox="0 0 30 30"
        shapeRendering="crispEdges"
        className="block shrink-0"
        style={{ width: px(62), height: px(62), borderRadius: px(8) }}
        aria-hidden
      >
        <rect width="30" height="30" fill={t.art[0]} />
        <rect x="7" y="7" width="16" height="16" fill={t.art[1]} />
      </svg>
      <div className="min-w-0 flex-1">
        <div
          className="flex items-center truncate font-bold text-white"
          style={{ fontSize: px(14), gap: px(6) }}
        >
          {t.name}
          {t.verified && <Seal size={14 * scale} />}
        </div>
        <div
          className="flex items-baseline whitespace-nowrap"
          style={{ marginTop: px(4), gap: px(8) }}
        >
          <span className="font-extrabold tabular-nums text-white" style={{ fontSize: px(13.5) }}>
            {t.floor}
          </span>
          <span
            className={cn("font-bold tabular-nums", t.change >= 0 ? "text-green-400" : "text-rose-400")}
            style={{ fontSize: px(12.5) }}
          >
            {t.change >= 0 ? "+" : ""}
            {t.change.toFixed(1)}%
          </span>
        </div>
      </div>
      <svg
        viewBox="0 0 74 32"
        fill="none"
        className="block shrink-0"
        style={{ width: px(92), height: px(44) }}
        aria-hidden
      >
        <polyline
          points={t.series}
          stroke={t.change >= 0 ? "#4ADE80" : "#F87171"}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Link>
  );
}


/* ════════════════════════════════════════════════════════════════════
   THE VIEW
   ════════════════════════════════════════════════════════════════════ */

/** Real collections mapped onto the hero's fixture shape, so one slide
 *  component renders both. Money that the database cannot know stays an em
 *  dash — there is no Listing table, so floor/volume/listed are null on
 *  every real row, and printing "$0" for them would be the one lie this
 *  whole surface is built to avoid. The stand-in creator handle, the
 *  blanket seal and the item trio are demo dressing: the viewer's demo
 *  switch only. */
function realToHero(c: CollectionCard, demo: boolean): HeroCollection {
  const dash = "—";
  const money = (n: number | null) =>
    n == null
      ? dash
      : n >= 1000
        ? `$${Math.round(n).toLocaleString("en-US")}`
        : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return {
    id: c.id,
    slug: c.slug,
    bannerUrl: c.bannerUrl,
    name: c.name,
    creator: demo ? c.symbol ?? c.chain ?? "sigma" : null,
    verified: demo || c.verified,
    floor: money(c.floorUsd),
    items: c.items.toLocaleString("en-US"),
    volume: money(c.vol24hUsd),
    listed: c.minted.toLocaleString("en-US"),
    listedPct: `${c.items > 0 ? Math.round((c.minted / c.items) * 100) : 0}% minted`,
    art: {
      ground: c.art.ground,
      orb: [c.art.disc, c.art.wash[1], c.art.wash[0], c.art.disc],
      side: [c.art.wash[0], c.art.disc, c.art.wash[1]],
      rule: c.art.wash[1],
      accent: c.art.disc,
      spark: "#FFFFFF",
    },
    // The three procedural "items" are demo dressing, not this collection's
    // art (and their aria-label numbers are invented): the switch only.
    trio: demo
      ? [0, 1, 2].map(() => ({
          bg: c.art.wash[0],
          skin: c.art.disc,
          hat: c.art.wash[1],
          torso: c.art.ground,
          tie: c.art.disc,
        }))
      : [],
  };
}

export function MarketplaceCollectionsLanding() {
  const demo = useDemoMode();
  const { dockExtended } = useDockUx();
  const wideDesktop = useWideDesktop();
  // "Retracted" means the column is not taking space — the orb closed it, or
  // the viewport is below the dock breakpoint and there is no column at all.
  const dockOut = dockExtended && wideDesktop;

  // Landing on Collections DEFAULTS the rail to Trending NFTs, with DEX
  // Trending anchored as the other side of the flip. Written into the
  // app-wide trending store rather than passed as a `category` prop on
  // purpose: a prop OVERRIDES the store, which would nail the rail to NFTs
  // and make the header dropdown dead on this page. A store write is a
  // default — the dropdown still re-themes it on the next pick.
  useEffect(() => {
    setTrendingCategory("nfts");
  }, []);

  // Real collections lead the hero; the fixture fills in only when the feed
  // is empty or unreachable AND the viewer's demo switch is on, so a real
  // collection is never hidden behind an invented one.
  const [rows, setRows] = useState<CollectionCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/marketplace/collections?take=12", { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        if (!alive) return;
        setRows(Array.isArray(j.collections) ? j.collections : []);
        // The route degrades inside a 200 with `error` beside empty data.
        setFailed(typeof j.error === "string");
      } catch {
        if (alive) {
          setRows([]);
          setFailed(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const heroItems = useMemo(
    () =>
      rows && rows.length > 0
        ? rows.slice(0, 6).map((c) => realToHero(c, demo))
        : demo
          ? COLLECTIONS.map((c) => ({ ...c, slug: landingFixtureById(c.id)?.slug }))
          : [],
    [rows, demo]
  );
  const heroState: "loading" | "empty" | "failed" =
    rows === null ? "loading" : failed ? "failed" : "empty";

  const [gridRef, gridWidth] = useMeasuredWidth();
  const cols = dockOut ? 2 : 3;
  const cardPx =
    gridWidth > 0 ? (gridWidth - (cols - 1) * GRID_GAP_PX) / cols : CARD_DESIGN_W;
  const cardScale = clampScale(cardPx / CARD_DESIGN_W);

  return (
    <div className="-mx-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      <BleedColumn className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        {/* ⚠️ NO MarketplaceNavBar HERE. The preview carried a FORKED copy of
            the tab strip because it had no other chrome; /diamonds already
            has DiamondMarketTabs above this component, and mounting the fork
            would put two tab strips on one page. The fork's one real
            addition — the Swap pill → /dex — is a separate decision and is
            NOT smuggled in here. */}
        <div className="lg:shrink-0">
          {/* The Dex Boost ⇄ Dex Trending two-sided carousel, flush to the
              main column's edges — no px-4 — exactly how For You mounts it. */}
          <PageRailAlternator />
        </div>

        <div
          data-testid="marketplace-scroll-region"
          className="no-scrollbar px-4 pt-2.5 lg:flex-1 lg:min-h-0 lg:overflow-y-auto"
          style={{ scrollbarWidth: "none" }}
        >
          {heroItems.length > 0 ? (
            <HeroCarousel perView={dockOut ? 1 : 2} items={heroItems} />
          ) : (
            <HeroEmpty state={heroState} />
          )}

          {/* Featured Artists and the 404 grid are fixtures with no read layer:
              shown only with the viewer's demo switch on, hidden otherwise. */}
          {demo && <FeaturedArtists perView={dockOut ? 3 : 4} />}

          {/* 404 Collections sits BELOW the artists — the section moved down
              by exactly the carousel plus its mt-7. */}
          {demo && (
            <>
              <div className="mb-2.5 mt-[18px] flex items-baseline gap-2.5">
                <h2 className="m-0 text-[17px] font-extrabold tracking-[-0.01em] text-white">
                  404 Collections
                </h2>
                <span className="text-[12.5px] text-ink-400">
                  Momentum across Solana and Robinhood today
                </span>
              </div>

              <div
                ref={gridRef}
                data-testid="collections-404-grid"
                className={cn("grid grid-cols-1 pb-6", dockOut ? "md:grid-cols-2" : "md:grid-cols-3")}
                style={{ gap: GRID_GAP_PX }}
              >
                {TRENDING.map((t) => (
                  <Card404 key={t.id} t={t} scale={cardScale} />
                ))}
              </div>
            </>
          )}
        </div>
      </BleedColumn>
    </div>
  );
}
