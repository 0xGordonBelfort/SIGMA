"use client";

// TrendingCueRail — a slim, always-on "what's hot" strip pinned to the top
// of the Sigma Terminal (every board tab). The cue cards are small and
// auto-scroll in a slow, seamless forever-loop marquee; hovering pauses the
// loop and expands a richer mini-modal (bigger art + MC / 24h% / Vol /
// holders) for the token under the cursor. Clicking opens the EXISTING
// detail modal via the parent's onOpen.
//
// The marquee track holds the trending set twice and translates from 0 to
// -50%, so the seam is invisible. The wrapper clips horizontally
// (overflow-x-clip) while leaving the vertical axis visible, so the
// hover modal can drop below the strip without being scroll-clipped.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import {
  BarChart3,
  Bot,
  Coins,
  Flame,
  Globe,
  Layers,
  Rocket,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { badgeChainFrom, resolveTokenBadges } from "@/lib/launchpad/badges";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { TrendingRailCard } from "./TrendingRailCard";
import { seedDiamonds, seedHearts } from "./EngagementCounters";
import { type TerminalEntry } from "./terminalData";
import { rankEntriesByTrending } from "@/lib/terminal/trendingScore";
import {
  useTerminalColumns,
  type TerminalColumns,
} from "@/lib/terminal/useTerminalColumns";

/* ── Top-rail categories ───────────────────────────────────────────
 * The top "what's hot" strip can swap its CONTENT (not its layout)
 * between several signals, chosen via the dropdown next to the search
 * bar. Each category supplies its own ranking, label, icon and accent
 * colour so the strip re-themes to read as that signal. The bottom
 * "Top Communities" rail is unaffected. */
export type TrendingCategory =
  | "trending"
  | "sigma"
  | "gainers"
  | "volume"
  | "golden"
  | "bigred"
  | "agent"
  | "nfts"
  | "presale"
  | "thesis"
  | "communities";

interface TrendingCategoryMeta {
  id: TrendingCategory;
  label: string;
  icon: LucideIcon;
  /** Tailwind class fragments — written out in full so the JIT keeps
   *  them. `text`/`border`/`bg` theme the section header tile; `badge`
   *  themes the hover-modal rank pill. */
  accent: { text: string; border: string; bg: string; badge: string };
}

export const TRENDING_CATEGORIES: TrendingCategoryMeta[] = [
  {
    // "Trending Now" — tokens trending across ALL DEXs. Blue world/multi-DEX
    // identity (same blue globe the DEX table uses for external tokens).
    id: "trending",
    label: "Trending Now",
    icon: Globe,
    accent: {
      text: "text-sky-300",
      border: "border-sky-400/50",
      bg: "bg-sky-400/10",
      badge: "bg-sky-400",
    },
  },
  {
    // "Trending Sigma" — tokens trending on Sigma via our own algorithm. The
    // rail header special-cases this id to render the clean Σ badge.
    id: "sigma",
    label: "Trending Sigma",
    icon: Flame, // not rendered — sigma uses the Σ badge in the header
    accent: {
      text: "text-green-300",
      border: "border-green-400/50",
      bg: "bg-green-400/10",
      badge: "bg-green-400",
    },
  },
  {
    id: "gainers",
    label: "Top Gainers",
    icon: TrendingUp,
    accent: {
      text: "text-green-300",
      border: "border-green-400/50",
      bg: "bg-green-400/10",
      badge: "bg-green-400",
    },
  },
  {
    id: "volume",
    label: "Top Volume",
    icon: BarChart3,
    accent: {
      text: "text-sky-300",
      border: "border-sky-400/50",
      bg: "bg-sky-400/10",
      badge: "bg-sky-400",
    },
  },
  {
    // Gold — the merged Holders + Golden Hour contract (spec §1.2). The id
    // stays "golden" because it is a URL/query value on the Terminal; the
    // label and glyph follow the badge system (Coins, gold-toned — the
    // AlarmClock said "timer" where the product says "reflections").
    id: "golden",
    label: "Gold",
    icon: Coins,
    accent: {
      text: "text-amber-300",
      border: "border-amber-400/50",
      bg: "bg-amber-400/10",
      badge: "bg-amber-400",
    },
  },
  {
    id: "bigred",
    // Big Red — the contract's buyback feature. Icon matches the one used
    // on the Q cards / create-token modal (Target).
    label: "Big Red",
    icon: Target,
    accent: {
      text: "text-rose-300",
      border: "border-rose-400/50",
      bg: "bg-rose-400/10",
      badge: "bg-rose-400",
    },
  },
  {
    id: "agent",
    // Tokenized Agent contract feature — Bot icon, matching the Q cards /
    // create-token modal. Green accent so the icon reads green.
    label: "Agent Tokens",
    icon: Bot,
    accent: {
      text: "text-green-300",
      border: "border-green-400/50",
      bg: "bg-green-400/10",
      badge: "bg-green-400",
    },
  },
  {
    // "Trending NFTs" — the marketplace signal. Sigma's NFT collections are
    // reached through the TOKEN pegged to them, so this rail is the same
    // token cue card as every other category, filtered to the pegged set
    // (founder 2026-10-07). It is the Collections tab's DEFAULT side of the
    // alternator; DEX Trending stays anchored as the other.
    id: "nfts",
    label: "Trending NFTs",
    icon: Layers, // the app's collection glyph — MarketplaceCreateMenu's too
    // SIGMA GREEN, not the fuchsia this shipped with (founder 2026-10-08):
    // the marketplace reads as part of the app, and the app is green.
    accent: {
      text: "text-green-300",
      border: "border-green-400/50",
      bg: "bg-green-400/10",
      badge: "bg-green-400",
    },
  },
  ...(PRESALES_SURFACED
    ? [
        {
          id: "presale" as const,
          label: "Pre-Sales",
          icon: Rocket,
          accent: {
            text: "text-blue-300",
            border: "border-blue-400/50",
            bg: "bg-blue-400/10",
            badge: "bg-blue-400",
          },
        },
      ]
    : []),
  {
    // Predictions — a separate (non-token) surface; selecting it jumps to the
    // Predictions tab (handled by the dropdown's onChange in the parent).
    id: "thesis",
    label: "Thesis Markets",
    icon: Sparkles,
    accent: {
      text: "text-violet-300",
      border: "border-violet-400/50",
      bg: "bg-violet-400/10",
      badge: "bg-violet-400",
    },
  },
  {
    // Top Communities — biggest communities by holders + creator followers.
    // Now lives here in the dropdown (the bottom rail became Dex Boost).
    id: "communities",
    label: "Top Communities",
    icon: Users,
    accent: {
      text: "text-emerald-300",
      border: "border-emerald-400/50",
      bg: "bg-emerald-400/10",
      badge: "bg-emerald-400",
    },
  },
];

const CATEGORY_BY_ID: Record<TrendingCategory, TrendingCategoryMeta> =
  Object.fromEntries(TRENDING_CATEGORIES.map((c) => [c.id, c])) as Record<
    TrendingCategory,
    TrendingCategoryMeta
  >;

/** Momentum score blending 24h volume with positive price action — the
 *  default "what's hot right now" order, also used to rank the
 *  feature-filtered categories (Gold / Big Red / Agent) so the
 *  hottest opted-in tokens surface first. */
/** The entry's resolved badges — the same call every card surface makes. */
function entryBadges(e: TerminalEntry) {
  return resolveTokenBadges({
    ...e.features,
    chain: badgeChainFrom(e.launch.chain),
  });
}

function momentum(e: TerminalEntry): number {
  return (
    e.launch.volumeUsd24h *
    (1 + Math.max(0, e.launch.change24h) / 100) *
    (e.bucket === "new" ? 1.15 : 1)
  );
}

/** Sigma's native trending signal — distinct from raw multi-DEX volume.
 *  Weights community traction (the holder base) alongside momentum (log-scaled
 *  so neither dominates) so platform-loved tokens lead, with a small fresh-
 *  launch boost. This is where a real on-platform algorithm (engagement /
 *  diamonds / buy-pressure) would plug in. */
function sigmaScore(e: TerminalEntry): number {
  const community = Math.log10((e.launch.holders ?? 0) + 10) * 2;
  const mo = Math.log10(momentum(e) + 1);
  return community + mo + (e.bucket === "new" ? 0.4 : 0);
}

/** Resolve the top-rail entry list for a category. Pure over the columns
 *  it's given, so it works identically on mock or live data. `demo` is the
 *  viewer's demo switch — the Trending Score's seeded signals need it.
 *
 *  Exported for the phone homepage's banner carousel (feed/home/
 *  TrendingBanners), which shows the SAME ranked ten as wide banners: one
 *  ranking, two shapes, so the two can never disagree about what is hot. */
export function computeRail(
  cols: TerminalColumns,
  category: TrendingCategory,
  demo: boolean,
  presaleEntries: TerminalEntry[] = []
): TerminalEntry[] {
  const all = [...cols.new, ...cols.mid, ...cols.graduated];
  switch (category) {
    case "sigma":
      // Trending on Sigma — our own community-weighted algorithm.
      return [...all]
        .sort((a, b) => sigmaScore(b) - sigmaScore(a))
        .slice(0, 10);
    case "gainers":
      return all
        .filter((e) => e.launch.change24h > 0)
        .sort((a, b) => b.launch.change24h - a.launch.change24h)
        .slice(0, 10);
    case "volume":
      return [...all]
        .sort((a, b) => b.launch.volumeUsd24h - a.launch.volumeUsd24h)
        .slice(0, 10);
    // The contract categories read the ONE badge resolver, not the raw
    // booleans: the "golden" rail is every launch whose locked split pays
    // HOLDERS a share (`split.holdersBps > 0` — through Gold, the one holders
    // destination; a legacy Gold row reads as the whole leg to holders and
    // qualifies too), and a legacy row carrying nothing is PLAIN — `contract`
    // null, no glyph, so it is in none of these rails — by the same rule
    // everywhere (spec §6.1, T4).
    case "golden":
      return all
        .filter((e) => (entryBadges(e).split?.holdersBps ?? 0) > 0)
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "bigred":
      return all
        .filter((e) => entryBadges(e).contract === "bigRed")
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "agent":
      // Tokenized-Agent contract feature — same filter as the Q cards.
      return all
        .filter((e) => entryBadges(e).agent)
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "nfts":
      // Tokens pegged to an NFT collection, hottest first. The peg is not in
      // the launch data model yet — `features.nftPegged` is optional and only
      // the fixtures derive one (terminalData.ts), so on live data this ranks
      // empty and the alternator simply parks on DEX Trending, which is the
      // honest answer until the peg ships.
      return all
        .filter((e) => e.features.nftPegged === true)
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "presale":
      // Tokens currently in pre-sale — supplied by the parent (a separate
      // dataset from the lifecycle board columns). Populates the carousel
      // WITHOUT navigating away from the DEX / Quick Trade board.
      return [...presaleEntries]
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "communities":
      // Biggest communities — holders + creator followers (the old Top
      // Communities ranking, now surfaced here since the bottom rail became
      // the Dex Boost leaderboard).
      return [...all]
        .sort(
          (a, b) =>
            b.launch.holders +
            b.creatorFollowers * 1.5 -
            (a.launch.holders + a.creatorFollowers * 1.5)
        )
        .slice(0, 10);
    case "thesis":
      // Thesis markets aren't token cue cards — selecting this in the dropdown
      // jumps to the Predictions tab (handled by the parent's onChange), so
      // the rail itself renders nothing for this signal.
      return [];
    case "trending":
    default:
      // "Trending Now" uses the dedicated Pump.fun-style Trending Score
      // (recent volume + unique buyers + buy pressure + acceleration +
      // newness). Every other category above keeps its own simpler logic.
      // A single `now` ages all tokens against the same clock tick.
      return rankEntriesByTrending(
        all,
        demo,
        undefined,
        undefined,
        Date.now()
      ).slice(0, 10);
  }
}

export function TrendingCueRail({
  onOpen,
  category = "trending",
  presaleEntries = [],
  active = true,
  onLoopComplete,
  columns: columnsOverride,
}: {
  onOpen: (entry: TerminalEntry) => void;
  /** Which signal the top rail surfaces. Driven by the dropdown next to
   *  the search bar; defaults to the original Trending Now momentum. */
  category?: TrendingCategory;
  /** Pre-sale tokens (as board entries) — surfaced when the "Pre-Sales"
   *  category is picked. Kept separate from the lifecycle board columns. */
  presaleEntries?: TerminalEntry[];
  /** When false (the alternating rail slot hides this rail behind Dex
   *  Boost) the marquee animation is removed entirely — not just paused —
   *  so re-activating restarts a FULL rotation from the loop seam.
   *  Defaults to true so standalone mounts behave exactly as before. */
  active?: boolean;
  /** Fires each time the marquee finishes one full rotation (one
   *  `animationiteration` of the infinite keyframe loop). The alternating
   *  rail slot uses it to hand the line over to the Dex Boost rail. */
  onLoopComplete?: () => void;
  /** Optional host-supplied board columns. Non-Terminal mounts (Profile, For
   *  You, Communities) pass DEMO_MODE fixtures through here so the carousel
   *  can be design-iterated WITHOUT flipping the Terminal's own data source —
   *  NEXT_PUBLIC_TERMINAL_DATA_SOURCE stays an independent, safe-by-default
   *  opt-in (see lib/terminal/source.ts). Absent → the live/mock board feed
   *  exactly as before. */
  columns?: TerminalColumns;
}) {
  // The board feed still runs (one shared hook per mount); an override simply
  // wins for this rail, so the Terminal's behaviour is untouched. The rail
  // opts in to the last-good-board seed (useTerminalColumns' lastLiveBoard):
  // it is remounted on every Terminal tab and inside the Creators hub, and
  // without the seed each mount painted an empty strip that grew a round
  // trip later and pushed the page down. The rail has no outage signal of its
  // own for a seed to hide, and a seed whose first read fails is dropped.
  const { columns: feedColumns } = useTerminalColumns("trending", {
    seedFromLastGood: true,
  });
  const columns = columnsOverride ?? feedColumns;
  // The viewer's demo switch, read once: the trending rank's seeded signals
  // and the ◆/♥ seeds below only run with it on.
  const demo = useDemoMode();
  const meta = CATEGORY_BY_ID[category] ?? CATEGORY_BY_ID.trending;
  // Memoized so re-renders from engagement taps don't re-rank (the
  // trending score ages against Date.now() — recomputing per render
  // could reshuffle the marquee mid-loop).
  const entries = useMemo(
    () => computeRail(columns, category, demo, presaleEntries),
    [columns, category, demo, presaleEntries]
  );
  // ◆/♥ engagement for the rail cards — the SAME seedHearts/seedDiamonds
  // the trading modal + cue grids use (◆0/♥0 with the viewer's demo switch
  // off), lifted here so one tap updates both marquee copies of a token.
  // Rides the DiamondRewards bus with the 1h sigma:heart:<mint> cooldown.
  const baselines = useMemo(
    () =>
      entries.map((e) => ({
        id: e.launch.mint,
        hearts: seedHearts(e.launch.mint, demo),
        diamonds: seedDiamonds(e.launch.mint, demo),
      })),
    [entries, demo]
  );
  const engagement = useCardEngagement(baselines);
  if (entries.length === 0) return null;

  // Doubled so the marquee can translate -50% and loop seamlessly.
  const loop = [...entries, ...entries];

  return (
    <div className="relative z-30 shrink-0 pt-1.5 pb-1">
      <style>{`
        @keyframes sigma-cue-marquee {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
      `}</style>

      <div
        className={cn(
          "flex items-center gap-2 mb-1.5 px-1 text-[13px] font-black uppercase tracking-wider",
          meta.accent.text
        )}
      >
        {/* Icon sits inside a rounded-square bordered tile so the
            section header reads as a deliberate, branded label. It
            re-themes per category (colour + glyph) to read as that
            signal. "Trending Sigma" uses the clean Σ badge instead. */}
        {category === "sigma" ? (
          <SigmaBadge size={20} title="Trending Sigma" />
        ) : (
          <span
            className={cn(
              "inline-flex h-5 w-5 items-center justify-center rounded-md border",
              meta.accent.border,
              meta.accent.bg,
              meta.accent.text
            )}
          >
            <meta.icon size={12} />
          </span>
        )}
        {meta.label}
      </div>

      {/* Marquee viewport — clips X, leaves Y visible so the hover modal
          can spill downward over the board. */}
      <div className="group/marquee relative overflow-x-clip overflow-y-visible">
        <div
          className="flex w-max gap-2 group-hover/marquee:[animation-play-state:paused]"
          // Longhands, NOT the `animation` shorthand: the shorthand would pin
          // `animation-play-state: running` at inline priority and silently
          // defeat the class-based pause-on-hover above.
          style={
            active
              ? {
                  animationName: "sigma-cue-marquee",
                  animationDuration: "48s",
                  animationTimingFunction: "linear",
                  animationIterationCount: "infinite",
                }
              : undefined
          }
          onAnimationIteration={(e) => {
            // Card-level animations (the pulsing LIVE dot) bubble their own
            // iterations up here — only the marquee loop counts as a rotation.
            if (e.animationName === "sigma-cue-marquee") onLoopComplete?.();
          }}
        >
          {loop.map((entry, i) => {
            const { launch } = entry;
            const rank = (i % entries.length) + 1;
            return (
              // Large rectangular graphic card (pump.fun-trending shape in
              // the Sigma ink language). Resting: rank + LIVE chip + $TICKER
              // + green-glow MC; hover reveals 24h / volume / holders. Same
              // click-through + marquee mechanics as the old pill; the old
              // CueHoverBubble mini-modal is superseded by the on-card
              // hover reveal (the art is already large).
              <TrendingRailCard
                key={`${launch.mint}-${i}`}
                entry={entry}
                rank={rank}
                onOpen={onOpen}
                rankClass={meta.accent.text}
                hearts={engagement.heartsOf(launch.mint, seedHearts(launch.mint, demo))}
                hearted={engagement.isHearted(launch.mint)}
                onHeart={engagement.onHeart}
                onStar={engagement.onStar}
              />
            );
          })}
        </div>
      </div>
      {engagement.toastPortal}
    </div>
  );
}
