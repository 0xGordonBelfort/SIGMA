"use client";

// DockNftSemiView — the SEMI-EXPANDED NFT trade modal for the Docking
// Station. New surface (founder 2026-10-08); the token modal is the
// reference and this follows its pattern rather than inventing one.
//
// ── WHAT IS REUSED, NOT REBUILT ──────────────────────────────────────
// Every structural block comes from semiShared.tsx, the same file the token
// (DockSemiExpanded) and the prediction market (DockMarketSemiRedesign)
// mount: SemiBannerHeader, SemiBand, SemiChartBox, SemiDrawer,
// SemiActionBar, SemiBoltNotice, SEMI_CTRL, ExpandButton. That is the point
// of the founder's "adapt those rather than rebuilding them" — a fourth copy
// of the drawer slide or the five-seat footer would drift from the other
// three the first time one of them is touched.
//
// ── THE TWO VARIANTS, mirroring the token's own split ────────────────
// A token launched ON Sigma gets a banner, a profile picture and a Follow
// button; an AGGREGATED token — indexed from somewhere else, with no creator
// account behind it — gets none of those, because there is nobody to follow.
// NFTs carry the same distinction and for the same reason:
//
//   sigmaLaunched  the collection's banner, the NFT staggered half over its
//                  bottom edge, and the LISTER's @handle with Follow. This
//                  is the seller-promotion surface — the founder's "promote
//                  sellers the same way we promote token creators".
//   aggregated     a compact identity strip. No banner, no stagger, no
//                  Follow: an aggregated listing's seller is an address we
//                  indexed, not an account, and a Follow button pointed at
//                  nobody is the kind of dead control this codebase keeps
//                  arguing itself out of.
//
// DESIGN MOUNT. Quick buy, the ticket and the drawers are inert here: there
// is no listing index and no buy path behind them yet. Every figure is a
// fixture (lib/marketplace-demo.ts) and every "—" is a value the fixture
// genuinely does not carry.

import { useMemo, useRef, useState } from "react";
import { Bell, Star, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ExpandButton,
  SEMI_CTRL,
  SemiActionBar,
  SemiBand,
  SemiBannerHeader,
  SemiChartBox,
  SemiDrawer,
  SemiBoltNotice,
  SemiOutsideCatcher,
  SemiReminderBell,
  SemiTabStrip,
} from "./semiShared";
import {
  RoomLeaderboardPanel,
  type RoomLeaderRow,
} from "@/components/chat/RoomLeaderboardPanel";
import { CreatorChatBody } from "@/components/prediction-markets/MarketChatAccess";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { Avatar } from "@/components/ui/Avatar";
import { PERSONAS } from "@/lib/mock-content";
import { TokenAreaSparkline } from "@/components/launchpad/TokenAreaSparkline";
import { DOCK_RANGES, StripStat, type DockRange } from "./DockSemiExpanded";
import {
  DEMO_ACTIVITY,
  DEMO_COLLECTION,
  DEFAULT_OFFER_DURATION,
  DEMO_FLOOR,
  OFFER_DURATIONS,
  compactMoney,
  money,
  type Currency,
  type DemoNft,
} from "@/lib/marketplace-demo";

const c = DEMO_COLLECTION;

/** The token modal's Follow face, to the glyph: DockFollowSubscribeButton's
 *  own RECT + the 102px fixed slot that keeps Follow / Following / Unfollow
 *  from resizing on hover, and the same three colour states. It is rebuilt
 *  rather than imported because that component takes Tv2TokenData's creator,
 *  a /badges probe and a toast bus — none of which an NFT listing has. The
 *  LOOK is what has to match, and this is that file's own class string. */
const FOLLOW_RECT =
  "h-8 rounded-lg text-[12px] font-extrabold inline-flex items-center gap-1.5 transition active:scale-[0.97] disabled:opacity-60";

function NftFollowButton({
  handle,
  following,
  onChange,
}: {
  handle: string;
  following: boolean;
  onChange: (next: boolean) => void;
}) {
  const [hovering, setHovering] = useState(false);
  return (
    <button
      type="button"
      onClick={() => onChange(!following)}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      aria-pressed={following}
      title={!following ? `Follow @${handle}` : hovering ? "Unfollow" : "Following"}
      data-testid="dock-nft-follow"
      style={{ minWidth: 102 }}
      className={cn(
        FOLLOW_RECT,
        "justify-center px-4",
        !following
          ? "bg-green-500 text-black hover:bg-green-400"
          : hovering
            ? "border border-red-500/40 bg-red-500/10 text-red-400"
            : "border border-green-300 bg-green-400/20 text-green-300"
      )}
    >
      {!following ? "Follow" : hovering ? "Unfollow" : "Following"}
    </button>
  );
}

/* ── Art ─────────────────────────────────────────────────────────── */

function NftTile({ nft, size }: { nft: DemoNft; size: number }) {
  return (
    <svg
      viewBox="0 0 100 100"
      shapeRendering="crispEdges"
      className="rounded-2xl"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <rect width="100" height="100" fill={nft.bg} />
      <g transform="translate(24.8,24) scale(2.1)">
        <rect x="6" y="5" width="12" height="3" fill={nft.fig.hat} />
        <rect x="6" y="8" width="12" height="11" fill={nft.fig.skin} />
        <rect x="8" y="12" width="2" height="2" fill="#15131F" />
        <rect x="14" y="12" width="2" height="2" fill="#15131F" />
        <rect x="9" y="16" width="6" height="1" fill="#7A4B2E" />
        <rect x="5" y="19" width="14" height="5" fill={nft.fig.torso} />
        <rect x="11" y="19" width="2" height="5" fill={nft.fig.tie} />
      </g>
    </svg>
  );
}

/** The collection banner, drawn into SemiBannerHeader's `bannerOverlay`
 *  slot. The shared header takes a banner URL and our fixture art is SVG, so
 *  it is passed bannerUrl=null — which renders its own gradient — and this
 *  covers it. One component, no fork. */
function CollectionBannerArt() {
  return (
    <svg viewBox="0 0 600 200" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden>
      <rect width="600" height="200" fill={c.art.ground} />
      <circle cx="500" cy="34" r="118" fill={c.art.wash[0]} />
      <circle cx="534" cy="18" r="66" fill={c.art.wash[1]} />
      <circle cx="552" cy="8" r="32" fill={c.art.disc} opacity=".9" />
      <circle cx="78" cy="188" r="92" fill={c.art.wash[0]} />
      <circle cx="58" cy="198" r="48" fill={c.art.wash[1]} />
      <g fill={c.art.disc} opacity=".45">
        <circle cx="250" cy="34" r="3" /><circle cx="300" cy="72" r="3" />
        <circle cx="348" cy="26" r="3" /><circle cx="196" cy="92" r="3" />
      </g>
    </svg>
  );
}

/** The 151px bubble's tabs. AUDIT is the default and it opens on the floor
 *  price (founder 2026-10-08) — the number a buyer checks first — and it is
 *  now the ONLY place these figures live: the stats block that used to sit
 *  above it printed the same six numbers a few pixels higher, so the modal
 *  said everything twice. One source, three tabs. */
type BubbleTab = "audit" | "holders" | "info";
const BUBBLE_TABS = [
  ["audit", "Audit"],
  ["holders", "Holders"],
  // "Metrics" was a label with no job — the audit tab is where the numbers
  // live. INFO is what the third tab actually holds: who made this
  // collection, on what chain, under what standard, and where to find it
  // (founder 2026-10-08).
  ["info", "Info"],
] as const;

function BubbleRow({ k, v, tone }: { k: string; v: string; tone?: "up" | "down" }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-[7px] text-[11.5px]">
      <span className="truncate text-ink-400">{k}</span>
      <span
        className={cn(
          "shrink-0 font-extrabold tabular-nums",
          tone === "up" ? "text-green-400" : tone === "down" ? "text-rose-400" : "text-white"
        )}
      >
        {v}
      </span>
    </div>
  );
}

/* ── The chart card ──────────────────────────────────────────────── */

/** The token card's own window set, so the two modals' range controls read
 *  as one control. Imported as values rather than re-typed: DOCK_RANGES is
 *  exported from DockSemiExpanded for exactly this. */
const NFT_RANGES = DOCK_RANGES;

/** Floor-price candles. A REAL OHLC series, not a sparkline: the founder's
 *  "line/candle chart matching the other semi-expanded modals", and the
 *  previous dotted line was the item's handful of sales — nine marks, which
 *  is not a chart of anything.
 *
 *  THE SUBJECT CHANGED WITH THE SHAPE. One NFT has no continuous price; the
 *  COLLECTION FLOOR does, at every instant, which is what a buyer is reading
 *  the chart for anyway. Derived from DEMO_FLOOR so it lands on the same
 *  published floor the audit window prints — a chart that disagrees with the
 *  number beside it is the first thing a reader catches. */
function floorCandles(range: DockRange): { o: number; h: number; l: number; c: number }[] {
  const span = { "1D": 24, "5D": 40, "1M": 50, "3M": 60, "1Y": 72 }[range];
  const src = DEMO_FLOOR;
  const step = src.length / span;
  const out: { o: number; h: number; l: number; c: number }[] = [];
  for (let i = 0; i < span; i++) {
    const a = src[Math.min(src.length - 1, Math.floor(i * step))].priceUsd;
    const b = src[Math.min(src.length - 1, Math.floor((i + 1) * step))].priceUsd;
    const wick = Math.abs(b - a) * 0.9 + a * 0.004;
    out.push({ o: a, c: b, h: Math.max(a, b) + wick, l: Math.min(a, b) - wick });
  }
  return out;
}

function NftFloorChart({ currency }: { currency: Currency }) {
  const [range, setRange] = useState<DockRange>("1M");
  const candles = useMemo(() => floorCandles(range), [range]);
  const lo = Math.min(...candles.map((k) => k.l));
  const hi = Math.max(...candles.map((k) => k.h));
  // Reserve the right gutter for the price axis and the bottom band for
  // volume — the real modal's chart has both, and a candle drawn under the
  // axis labels is the thing that makes a copy look like a copy.
  const W = 360;
  const H = 158;
  const AXIS_W = 42;
  const VOL_H = 30;
  const PLOT_W = W - AXIS_W;
  const PLOT_H = H - VOL_H;
  const y = (p: number) => PLOT_H - ((p - lo) / Math.max(1e-6, hi - lo)) * (PLOT_H - 14) - 7;
  const cw = PLOT_W / candles.length;
  const first = candles[0].o;
  const last = candles[candles.length - 1].c;
  const up = last >= first;
  const pct = ((last - first) / first) * 100;
  const volMax = Math.max(...candles.map((k) => k.h - k.l));
  // Four gridline prices, each an actual value on the scale.
  const ticks = [0, 0.33, 0.66, 1].map((f) => lo + (hi - lo) * f);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="dock-nft-chart">
      {/* PRICE HEADER — the token card's row, with the FLOOR in the slot its
          market cap occupies: caption on the value's own baseline, change
          beside it, the range control on the right. */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-0.5 pt-1">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
            Floor
          </span>
          <span className="truncate text-[19px] font-extrabold leading-none tabular-nums text-white">
            {money(c.floorUsd, currency)}
          </span>
          <span
            className={cn(
              "shrink-0 text-[12px] font-extrabold tabular-nums",
              up ? "text-[#4ade80]" : "text-[#fb7185]"
            )}
          >
            {up ? "+" : ""}
            {pct.toFixed(1)}%
          </span>
        </div>
        {/* DockRangePills' own classes — that function is not exported from
            DockSemiExpanded, so this is its markup rather than a second
            design for the same control. */}
        <div
          className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-ink-950/60 p-0.5"
          role="group"
          aria-label="Chart range"
        >
          {NFT_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              aria-pressed={range === r}
              className={cn(
                "h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition",
                range === r ? "bg-[#242824] text-white" : "text-ink-500 hover:text-white"
              )}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 px-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block h-full w-full"
          role="img"
          aria-label={`${c.name} floor price, ${range}`}
        >
          {/* Gridlines + the RIGHT-HAND PRICE AXIS, as on the real modal. */}
          {ticks.map((p, i) => (
            <g key={i}>
              <line x1="0" x2={PLOT_W} y1={y(p)} y2={y(p)} stroke="#232723" strokeWidth="1" />
              <text
                x={W - 4}
                y={y(p) + 3}
                textAnchor="end"
                fill="#5c665c"
                style={{ font: "700 8px Inter, ui-sans-serif, system-ui" }}
              >
                {money(p, currency).replace(/\s?(USD|SOL)$/, "")}
              </text>
            </g>
          ))}

          {/* Candles. */}
          {candles.map((k, i) => {
            const x = i * cw + cw / 2;
            const green = k.c >= k.o;
            const col = green ? "#4ade80" : "#fb7185";
            const top = y(Math.max(k.o, k.c));
            const bot = y(Math.min(k.o, k.c));
            return (
              <g key={i}>
                <line x1={x} x2={x} y1={y(k.h)} y2={y(k.l)} stroke={col} strokeWidth="1" opacity=".8" />
                <rect
                  x={x - Math.max(1, cw * 0.32)}
                  y={top}
                  width={Math.max(1.6, cw * 0.64)}
                  height={Math.max(1, bot - top)}
                  fill={col}
                />
              </g>
            );
          })}

          {/* Volume band under the candles — same tint as the candle above it. */}
          {candles.map((k, i) => {
            const v = ((k.h - k.l) / Math.max(1e-6, volMax)) * (VOL_H - 6);
            const x = i * cw + cw / 2;
            return (
              <rect
                key={`v${i}`}
                x={x - Math.max(1, cw * 0.32)}
                y={H - v}
                width={Math.max(1.6, cw * 0.64)}
                height={Math.max(0.6, v)}
                fill={k.c >= k.o ? "#4ade80" : "#fb7185"}
                opacity=".32"
              />
            );
          })}

          {/* The dotted last-price line and its chip, the reference's own
              read-the-current-price device. */}
          <line
            x1="0"
            x2={PLOT_W}
            y1={y(last)}
            y2={y(last)}
            stroke={up ? "#4ade80" : "#fb7185"}
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity=".85"
          />
          <rect
            x={PLOT_W}
            y={y(last) - 7}
            width={AXIS_W}
            height="14"
            rx="2"
            fill={up ? "#4ade80" : "#fb7185"}
          />
          <text
            x={W - 4}
            y={y(last) + 3}
            textAnchor="end"
            fill="#0e100e"
            style={{ font: "800 8px Inter, ui-sans-serif, system-ui" }}
          >
            {money(last, currency).replace(/\s?(USD|SOL)$/, "")}
          </text>
        </svg>
      </div>

      {/* STAT STRIP — DockTokenChartCard's OWN wrapper, copied off that call
          site rather than approximated: `grid-cols-3` with hairline dividers
          and a top border, which is what gives the three cells equal thirds
          and real air. A plain flex row let them bunch toward the left.
          `size="lg"` is StripStat's own second scale — 43px against 21.5,
          label 10px/800, value 14px/900 — the one the DEX drawer and the
          pre-sale raise chart use, and what "taller font" asks for. */}
      <div className="mt-1 grid shrink-0 grid-cols-3 divide-x divide-white/[0.05] border-t border-white/[0.05] px-1">
        <StripStat label="Floor" value={money(c.floorUsd, currency)} size="lg" />
        <StripStat
          label="Last sold"
          value={money(DEMO_FLOOR[DEMO_FLOOR.length - 2].priceUsd, currency)}
          size="lg"
        />
        <StripStat
          label="24h vol"
          value={compactMoney(c.vol24hUsd, currency)}
          size="lg"
        />
      </div>
    </div>
  );
}

/* ── The σ seat: the LISTER'S AUDIT ──────────────────────────────── */

/** DockDevAuditBody, REPLICATED — not approximated.
 *
 *  Every class below is lifted off that function: the Frats leaderboard
 *  grammar it documents at its own OVERVIEW comment ("ink-800 cards with
 *  ink-700 hairlines on the ink-900 drawer; square rounded-[6px] art with an
 *  ink-700 ring; 13.5px bold names; mono money"), the hero's 40px square
 *  avatar on a black ring, the AMBER handle, the green supply chip, the 30px
 *  total with its liquid/tokens line and the 150px sparkline beside it, the
 *  counted DockSectionLabel sections, the star on every row, the 44px art,
 *  and the mono value column.
 *
 *  ONLY THE DATA IS NFT'S: the person listing this item, their wallet, their
 *  account, how much of this collection they hold, and the split across the
 *  rest of the book. */
const AU_CARD = "overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 divide-y divide-ink-700";
const AU_ROW = "flex items-center gap-3 py-2.5 pl-3 pr-2 transition-colors hover:bg-green-500/[0.04]";
const AU_ART = "relative block h-11 w-11 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700";
const AU_GREEN_GLOW = "0 0 10px rgba(74,222,128,0.45)";
const AU_ROSE_GLOW = "0 0 10px rgba(251,113,133,0.3)";

/** The row star — the token drawer's exact control (h-7 w-7 rounded-lg,
 *  Star 15, yellow-300 when on). */
function WatchStar({
  k,
  label,
  watched,
  onToggle,
}: {
  k: string;
  label: string;
  watched: Set<string>;
  onToggle: (k: string) => void;
}) {
  const on = watched.has(k);
  return (
    <button
      type="button"
      onClick={() => onToggle(k)}
      aria-pressed={on}
      aria-label={on ? `Remove ${label} from your watchlist` : `Add ${label} to your watchlist`}
      title={on ? "On your watchlist" : "Watchlist"}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors",
        on ? "text-yellow-300" : "text-ink-500 hover:text-yellow-200"
      )}
    >
      <Star size={15} fill={on ? "currentColor" : "none"} />
    </button>
  );
}

function AuSectionLabel({ children, count }: { children: React.ReactNode; count: number }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-0.5">
      <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
        {children}
      </span>
      <span className="rounded-md border border-ink-700 bg-ink-900/70 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-ink-400">
        {count}
      </span>
    </div>
  );
}

function ListerAudit({
  lister,
  currency,
  following,
  onFollowingChange,
  remind,
  onRemind,
  onClose,
}: {
  lister: string;
  currency: Currency;
  following: boolean;
  onFollowingChange: (v: boolean) => void;
  remind: boolean;
  onRemind: () => void;
  onClose: () => void;
}) {
  const persona = useMemo(
    () => PERSONAS.find((p) => p.username === lister) ?? PERSONAS[0],
    [lister]
  );
  /** The star is LOCAL here on purpose. The token drawer writes to
   *  useLocalFavorites, which is keyed by MINT — putting collection slugs in
   *  it would mix two id spaces in one store. Same control, same glyph,
   *  same states; its own keyring. */
  const [watched, setWatched] = useState<Set<string>>(new Set());
  const toggleWatch = (k: string) =>
    setWatched((w) => {
      const next = new Set(w);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  /** THE WHOLE BOOK, not just the NFTs. The token drawer's σ seat audits
   *  everything its subject owns, and so does this: token positions, NFT
   *  positions, diamond positions and the liquid leg. The hero's split line
   *  sums these, so the sections and the headline cannot disagree. */
  const book = useMemo(() => {
    const mine = 12;
    const mineUsd = mine * c.floorUsd;
    const nfts = [
      { slug: c.slug, name: c.name, items: mine, usd: mineUsd, chg: c.floor1dPct, isThis: true, art: c.items_[0] },
      { slug: "paper", name: "Paper Hands", items: 6, usd: 6 * 92.63, chg: 11.3, isThis: false, art: c.items_[3] },
      { slug: "golden", name: "Golden Hour", items: 3, usd: 3 * 32.31, chg: -20.8, isThis: false, art: c.items_[7] },
      { slug: "cue", name: "Cue Cards", items: 41, usd: 41 * 0.61, chg: -6.8, isThis: false, art: c.items_[11] },
    ];
    const tokens = [
      { mint: "si", ticker: "SI", name: "Super Iguana", balance: "1.42M", usd: 5_841.2, chg: 23.2 },
      { mint: "bonk", ticker: "BONK", name: "Bonk", balance: "318M", usd: 3_204.66, chg: -2.1 },
      { mint: "wif", ticker: "WIF", name: "dogwifhat", balance: "742", usd: 1_480.9, chg: 8.4 },
      { mint: "giga", ticker: "GIGA", name: "Gigachad", balance: "96.4K", usd: 779.36, chg: -5.3 },
    ];
    const diamonds = [
      { id: "d1", tier: "Gold", label: "Gold Diamond", usd: 1_240, rgb: "237,215,154" },
      { id: "d2", tier: "Blue", label: "Blue Diamond", usd: 480, rgb: "79,127,191" },
      { id: "d3", tier: "Green", label: "Green Diamond", usd: 96, rgb: "74,222,128" },
    ];
    const nftUsd = nfts.reduce((s2, o) => s2 + o.usd, 0);
    const tokensUsd = tokens.reduce((s2, o) => s2 + o.usd, 0);
    const diamondsUsd = diamonds.reduce((s2, o) => s2 + o.usd, 0);
    const liquidUsd = 4_820.44;
    return {
      mine,
      nfts,
      tokens,
      diamonds,
      nftUsd,
      tokensUsd,
      diamondsUsd,
      liquidUsd,
      total: nftUsd + tokensUsd + diamondsUsd + liquidUsd,
      supplyPct: (mine / c.items) * 100,
    };
  }, []);

  // The hero's performance line — the same derived 24h move the token
  // drawer prints beside its sparkline.
  const perfSeries = useMemo(() => DEMO_FLOOR.slice(-24).map((p) => p.priceUsd), []);
  const perfPct =
    perfSeries[0] > 0
      ? ((perfSeries[perfSeries.length - 1] - perfSeries[0]) / perfSeries[0]) * 100
      : null;

  const listed = c.items_.slice(0, 4);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Hero — the lister, the figure, the performance line. */}
      <div className="shrink-0 px-3.5 pb-2.5 pt-3">
        <div className="flex items-center gap-2.5">
          <span className="relative block h-10 w-10 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700">
            {persona.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={persona.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-[14px] font-black text-ink-300">
                {persona.username[0]?.toUpperCase()}
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14px] font-extrabold text-white">
                {persona.displayName}
              </span>
              {persona.badges.length > 0 && <BadgeRow badges={persona.badges} size={14} />}
            </div>
            <div className="truncate text-[11.5px] font-bold text-ink-400">
              <span className="text-amber-300">@{persona.username}</span>
              {" · "}
              listed this {c.name}
            </div>
          </div>
          <span className="shrink-0 rounded-md border border-ink-700 bg-ink-900/70 px-2 py-1 text-[11px] font-extrabold tabular-nums text-green-300">
            holds {book.supplyPct.toFixed(2)}% of {c.name}
          </span>
          <button
            type="button"
            onClick={onRemind}
            aria-pressed={remind}
            aria-label={remind ? "Reminders on — tap to turn off" : "Remind me about this lister"}
            title={remind ? "Reminders on" : "Remind me"}
            className={cn(
              "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors",
              remind
                ? "border-green-300 bg-green-400/20 text-green-300"
                : "border-ink-700 bg-ink-900/60 text-ink-300 hover:bg-white/10 hover:text-white"
            )}
          >
            <Bell size={14} fill={remind ? "currentColor" : "none"} />
          </button>
          <button type="button" onClick={onClose} aria-label="Close" className={SEMI_CTRL}>
            <X size={13} />
          </button>
        </div>

        <div className="mt-2.5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-ink-500">
              Total holdings
            </div>
            <div className="mt-1 text-[30px] font-extrabold leading-none tabular-nums text-white">
              {money(book.total, currency)}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums text-ink-400">
              {/* Same rule as the sections: the modal's asset type leads. */}
              <span>NFTs {money(book.nftUsd, currency)}</span>
              <span className="text-ink-700">·</span>
              <span>tokens {money(book.tokensUsd, currency)}</span>
              <span className="text-ink-700">·</span>
              <span>diamonds {money(book.diamondsUsd, currency)}</span>
              <span className="text-ink-700">·</span>
              <span>liquid {money(book.liquidUsd, currency)}</span>
            </div>
          </div>
          <div className="flex w-[150px] shrink-0 flex-col items-end">
            <TokenAreaSparkline points={perfSeries} height={60} className="h-[44px] w-full" />
            {perfPct != null && (
              <span
                className={cn(
                  "mt-0.5 text-[11px] font-extrabold tabular-nums",
                  perfPct >= 0 ? "text-green-300" : "text-rose-300"
                )}
                style={{ textShadow: perfPct >= 0 ? AU_GREEN_GLOW : AU_ROSE_GLOW }}
              >
                {perfPct >= 0 ? "+" : ""}
                {perfPct.toFixed(1)}% 24h
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Sections — scroll as a list. */}
      <div className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 pb-3" style={{ scrollbarWidth: "none" }}>
        {/* 1 · HOLDINGS — THE MODAL'S OWN ASSET TYPE LEADS (founder
               2026-10-08). This drawer opens inside an NFT modal, so NFT
               positions are the first thing under the hero and tokens are a
               scroll away; the token modal's copy of this drawer leads with
               its token holdings for the same reason. The reader arrived
               asking about one asset class — the section they came for
               should not be the one they have to hunt for.

               The collection being traded sits in a lit row, the way the
               token drawer lights the holding that IS the token you opened. */}
        <section>
          <AuSectionLabel count={book.nfts.length}>Holdings</AuSectionLabel>
          <div className={cn("mt-1.5", AU_CARD)}>
            {book.nfts.map((h) => {
              const up = h.chg >= 0;
              return (
                <div key={h.slug} className={cn(AU_ROW, h.isThis && "bg-green-500/[0.05]")}>
                  <WatchStar k={h.slug} label={h.name} watched={watched} onToggle={toggleWatch} />
                  <span className={AU_ART}>
                    <NftTile nft={h.art} size={44} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">{h.name}</span>
                    <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                      {h.items} items
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                      {money(h.usd, currency)}
                    </span>
                    <span
                      className={cn("mt-0.5 block font-mono text-[12px] font-extrabold tabular-nums", up ? "text-green-300" : "text-rose-300")}
                      style={{ textShadow: up ? AU_GREEN_GLOW : AU_ROSE_GLOW }}
                    >
                      {up ? "+" : ""}
                      {h.chg.toFixed(1)}%
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* 2 · TOKENS — below the fold, same row shape as above: star,
               44px ringed art, 15px name, the balance line, then the mono
               value with its glowing 24h. */}
        <section>
          <AuSectionLabel count={book.tokens.length}>Tokens</AuSectionLabel>
          <div className={cn("mt-1.5", AU_CARD)}>
            {book.tokens.map((t) => {
              const up = t.chg >= 0;
              return (
                <div key={t.mint} className={AU_ROW}>
                  <WatchStar k={t.mint} label={`$${t.ticker}`} watched={watched} onToggle={toggleWatch} />
                  <span className={AU_ART}>
                    <span className="flex h-full w-full items-center justify-center text-[14px] font-black text-ink-300">
                      {t.ticker.slice(0, 1)}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">{t.name}</span>
                    <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                      {t.balance} ${t.ticker}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                      {money(t.usd, currency)}
                    </span>
                    <span
                      className={cn("mt-0.5 block font-mono text-[12px] font-extrabold tabular-nums", up ? "text-green-300" : "text-rose-300")}
                      style={{ textShadow: up ? AU_GREEN_GLOW : AU_ROSE_GLOW }}
                    >
                      {up ? "+" : ""}
                      {t.chg.toFixed(1)}%
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3 · DIAMONDS — the token drawer renders its diamonds in a
               two-column grid of cards rather than rows, so this does too. */}
        <section>
          <AuSectionLabel count={book.diamonds.length}>Diamonds</AuSectionLabel>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {book.diamonds.map((d) => (
              <div
                key={d.id}
                className="overflow-hidden rounded-xl border p-2.5"
                style={{ borderColor: `rgba(${d.rgb},0.45)`, background: `rgba(${d.rgb},0.08)` }}
              >
                <span
                  className="grid h-9 w-9 place-items-center rounded-[6px]"
                  style={{ background: `rgba(${d.rgb},0.18)` }}
                  aria-hidden
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill={`rgb(${d.rgb})`}>
                    <path d="M12 2 22 12 12 22 2 12z" />
                  </svg>
                </span>
                <span className="mt-2 block truncate text-[12.5px] font-extrabold text-white">{d.label}</span>
                <span className="mt-0.5 block font-mono text-[13px] font-extrabold tabular-nums" style={{ color: `rgb(${d.rgb})` }}>
                  {money(d.usd, currency)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 4 · LISTED — what this account has up for sale right now. */}
        <section>
          <AuSectionLabel count={listed.length}>Listed</AuSectionLabel>
          <div className={cn("mt-1.5", AU_CARD)}>
            {listed.map((n) => (
              <div key={n.id} className={AU_ROW}>
                <WatchStar k={n.id} label={`#${n.num}`} watched={watched} onToggle={toggleWatch} />
                <span className={AU_ART}>
                  <NftTile nft={n} size={44} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">
                    {c.name} #{n.num}
                  </span>
                  <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                    #{n.rank.toLocaleString()} rarity
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                    {money(n.priceUsd, currency)}
                  </span>
                  <span className="mt-0.5 block font-mono text-[12px] font-bold tabular-nums text-ink-400">listed</span>
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 5 · ACCOUNT. */}
        <section>
          <AuSectionLabel count={4}>Account</AuSectionLabel>
          <div className={cn("mt-1.5", AU_CARD)}>
            {[
              ["Wallet", money(book.liquidUsd, currency)],
              ["Tokens", money(book.tokensUsd, currency)],
              ["Followers", persona.followers.toLocaleString()],
              ["Diamonds", persona.points.toLocaleString()],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="text-[12.5px] font-bold text-ink-400">{k}</span>
                <span className="font-mono text-[14px] font-extrabold tabular-nums text-white">{v}</span>
              </div>
            ))}
          </div>
        </section>

        <button
          type="button"
          onClick={() => onFollowingChange(!following)}
          className={cn(
            "h-9 w-full rounded-lg text-[12.5px] font-extrabold transition active:scale-[0.98]",
            following
              ? "border border-green-300 bg-green-400/20 text-green-300"
              : "bg-green-500 text-black hover:bg-green-400"
          )}
        >
          {following ? "Following" : `Follow @${persona.username}`}
        </button>
      </div>
    </div>
  );
}

/* ── The view ────────────────────────────────────────────────────── */

export function DockNftSemiView({
  nft,
  lister = "tobimakes",
  sigmaLaunched = true,
  currency = "USD",
  onExpand,
  onClose,
}: {
  nft: DemoNft;
  /** The @handle that listed this item — the seller we are promoting. */
  lister?: string;
  /** Did this collection launch on Sigma? See the variants note up top. */
  sigmaLaunched?: boolean;
  currency?: Currency;
  onExpand: () => void;
  onClose?: () => void;
}) {
  const [following, setFollowing] = useState(false);
  const [remind, setRemind] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [holdersOpen, setHoldersOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  // The ticket is two different jobs. BUY takes the listing at its price;
  // OFFER proposes one, which is a price the user chooses, normally under
  // the floor. Shipping one drawer for both is what put "Buy for $35.11" —
  // the floor — behind a button that says Make offer.
  const [ticket, setTicket] = useState<"buy" | "offer" | null>(null);
  const ticketOpen = ticket !== null;
  const [offerUsd, setOfferUsd] = useState(() => (c.floorUsd * 0.95).toFixed(2));
  const [offerDuration, setOfferDuration] = useState<string>(DEFAULT_OFFER_DURATION);
  const [armed, setArmed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [bubble, setBubble] = useState<BubbleTab>("audit");
  const boltRef = useRef<HTMLButtonElement | null>(null);
  const listerPersona = useMemo(
    () => PERSONAS.find((p) => p.username === lister) ?? PERSONAS[0],
    [lister]
  );

  const closeAll = () => {
    setChatOpen(false);
    setHoldersOpen(false);
    setAuditOpen(false);
    setTicket(null);
  };

  /** The collection's own backend chat — the Telegram-style room every
   *  creator gets on signup. Same component the token modal's chat drawer
   *  mounts (CreatorChatBody), branching to the creator's frat wall when
   *  they have one and the collection's comments room when they do not.
   *  `n-<slug>` is this collection's key: NOT the token-gated `c-<mint>`
   *  community room, which is a different door with a server-side gate. */
  const chatSubject = useMemo(
    () => ({
      creatorHandle: c.creator,
      creatorAvatarUrl: null,
      commentsRoomKey: `n-${c.slug}`,
      commentsRoomName: `${c.name} chat`,
      sheetTitle: c.name,
    }),
    []
  );

  /** THE HOLDERS ARE SIGMA USERS (founder 2026-10-08), not bare addresses:
   *  square profile picture, @handle, and whatever badges they actually
   *  carry — affiliate, Δ, verification — through BadgeRow, the app's single
   *  render path for badges. Drawn from PERSONAS, the same mock identity set
   *  every other demo surface reads, so a holder here is the same person
   *  they are on their profile.
   *
   *  De-duped and ranked DESCENDING: RoomLeaderboardPanel keys rows by
   *  handle, and a leaderboard that is not sorted by the number it ranks is
   *  worse than no leaderboard. */
  const holders = useMemo(
    () =>
      PERSONAS.slice(0, 10)
        .map((p, i) => ({
          persona: p,
          items: 4 + ((i * 13) % 47),
        }))
        .sort((a, b) => b.items - a.items),
    []
  );

  const holderRows = useMemo<RoomLeaderRow[]>(
    () =>
      holders.map((h) => ({
        handle: h.persona.username,
        displayName: h.persona.displayName,
        avatarUrl: h.persona.avatarUrl,
        nameSuffix: h.persona.badges.length ? <BadgeRow badges={h.persona.badges} size={12} /> : undefined,
        value: String(h.items),
        valueSub: "items held",
      })),
    [holders]
  );

  /** THE TITLE LIVES ON THE BANNER NOW (founder 2026-10-08).
   *
   *  It used to sit in the stagger band, where the column is ~250px wide
   *  between the 96px avatar and the Follow button — so "Netizens #6008"
   *  truncated, the rank chip crowded it, and the meta line underneath
   *  repeated the collection name a third time. Three lines of real estate
   *  saying one thing twice.
   *
   *  Raised onto the art it has the banner's full width and does not
   *  truncate. What stays below is what was missing: the number ONCE, and
   *  the lister with their badges. */
  const bannerTitle = (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 left-[118px] z-10">
      <h1
        className="m-0 truncate text-[20px] font-extrabold leading-tight tracking-[-0.01em] text-white"
        style={{ textShadow: "0 2px 14px rgba(0,0,0,.7)" }}
      >
        {c.name} #{nft.num}
      </h1>
    </div>
  );

  /** The band under the banner, in eyeline order (founder 2026-10-08):
   *  the LISTER leads — they are the thing a buyer acts on, and the seller
   *  we are promoting — and the number sits on the line beneath. The
   *  collection name is absent from both: it is in the title directly
   *  above. */
  const identity = (
    <>
      <span className="shrink-0 text-[12.5px] font-bold text-ink-400">Listed by</span>
      <span className="truncate text-[14px] font-extrabold text-white">@{lister}</span>
      {listerPersona.badges.length > 0 && (
        <BadgeRow badges={listerPersona.badges} size={13} max={3} />
      )}
    </>
  );

  return (
    <div
      className="relative flex h-full min-h-0 flex-col gap-1.5 py-1.5"
      data-testid="dock-nft-semi"
      data-variant={sigmaLaunched ? "sigma" : "aggregated"}
    >
      {sigmaLaunched ? (
        // ── SIGMA-LAUNCHED — the full identity: collection banner, the NFT
        //    staggered half over its bottom edge where the token's profile
        //    picture sits, and the LISTER with Follow beside it.
        <SemiBannerHeader
          bannerUrl={null}
          bannerIsVideo={false}
          bannerOverlay={
            <>
              <CollectionBannerArt />
              {/* Scrim only where the title sits, so the art keeps its top
                  two-thirds and the type still reads over it. */}
              <div
                className="absolute inset-x-0 bottom-0 h-1/2"
                style={{ background: "linear-gradient(180deg,rgba(14,16,14,0) 0%,rgba(14,16,14,.55) 100%)" }}
              />
              {bannerTitle}
            </>
          }
          onShare={() => setNotice("Share link copied")}
          shareLabel={`Share ${c.name} #${nft.num}`}
          onExpand={onExpand}
          onClose={onClose}
          isLive={false}
          liveLabel=""
          onLive={() => {}}
          avatar={<NftTile nft={nft} size={96} />}
          title={identity}
          meta={
            <span className="truncate tabular-nums text-ink-300">
              #{nft.rank.toLocaleString()}
            </span>
          }
          // Alerts bell LEFT of Follow, the token header's own order and the
          // token header's own bell component.
          right={
            <>
              <SemiReminderBell
                remind={remind}
                onToggle={() => setRemind((r) => !r)}
                testid="dock-nft-header-bell"
                subject={`@${lister}`}
              />
              <NftFollowButton handle={lister} following={following} onChange={setFollowing} />
            </>
          }
        />
      ) : (
        // ── AGGREGATED — indexed from another marketplace. No banner, no
        //    stagger, no Follow: the seller is an address, not an account.
        <div className="shrink-0 px-2">
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-ink-800 p-2.5">
            <NftTile nft={nft} size={52} />
            <div className="min-w-0 flex-1">
              <h1 className="m-0 flex min-w-0 items-center gap-2 text-[15px] font-bold leading-tight text-white">
                {c.name} #{nft.num}
              </h1>
              <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px] font-extrabold leading-tight">
                <span className="shrink-0 tabular-nums text-ink-300">#{nft.rank.toLocaleString()}</span>
                <span className="shrink-0 text-ink-500">·</span>
                <span className="shrink-0 truncate text-ink-500">Aggregated listing</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <ExpandButton onExpand={onExpand} />
              {onClose && (
                <button type="button" onClick={onClose} aria-label="Close" title="Close" className={SEMI_CTRL}>
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* NO STATS BLOCK HERE. It printed price / last sold / top offer /
             holders / floor / 1D floor — every one of which the audit window
             below repeats — so the modal stated the same six numbers twice,
             a few pixels apart. Removed (founder 2026-10-08); the audit
             window is the single source for them, and the NFT's own price
             still leads the band under it. */}

      {/* ── The switchable window, the token's strip + fixed 151px box ── */}
      <SemiTabStrip
        tabs={BUBBLE_TABS}
        active={bubble}
        onChange={setBubble}
        right={
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-500">
            {c.chain}
          </span>
        }
      >
        <div className="no-scrollbar h-full overflow-y-auto" style={{ scrollbarWidth: "none" }}>
          {bubble === "audit" ? (
            <>
              <BubbleRow k="Floor price" v={money(c.floorUsd, currency)} />
              <BubbleRow
                k="1D floor"
                v={`${c.floor1dPct > 0 ? "+" : ""}${c.floor1dPct.toFixed(1)}%`}
                tone={c.floor1dPct >= 0 ? "up" : "down"}
              />
              <BubbleRow k="Top offer" v={money(c.topOfferUsd, currency)} />
              <BubbleRow k="Creator fee" v={`${c.royaltyPct}%`} />
              <BubbleRow k="Standard" v={c.standard} />
            </>
          ) : bubble === "holders" ? (
            <>
              {holders.slice(0, 6).map((h, i) => (
                <div key={h.persona.id} className="flex items-center gap-2.5 px-3 py-[5px] text-[11.5px]">
                  <span className="w-3.5 shrink-0 tabular-nums text-ink-500">{i + 1}</span>
                  {/* Square profile picture — the house <Avatar>, Sigma's
                      signature shape (there is no circular avatar). */}
                  <Avatar src={h.persona.avatarUrl} alt={h.persona.displayName} size={22} />
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate font-bold text-white">@{h.persona.username}</span>
                    {h.persona.badges.length > 0 && (
                      <BadgeRow badges={h.persona.badges} size={11} max={2} />
                    )}
                  </span>
                  <span className="shrink-0 tabular-nums text-ink-300">{h.items} items</span>
                </div>
              ))}
            </>
          ) : (
            <>
              <BubbleRow k="Creator" v={`@${c.creator}`} />
              <BubbleRow k="Chain" v={c.chain} />
              <BubbleRow k="Standard" v={c.standard} />
              <BubbleRow k="Created" v={c.created} />
              <BubbleRow k="Items" v={c.items.toLocaleString()} />
              <BubbleRow k="Owners" v={`${c.owners.toLocaleString()} (${c.ownersPct}%)`} />
              <BubbleRow k="Creator fee" v={`${c.royaltyPct}%`} />
              <BubbleRow k="Website" v={c.website} />
              <div className="px-3 pb-2 pt-1 text-[11px] leading-relaxed text-ink-400">{c.about}</div>
            </>
          )}
        </div>
      </SemiTabStrip>

      {/* ── Band ──────────────────────────────────────────────────────
             The listing state was a grey sentence; at band scale it read as
             a leftover caption. It is a STATE CHIP now — a dot that is the
             state, the word beside it, and the live price under it — which
             is the vocabulary the rest of this modal already speaks. */}
      <SemiBand
        left={
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className={cn(
                "relative flex h-2 w-2 shrink-0",
                nft.listed && "animate-pulse"
              )}
            >
              <span
                className={cn(
                  "relative inline-flex h-2 w-2 rounded-full",
                  nft.listed ? "bg-green-400" : "bg-ink-600"
                )}
              />
            </span>
            <span className="min-w-0 leading-tight">
              <span
                className={cn(
                  "block truncate text-[10px] font-extrabold uppercase tracking-wider",
                  nft.listed ? "text-green-300" : "text-ink-500"
                )}
              >
                {nft.listed ? "Listed now" : "Not listed"}
              </span>
              <span className="block truncate text-[13px] font-extrabold tabular-nums text-white">
                {money(nft.priceUsd, currency)}
              </span>
            </span>
          </span>
        }
        right={
          <>
            <button
              type="button"
              onClick={() => {
                closeAll();
                setTicket("offer");
              }}
              className="inline-flex h-8 items-center rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.97]"
            >
              Make offer
            </button>
            <button
              type="button"
              onClick={() => {
                closeAll();
                setTicket("buy");
              }}
              className="inline-flex h-8 items-center rounded-lg bg-green-400 px-4 text-[12px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.97]"
            >
              Buy now
            </button>
          </>
        }
      />

      {/* ── Chart box + the drawers that pop up over it ───────────── */}
      <SemiChartBox>
        <NftFloorChart currency={currency} />

        {/* CHAT — the collection's own backend room, mounted through the
            SAME CreatorChatBody the token modal's chat drawer uses. Header
            is that drawer's header: identity left, Follow, ✕. */}
        <SemiDrawer open={chatOpen} testid="dock-nft-chat-drawer">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800/60 px-3 py-2">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-extrabold text-white">{c.name}</div>
              <div className="truncate text-[10.5px] font-bold text-ink-400">Community chat</div>
            </div>
            <NftFollowButton handle={c.creator} following={following} onChange={setFollowing} />
            <button type="button" onClick={() => setChatOpen(false)} aria-label="Close" className={SEMI_CTRL}>
              <X size={13} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <CreatorChatBody subject={chatSubject} />
          </div>
        </SemiDrawer>

        {/* HOLDERS — the app's own leaderboard component, not a lookalike:
            RoomLeaderboardPanel is what the token modal, the live rooms and
            the frats all render, so the rows match by construction. */}
        <SemiDrawer open={holdersOpen} testid="dock-nft-holders-drawer">
          <RoomLeaderboardPanel
            title="Top holders"
            subtitle={`${c.name} · ${c.owners.toLocaleString()} owners`}
            rows={holderRows}
            onClose={() => setHoldersOpen(false)}
          />
        </SemiDrawer>

        {/* σ — the LISTER'S AUDIT. A drawer like the other three, not a tab
            flip: the token modal's σ seat slides this up, and so does this. */}
        <SemiDrawer open={auditOpen} testid="dock-nft-audit-drawer">
          <ListerAudit
            lister={lister}
            currency={currency}
            following={following}
            onFollowingChange={setFollowing}
            remind={remind}
            onRemind={() => setRemind((r) => !r)}
            onClose={() => setAuditOpen(false)}
          />
        </SemiDrawer>

        {/* TICKET — the $ seat, in whichever of its two jobs was asked for. */}
        <SemiDrawer open={ticketOpen} testid="dock-nft-ticket-drawer" z={35}>
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
            <span className="text-[12px] font-extrabold text-white">
              {ticket === "offer" ? "Make offer" : "Buy"} · {c.name} #{nft.num}
            </span>
            <button type="button" onClick={() => setTicket(null)} aria-label="Close" className={SEMI_CTRL}>
              <X size={13} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
            <div className="flex items-center gap-3 rounded-xl border border-white/10 p-2.5">
              <NftTile nft={nft} size={44} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-bold text-white">{c.name} #{nft.num}</div>
                <div className="truncate text-[11px] text-ink-400">Listed by @{lister}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-500">
                  {ticket === "offer" ? "Floor" : "Price"}
                </div>
                <div className="text-[14px] font-extrabold tabular-nums text-white">
                  {money(ticket === "offer" ? c.floorUsd : nft.priceUsd, currency)}
                </div>
              </div>
            </div>

            {ticket === "offer" ? (
              <>
                {/* AN OFFER IS A PRICE THE USER PROPOSES. It opens just under
                    the floor — never at it, which would be a buy — and the
                    floor stays on screen as the thing being bid against.
                    Funded in the WRAPPED token: the seller accepts this
                    later, and a native coin cannot sit behind an allowance. */}
                <label className="block">
                  <span className="mb-1.5 flex items-baseline justify-between text-[11px] font-bold text-ink-400">
                    Your offer
                    <span className="tabular-nums text-ink-500">Floor {money(c.floorUsd, currency)}</span>
                  </span>
                  <span className="flex h-10 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
                    <input
                      inputMode="decimal"
                      value={offerUsd}
                      onChange={(e) => setOfferUsd(e.target.value.replace(/[^\d.]/g, ""))}
                      aria-label="Your offer"
                      className="min-w-0 flex-1 bg-transparent text-[15px] font-extrabold tabular-nums text-white focus:outline-none"
                    />
                  </span>
                  {(() => {
                    const n = Number(offerUsd) || 0;
                    const pct = ((n - c.floorUsd) / c.floorUsd) * 100;
                    return (
                      <span
                        className={cn(
                          "mt-1.5 block text-[10.5px] font-bold tabular-nums",
                          pct < 0 ? "text-ink-400" : "text-amber-300"
                        )}
                      >
                        {pct < 0
                          ? `${Math.abs(pct).toFixed(1)}% below floor`
                          : `${pct.toFixed(1)}% above floor — buying outright costs ${money(nft.priceUsd, currency)}`}
                      </span>
                    );
                  })()}
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-[11px] font-bold text-ink-400">Duration</span>
                  <select
                    value={offerDuration}
                    onChange={(e) => setOfferDuration(e.target.value)}
                    className="h-9 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] font-bold text-white focus:outline-none"
                  >
                    {OFFER_DURATIONS.map((d) => (
                      <option key={d.label} value={d.label}>{d.label}</option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={!(Number(offerUsd) > 0)}
                  className="mt-auto h-10 shrink-0 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98] disabled:opacity-40"
                >
                  Sign offer · {money(Number(offerUsd) || 0, currency)}
                </button>
              </>
            ) : (
              <>
                <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[11.5px]">
                  {[
                    ["Creator fee", `${c.royaltyPct}%`],
                    ["Chain", c.chain],
                    ["Standard", c.standard],
                  ].map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-ink-500">{k}</dt>
                      <dd className="m-0 text-right font-semibold text-white">{v}</dd>
                    </div>
                  ))}
                </dl>
                <button
                  type="button"
                  className="mt-auto h-10 shrink-0 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98]"
                >
                  Buy for {money(nft.priceUsd, currency)}
                </button>
              </>
            )}
          </div>
        </SemiDrawer>
      </SemiChartBox>

      <SemiBoltNotice notice={notice} />

      {/* Click outside an open drawer closes it — the token modal's own
          catcher, same z-[25] band below the drawers and the footer. */}
      <SemiOutsideCatcher open={chatOpen || holdersOpen || auditOpen || ticketOpen} onClose={closeAll} />

      {/* ── The five-seat footer, the token modal's exact component ──
             chat · Holders · Σ quick buy · σ metrics · $ ticket.

             THE Σ STARTS AS Σ. LiveActionBar hands the centre seat to the
             bolt the moment `bolt` is non-null, so passing a bolt object
             unconditionally — which this did — rendered the ⚡ before the
             first tap and threw away tap one. Gated on `armed` now, exactly
             as the token does it: Σ is the resting face, tap one arms and
             swaps it to ⚡, tap two fires. */}
      <SemiActionBar
        onChat={() => {
          const next = !chatOpen;
          closeAll();
          setChatOpen(next);
        }}
        onHolders={() => {
          const next = !holdersOpen;
          closeAll();
          setHoldersOpen(next);
        }}
        holdersActive={holdersOpen}
        holdersLabel="Top holders"
        onArm={() => setArmed(true)}
        onSigma={() => {
          const next = !auditOpen;
          closeAll();
          setAuditOpen(next);
        }}
        sigmaActive={auditOpen}
        sigmaLabel={`@${lister}'s holdings`}
        onDollar={() => {
          const next = ticketOpen ? null : ("buy" as const);
          closeAll();
          setTicket(next);
        }}
        dollarLabel="Open ticket"
        bolt={
          armed
            ? {
                ticker: `#${nft.num}`,
                armed: true,
                amountUsd: nft.priceUsd,
                mode: "buy" as const,
                busy: false,
              }
            : null
        }
        onBolt={
          armed
            ? () => {
                setArmed(false);
                setNotice("Quick buy is a design mount — nothing charged");
              }
            : undefined
        }
        boltRef={boltRef}
      />
    </div>
  );
}
