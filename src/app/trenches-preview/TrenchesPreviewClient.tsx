"use client";

// Client shell for /trenches-preview — mounts the COMPLETE REAL Sigma
// Terminal (LaunchpadPageLayout) with the Trenches (multidex) tab active
// and a deterministic 14-token dataset injected into the quick-trade
// board via the layout's boardColumnsOverride seam. Everything around
// the cards is the real chrome: wordmark, nav tabs, search, trending cue
// rail (env-mock sourced on this review server), DEX boost rail, column
// toolbars, bottom utility bar. TerminalTokenRow is untouched — this
// page exists to inspect the CURRENT quick-trade card design in full
// context.
//
// The dataset covers the states the card renders: fresh launches
// (minutes old), mid-curve risers, graduated majors, mixed up/down 24h
// moves, LIVE video + voice flags, real-image AND emoji art, varied
// mcap/volume/holders. All derived metrics (5m vol, insiders, top-10
// split, dev wallet, features, sparkline) come from the board's own
// terminalEntryFromLaunch() so every field the card consumes is
// populated exactly the way the real data layer populates it.
//
// Sessionless notes: clicking a card runs the layout's real openToken
// (router.push to /launchpad?token=… — auth-gated, bounces to /login
// without a cookie); Fast Buy runs the layout's real handleFastBuy,
// which console-stubs here (no program env on this review server).

import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { seedDexBoostsForPreview } from "@/lib/launchpad/useDexBoosts";
import { cn } from "@/lib/utils";
import { LaunchpadPageLayout } from "@/components/launchpad/LaunchpadPageLayout";
import {
  terminalEntryFromLaunch,
  type TerminalBucket,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { LeftSidebar } from "@/components/nav/LeftSidebar";
import {
  TerminalModeProvider,
  useTerminalMode,
} from "@/components/nav/TerminalModeContext";
import { QuoteComposeProvider } from "@/components/post/QuoteComposeContext";
import { RightRailOverrideProvider } from "@/components/nav/RightRailOverrideContext";
import { DockColumn, RightRailSlot } from "@/components/nav/AppShell";
import { DockUxProvider } from "@/components/dock/DockUxContext";
import {
  LiveRoomProvider,
  LiveRoomHost,
} from "@/components/liveroom/LiveRoomController";
import { MaxShellOrb } from "@/components/max/MaxShellOrb";
import { TwoToneTheme } from "@/components/chrome/TwoToneTheme";
import {
  ShellTopBar,
  TopBarProvider,
} from "@/components/chrome/TopBarContext";
import { PREVIEW_COMMUNITIES } from "@/app/preview/communitiesFixture";
import type { CreatorsHub } from "@/lib/communities/creatorsHub";

// The Creators tab is the communities hub (founder 2026-11-23). This review
// route feeds it the /preview fixture directory, the same way it feeds the
// board fixture columns — module-level, so the hub prop keeps one identity.
const PREVIEW_CREATORS_HUB: CreatorsHub = {
  ok: true,
  communities: PREVIEW_COMMUNITIES,
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Real, public token graphics already used by dev-DB rows — two cards
// carry images so the art box is reviewed in both modes (img + emoji).
const IMG_A =
  "https://sigmastudios.s3.us-east-2.amazonaws.com/avatars/cmotgil5s01umsxd10c6y2w4x/1778035803309.jpeg";
const IMG_B =
  "https://sigmastudios.s3.us-east-2.amazonaws.com/avatars/cmohmfwo80000k25wvsqidt2i/1777368497730.jpeg";

interface MockSpec {
  mint: string; // base58-looking, ends in "sigma" like production mints
  ticker: string;
  name: string;
  emoji: string;
  creator: string;
  bucket: TerminalBucket;
  mc: number;
  chg: number;
  volMult: number; // 24h volume as a fraction of mcap
  holders: number;
  ageMs: number;
  imageUrl?: string;
  isLive?: boolean;
  liveMode?: "video" | "audio";
  /** Round 16: explicit launch-contract / pair flags so every corner-icon
   *  variant (one launch icon + optional USDC marker) is reviewable —
   *  pins the flags the fixture launch object carries (terminalEntryFromLaunch
   *  reads real flags and never hashes them; `gold` replaces the retired
   *  standalone Golden Hour card). */
  features?: Partial<TerminalEntry["features"]>;
}

const SPECS: MockSpec[] = [
  // ── NEW — minutes old, small caps, violent moves ──────────────────
  // Round 16: `features` pins the launch-contract/pair flags so every
  // corner-icon variant is on the board — each launch type solo, each
  // launch type + USDC, USDC-only, a destination beside the orthogonal agent
  // flag, and none. ONE kind per row (2026-10-11): the chain and both write
  // routes refuse two destinations, so a review fixture carrying two would
  // rehearse a launch that cannot exist. The all-false rows (RATIO, VIBES,
  // DOGE2) are legacy PLAIN rows and wear no contract glyph; NAP and PEPE2
  // carry the founder's worked split (10 / 20 / 20 of the 50-bps leg) and
  // wear the Split glyph every new launch wears.
  { mint: "9tYeUvHkQm4RfXw2AJcLbN8sDpGz5uEiK3oWsigma", ticker: "YEET",   name: "Yeet Protocol",   emoji: "🚀", creator: "yeetlord",   bucket: "new", mc: 84_000,  chg: 312.5,  volMult: 1.4,  holders: 320,    ageMs: 4.5 * MIN, features: { gold: true, bigRed: false, tokenizedAgent: false, pairUsdc: false } },
  { mint: "4kPmT7RfW2aJcYbN8sLdHqGz5uEiK9oXA1vQsigma", ticker: "GLIZZY", name: "Glizzy World",    emoji: "🌭", creator: "glizzygang", bucket: "new", mc: 156_000, chg: 91.7,   volMult: 0.9,  holders: 610,    ageMs: 26.4 * MIN, isLive: true, liveMode: "video", features: { gold: false, bigRed: true, tokenizedAgent: false, pairUsdc: false } },
  { mint: "7wQx3vKmT9RfB2aJcYbN4sLdHqGz8uEiK5oAsigma", ticker: "FOMO",   name: "Pure FOMO",       emoji: "🌋", creator: "fomofuel",   bucket: "new", mc: 310_000, chg: 228.4,  volMult: 1.1,  holders: 1_150,  ageMs: 73.2 * MIN, features: { gold: false, bigRed: false, tokenizedAgent: true, pairUsdc: false } },
  { mint: "2aJcYbN8sLdHqGz5uEiK4oXA1vQx9kPmT7Rsigma",  ticker: "NAP",    name: "Power Nap",       emoji: "😴", creator: "sleepycap",  bucket: "new", mc: 21_000,  chg: -42.1,  volMult: 0.6,  holders: 84,     ageMs: 11.6 * MIN, features: { gold: false, bigRed: false, tokenizedAgent: false, teamBps: 10, devBps: 20, holdersBps: 20, pairUsdc: false } },
  { mint: "8sLdHqGz5uEiK4oXA1vQx9kPmT7RfW2aJcYsigma",  ticker: "RATIO",  name: "Ratio King",      emoji: "⚖️", creator: "ratiokid",   bucket: "new", mc: 45_000,  chg: 12.9,   volMult: 0.8,  holders: 205,    ageMs: 48.8 * MIN, features: { gold: false, bigRed: false, tokenizedAgent: false, pairUsdc: false } },
  // ── RISING (mid curve) — hours old, momentum names ────────────────
  { mint: "5uEiK4oXA1vQx9kPmT7RfW2aJcYbN8sLdHqsigma",  ticker: "SNIPE",  name: "Snipe City",      emoji: "🎯", creator: "snipecity",  bucket: "mid", mc: 6_400_000, chg: 88.3,  volMult: 0.7, holders: 8_400,  ageMs: 7.2 * HOUR, imageUrl: IMG_A, isLive: true, liveMode: "video", features: { gold: true, bigRed: false, tokenizedAgent: false, pairUsdc: true } },
  { mint: "3vQx9kPmT7RfW2aJcYbN8sLdHqGz5uEiK4osigma",  ticker: "DRIP",   name: "Drip God",        emoji: "💧", creator: "dripgod",    bucket: "mid", mc: 1_400_000, chg: 156.9, volMult: 1.2, holders: 3_900,  ageMs: 4.8 * HOUR, isLive: true, liveMode: "audio", features: { gold: false, bigRed: true, tokenizedAgent: false, pairUsdc: true } },
  { mint: "6oXA1vQx9kPmT7RfW2aJcYbN8sLdHqGz5uEsigma",  ticker: "TURBO",  name: "Turbo Turtle",    emoji: "🐢", creator: "turboshell", bucket: "mid", mc: 9_800_000, chg: 5.2,   volMult: 0.4, holders: 12_600, ageMs: 26.1 * HOUR, features: { gold: false, bigRed: false, tokenizedAgent: true, pairUsdc: true } },
  { mint: "1vQx9kPmT7RfW2aJcYbN8sLdHqGz5uEiK4oXsigma", ticker: "VIBES",  name: "Good Vibes Only", emoji: "🌴", creator: "vibecheck",  bucket: "mid", mc: 2_100_000, chg: -12.6, volMult: 0.5, holders: 5_200,  ageMs: 13.4 * HOUR, features: { gold: false, bigRed: false, tokenizedAgent: false, pairUsdc: true } },
  { mint: "0kPmT7RfW2aJcYbN8sLdHqGz5uEiK4oXA1vQsigma", ticker: "OWL",    name: "Night Owl",       emoji: "🦉", creator: "nightowl",   bucket: "mid", mc: 3_700_000, chg: -31.4, volMult: 0.6, holders: 6_800,  ageMs: 19.7 * HOUR, features: { gold: false, bigRed: true, tokenizedAgent: true, pairUsdc: false } },
  // ── GRADUATED — days old, majors, calmer moves ────────────────────
  { mint: "eW2aJcYbN8sLdHqGz5uEiK4oXA1vQx9kPmT7sigma", ticker: "MOG",    name: "Mog Supreme",      emoji: "😹", creator: "mogsupreme", bucket: "graduated", mc: 1_200_000_000, chg: 47.1,  volMult: 0.25, holders: 214_000, ageMs: 18 * DAY, imageUrl: IMG_B, isLive: true, liveMode: "video", features: { gold: false, bigRed: true, tokenizedAgent: false, pairUsdc: false } },
  { mint: "cYbN8sLdHqGz5uEiK4oXA1vQx9kPmT7RfW2asigma", ticker: "PEPE2",  name: "Pepe Reborn",      emoji: "🐸", creator: "pepereborn", bucket: "graduated", mc: 340_000_000,   chg: 12.4,  volMult: 0.18, holders: 96_000,  ageMs: 9 * DAY, features: { gold: false, bigRed: false, tokenizedAgent: false, teamBps: 10, devBps: 20, holdersBps: 20, pairUsdc: true } },
  { mint: "bN8sLdHqGz5uEiK4oXA1vQx9kPmT7RfW2aJcsigma", ticker: "DOGE2",  name: "Doge Millennium",  emoji: "🐕", creator: "dogemill",   bucket: "graduated", mc: 87_000_000,    chg: -6.8,  volMult: 0.12, holders: 41_000,  ageMs: 13 * DAY, features: { gold: false, bigRed: false, tokenizedAgent: false, pairUsdc: false } },
  { mint: "dHqGz5uEiK4oXA1vQx9kPmT7RfW2aJcYbN8ssigma", ticker: "LUNA9",  name: "Luna Nine",        emoji: "🌙", creator: "lunanine",   bucket: "graduated", mc: 41_000_000,    chg: -18.2, volMult: 0.09, holders: 28_500,  ageMs: 20 * DAY, features: { gold: true, bigRed: false, tokenizedAgent: false, pairUsdc: true } },
];

function specToLaunch(s: MockSpec, now: number): FakeSigmaLaunch {
  return {
    mint: s.mint,
    ticker: s.ticker,
    name: s.name,
    emoji: s.emoji,
    imageUrl: s.imageUrl ?? null,
    tagline: `${s.name} — deterministic review token.`,
    creator: s.creator,
    kind: "fair",
    phase: s.bucket === "graduated" ? "graduated" : "live",
    priceUsd: Math.max(0.000004, s.mc / 1_000_000_000),
    change24h: s.chg,
    marketCapUsd: s.mc,
    volumeUsd24h: Math.round(s.mc * s.volMult),
    holders: s.holders,
    raisedSol: null,
    graduationSol: 85, // Solana GRADUATION_SOL_THRESHOLD; 116 was never either chain's figure
    chartSeries: [],
    launchedAt: new Date(now - s.ageMs).toISOString(),
    socials: { twitter: `https://twitter.com/${s.creator}` },
    isLive: s.isLive,
    liveMode: s.liveMode,
  };
}

export function TrenchesPreviewClient({
  fairLaunches,
  presales,
  predictionMarkets,
}: {
  fairLaunches: FakeSigmaLaunch[];
  presales: FakeSigmaLaunch[];
  predictionMarkets: LivePredictionCardData[];
}) {
  // One timestamp per mount so ages are stable within a render pass.
  const [now] = useState(() => Date.now());

  // Round 21: PREVIEW-ONLY boost seeding — with the fake seeded base gone
  // from useDexBoosts, a fresh browser has an empty leaderboard/carousel.
  // Seed ~9 plausible purchased entries ONCE (only when the store is
  // empty; production routes never call this seam).
  useEffect(() => {
    seedDexBoostsForPreview();
  }, []);

  const columns = useMemo(() => {
    const cols: Record<TerminalBucket, TerminalEntry[]> = {
      new: [],
      mid: [],
      graduated: [],
    };
    for (const s of SPECS) {
      // The board's own derivation layer — fills every metric the card
      // consumes (5m vol, trades, insiders, top-10 split, dev wallet,
      // features, sparkline) deterministically from the mint. `true`, not
      // DEMO_MODE: SPECS is this dev-only route's own fixture board, and the
      // flag is off in `next dev`, which would leave every metric unindexed.
      const entry = terminalEntryFromLaunch(specToLaunch(s, now), true, s.bucket);
      // Round 16: pin the launch-contract / pair flags per spec so every
      // corner-icon variant is on the board (the fold above defaults every
      // flag to false and leaves the split absent — a legacy PLAIN row, no
      // contract glyph — so a spec pins only what it wants to show).
      if (s.features) entry.features = { ...entry.features, ...s.features };
      cols[s.bucket].push(entry);
    }
    return cols;
  }, [now]);

  return (
    // The app shell normally mounts the DiamondRewards bus; the preview
    // mounts its own so the rows' heart-tap FX behave identically here.
    // TerminalModeProvider + QuoteComposeProvider mirror the (app) layout /
    // AppShell so the REAL LeftSidebar mounts verbatim (Swap mode re-skins
    // it blue exactly as in production).
    <DiamondRewardsProvider>
      <TerminalModeProvider>
        <RightRailOverrideProvider>
        <QuoteComposeProvider value={PREVIEW_QUOTE_COMPOSE}>
          {/* Round 9: route-scoped green-charcoal remap (the platform
              header kit's palette) — re-tints every ink-* surface on
              this preview, sidebar included, without touching frozen
              components. */}
          <TwoToneTheme />
          <PreviewShell>
            {/* LaunchpadPageLayout reads ?tab=/?token= via useSearchParams —
                Next requires a Suspense boundary around that in a page. */}
            <Suspense fallback={null}>
              <LaunchpadPageLayout
                fairLaunches={fairLaunches}
                presales={presales}
                thesisMarkets={predictionMarkets}
                initialTab="multidex"
                viewer={null}
                boardColumnsOverride={columns}
                forceDexScreener
                // Round 19: exercise the conveyor FLIP — a mock item
                // slides into the active cue grid every ~8–15s.
                simulateLiveInserts
                creatorsHubFixture={PREVIEW_CREATORS_HUB}
              />
            </Suspense>
          </PreviewShell>
        </QuoteComposeProvider>
        </RightRailOverrideProvider>
      </TerminalModeProvider>
    </DiamondRewardsProvider>
  );
}

// Composer no-op — the global CreatePostModal lives in AppShell; on this
// sessionless review server the sidebar's Create entries just do nothing.
const PREVIEW_QUOTE_COMPOSE = {
  openCompose: () => {},
  openQuoteModal: () => {},
};

/** AppShell's exact page geometry (nav + bordered main column) with the
 *  REAL frozen LeftSidebar mounted verbatim on demo identity — no design,
 *  spacing, icon, or behavior changes to the sidebar itself. Swap mode
 *  applies the same `liquidity-theme` re-skin AppShell applies. */
function PreviewShell({ children }: { children: ReactNode }) {
  const { liquidityMode } = useTerminalMode();
  return (
    <TopBarProvider>
    {/* Round 35 (item 4): the preview shell mirrors AppShell's dock stack —
        DockUxProvider + the (page-requested) DockColumn + the live-room
        controller — so the Terminal's cue tabs demo the in-dock semi-
        expanded views AND the Spaces→dock takeover on this sessionless
        server exactly like the authed shell. */}
    <DockUxProvider>
    <LiveRoomProvider>
      <div
        className={cn(
          "min-h-screen bg-ink-900 flex justify-center",
          liquidityMode && "liquidity-theme"
        )}
      >
        <LeftSidebar
          username="degen"
          displayName="Degen"
          avatarUrl={null}
          isAdmin={false}
          followersCount={0}
          followingCount={0}
          points={0}
          badges={[]}
          linkedAccounts={[]}
          embeddedWalletAddress={null}
          referralUrl={null}
        />
        {/* Mirrors AppShell's r28 right-of-sidebar column: the platform bar
            spans main + rail, and the r29 RightRailSlot (slide toggle +
            drawer) sits beside the main column so the Terminal's V2 right
            rail works on this preview exactly as on the authed shell. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <ShellTopBar fullBleed />
          <div className="flex min-w-0 flex-1">
            {/* No @container — same fixed-descendant trap as AppShell's main
                (see the note there). */}
            <main className="flex-1 min-w-0 w-full px-4 pb-6 lg:pt-4 lg:border-l lg:border-ink-700/60">
              {children}
            </main>
            {/* Round 35 (item 4): the page-requested dock column — null
                until the Terminal's cue tabs register via pageDock. */}
            <DockColumn />
            <RightRailSlot />
          </div>
        </div>

        {/* Round 33 (item 6): the shell-level Max orb travels to every
            page — this preview shell mirrors AppShell's mount. Round 35:
            with the dock providers above, it toggles the dock whenever
            the Terminal's cue tabs request the column (pageDock), and
            opens the Max AI modal everywhere else. */}
        <MaxShellOrb />

        {/* v2 live room host — lets the Spaces→dock takeover run on this
            sessionless preview (demo identity, mirroring AppShell). */}
        <LiveRoomHost
          currentUser={{
            id: "preview-user",
            username: "degen",
            displayName: "Degen",
            avatarUrl: null,
            badges: [],
          }}
        />
      </div>
    </LiveRoomProvider>
    </DockUxProvider>
    </TopBarProvider>
  );
}
