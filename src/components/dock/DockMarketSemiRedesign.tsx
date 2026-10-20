"use client";

// DockMarketSemiRedesign — the PREDICTION MARKET semi-expanded modal built on
// the LOCKED token design's shared blocks (semiShared.tsx — same banner +
// avatar header, same tab strip over the 151px bubble, same band, same chart
// box with the same four bottom drawers, same five-button footer).
//
// Founder 2026-08-22: "match the new token design as closely as possible …
// the only differences: Buy/Sell toggles → Yes/No, chart/metrics tailored to
// a binary market." Every difference below is exactly that and nothing else:
//
//   banner/avatar   the market's own art (it has no banner field: the art is
//                   the banner, object-cover), title = the question, age =
//                   createdAt, chip = category · closes-in, meta = #number ·
//                   @creator + badges. LIVE / bell / Follow / share / ⤢ / ✕ as
//                   on the token (creator = market.createdBy).
//   bubble tabs     Bets | Traders | Audit — /[slug]/activity, /[slug]/traders
//                   (the per-market leaderboard) and the market's own figures.
//   band            the YES-probability bar (the bonding bar's engine) · ⇄ ·
//                   YES / NO (the bolt's direction — YES=buy, NO=sell in the
//                   shared ⚡ store).
//   chart           PredictionPriceChart (the binary price line every market
//                   surface draws), in the token's chart box.
//   drawers         chat = LiveChatBody (the market pages' own chat),
//                   $ = InlineTrade (the REAL bet ticket: paper AMM POST
//                   /bet or the on-chain ParimutuelBetSheet), σ = the creator
//                   audit with the market as its subject, Users seat =
//                   the Frats leaderboard of this market's traders.
//   Σ bolt          arms / fires a quick bet at the ⚡ amount (USD via the live
//                   SOL/USD): POST /api/prediction-markets/bet for paper
//                   markets; on-chain markets hand off to the ticket; demo
//                   markets take a SAMPLE fill (labelled, nothing charged).
//
// Honesty: demo markets (id "demo-market-*") are the /open route's own
// DEMO_MODE cohort; their engagement/bets never hit the network (the same
// isLocalOnlySubject rule MarketEngagementRow applies). Every "—" below is a
// figure the payload does not carry, never a guess.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Heart, Megaphone, PictureInPicture2, Quote, Repeat2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { EngagementButton } from "@/components/prediction-markets/MarketEngagementRow";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import { demoRoomListeners } from "@/components/launchpad/liveSpaces";
// The viewer's demo switch (beta header toggle): every fixture in this file
// (the LIVE pill's demo halves, seeded traders / calls / thesis, stock faces,
// the audit stub's fixture fields) follows it.
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { fakeLaunchToTv2Token } from "@/components/launchpad/fakeLaunchToTv2Token";
import {
  tv2Ago,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import { RepostEntryMenu } from "@/components/launchpad/RepostEntryMenu";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import {
  RoomLeaderboardPanel,
  type RoomLeaderRow,
} from "@/components/chat/RoomLeaderboardPanel";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import {
  MarketChatBody,
  useCreatorFrat,
} from "@/components/prediction-markets/MarketChatAccess";
import { TRADER_NAMES } from "@/components/launchpad/TradingDataPanel";
import { HOLDER_NAMES } from "@/components/launchpad/HoldersList";
import { CalloutsList, type CalloutRow } from "@/components/launchpad/CalloutsList";
import {
  useParimutuelPlaceBet,
  useTraders,
  type TraderRow,
} from "@/components/prediction-markets/PredictionPageRightRail";
import { ParimutuelBetSheet } from "@/components/prediction-markets/ParimutuelBetSheet";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import {
  MotifArt,
  hueFor,
  motifFor,
  type DeckBetMark,
  type DeckMarket,
} from "@/components/liveroom/decks/DecksDrawer";
import type { AdMedia } from "@/components/launchpad/tradeViewV2/Tv2AdPanel";
import type {
  CardActivityPreview,
  LivePredictionCardData,
  LivePredictionCardOutcome,
} from "@/components/prediction-markets/LivePredictionCard";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  FastBuyCelebration,
  type BurstOrigin,
  type FastBuyFill,
} from "@/components/liveroom/money/SuperChatCelebration";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { postCallout } from "@/lib/launchpad/postCallout";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import {
  DOCK_FRAME_H,
  DockDevAudit,
  DockFitScale,
  DockFollowSubscribeButton,
  auditCompact,
  auditRng,
  outcomePct,
  useCreatorBadgesProbe,
  HandleBadges,
  useCreatorReminder,
  useDockFrameHeight,
} from "./DockSemiExpanded";
import {
  SEMI_CTRL,
  SEMI_PAIR_BTN,
  SEMI_TOGGLE_OFF,
  SEMI_TOGGLE_ON,
  SemiActionBar,
  SemiBand,
  SemiBannerHeader,
  SemiBoltNotice,
  SemiChartBox,
  BandCountdown,
  SemiCalloutDrawer,
  SemiDrawer,
  SemiOutsideCatcher,
  SemiReminderBell,
  SemiTabStrip,
} from "./semiShared";

type ReactionSource = ReturnType<typeof makeReactionSource>;

/** The live room's binary bet surface (DecksDrawer.MarketBetView — dual
 *  YES/NO probability lines, the tags riding the line ends, the timeframe
 *  cycle, bet marks, the creator strip). Dynamic, ssr:false — DecksDrawer is
 *  the room's heavy client bundle and sits behind ContentSlot, the same
 *  import discipline the token view keeps for ChartSurface. */
const DockMarketBetView = dynamic(
  () =>
    import("@/components/liveroom/decks/DecksDrawer").then((m) => ({
      default: m.MarketBetView,
    })),
  { ssr: false }
);

/** LivePredictionCardData → the room's DeckMarket (the σ drawer's own
 *  adapter, lifted): YES% from the Yes outcome, the YES series from the
 *  bundled chartSeries, closes-in in days, the author as creator. */
function marketToDeckMarket(m: LivePredictionCardData, outcomes: LivePredictionCardOutcome[]): DeckMarket {
  const yes = outcomes.find((o) => o.label.toUpperCase() === "YES") ?? outcomes[0];
  const yesPct = yes ? Math.round(Number(yes.currentPrice) * 100) : 50;
  const yesSeries = (m.chartSeries ?? []).find((s) => s.outcomeId === yes?.id);
  const series = yesSeries?.points?.length
    ? [...yesSeries.points.map((pt) => Math.round(Number(pt.price) * 100)), yesPct]
    : [yesPct, yesPct];
  const days = Math.max(
    0,
    Math.round((new Date(m.closesAt).getTime() - Date.now()) / 86_400_000)
  );
  return {
    id: m.id,
    question: m.question,
    category: m.category,
    yesPct,
    volumeUsd: Number(m.volumeUsdc) || 0,
    closesIn: days === 0 ? "today" : `${days}d`,
    series,
    creator: m.createdBy?.username ?? "creator",
  };
}

/* ── helpers ─────────────────────────────────────────────────────────── */


/** The band's countdown — big, green, bold, borderless: the cue cards' own
 *  7-seg LCD (SevenSegLCD, lit green + glow), HHH:MM:SS in TOTAL hours.
 *  Markets run at most 7 days (founder), so the hour field never exceeds
 *  168. The demo cohort's fixture close dates sit months out, so a demo
 *  market's clock is seeded inside the 7-day window (review realism —
 *  nothing real is clamped). "Closed" when the market has ended. */
/** The close the modal counts to: the market's own, except demo fixtures
 *  (whose closesAt sits months out) get a seeded close inside the 7-day
 *  cap — nothing real is clamped. ONE value, shared by the countdown and
 *  the bet surface's "Ends" readout so they can never disagree. */
function useEffectiveClose(closesAt: string, demoSeed: string | null): string {
  return useMemo(() => {
    if (!demoSeed) return closesAt;
    let h = 0;
    for (const ch of demoSeed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const hoursLeft = 4 + (h % 160); // 4h … 164h
    return new Date(Date.now() + hoursLeft * 3_600_000).toISOString();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closesAt, demoSeed]);
}

/** "2d 4h" · "18h 59m" · "42m" — the room's DeckMarket closesIn grammar. */
function fmtEndsIn(closesAt: string): string {
  const ms = new Date(closesAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "closed";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  return `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
}

function MarketCountdown({ closesAt }: { closesAt: string }) {
  // Now the SHARED BandCountdown (semiShared) — extracted so the pre-sale
  // band ticks the exact same clock (blue there, founder 2026-08-24).
  // Defaults reproduce this green render byte-for-byte.
  return (
    <BandCountdown
      closesAt={closesAt}
      ariaSubject="market"
      // Founder 2026-08-24: the pre-sale's tag grammar, in the green.
      suffix={
        <span
          className="ml-1.5 self-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-green-300"
          data-testid="dock-semi-market-ends-tag"
        >
          Market ends
        </span>
      }
      testid="dock-semi-market-countdown"
    />
  );
}

/** DockFollowSubscribeButton's toast slot takes a node; the house DOM toast
 *  takes text — flatten the simple cases. */
const toastNode = (node: React.ReactNode) => {
  if (typeof node === "string" || typeof node === "number") flashItemToast(String(node));
};

/** MarketEngagementRow's rule: demo / synthetic subjects never hit the
 *  engagement or bet routes — they toggle locally. Exported so hosts can
 *  apply the SAME rule to the banner ad slot (demo markets rotate the
 *  demo creatives; real markets get the plain plate — TradeViewV2's own
 *  discipline for TV2_DEMO_ADS). */
export const isLocalOnlyMarket = (m: LivePredictionCardData) =>
  m.id.startsWith("demo-market-") ||
  m.slug.startsWith("t-") ||
  m.slug.startsWith("sp-");

const usd = (v: number | string | null | undefined): string => {
  const n = typeof v === "string" ? Number.parseFloat(v) : v ?? NaN;
  return Number.isFinite(n) ? `$${auditCompact(n)}` : "—";
};

const titleCase = (h: string) =>
  h.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());

const yesNo = (outcomes: LivePredictionCardOutcome[]) => ({
  yes:
    outcomes.find((o) => o.label.toUpperCase() === "YES") ?? outcomes[0],
  no: outcomes.find((o) => o.label.toUpperCase() === "NO") ?? outcomes[1],
});

const priceOf = (o: LivePredictionCardOutcome | undefined): number | null => {
  const p = o ? Number.parseFloat(o.currentPrice) : NaN;
  return Number.isFinite(p) ? p : null;
};

/** The σ audit drawer reads a Tv2TokenData; a market has none — this is a
 *  stub whose launch has NO mint (so no holders / dev-% read ever fires) and
 *  whose creator is the market author. The drawer's `marketSubject` prop
 *  switches the token-specific copy off.
 *
 *  With the viewer's demo switch on, the fields the market does not override
 *  come from the first fixture launch (today's review look). Off, they are
 *  empty: no fixture socials, tagline, banner, art or chart series on a real
 *  market's drawer. */
const EMPTY_AUDIT_BASE: FakeSigmaLaunch = {
  mint: "",
  ticker: "",
  name: "",
  emoji: "",
  imageUrl: null,
  tagline: "",
  creator: "",
  kind: "fair",
  phase: "live",
  priceUsd: 0,
  change24h: 0,
  marketCapUsd: 0,
  volumeUsd24h: 0,
  holders: 0,
  raisedSol: null,
  graduationSol: 0,
  chartSeries: [],
  launchedAt: "",
};

function marketToAuditToken(market: LivePredictionCardData, demo: boolean): Tv2TokenData {
  const base = demo ? FAKE_SIGMA_LAUNCHES[0] : EMPTY_AUDIT_BASE;
  const handle = market.createdBy?.username ?? null;
  const stub: FakeSigmaLaunch = {
    ...base,
    mint: "",
    ticker: "",
    name: market.question,
    imageUrl: market.imageUrl ?? base.imageUrl,
    creator: handle ?? "",
    isLive: false,
    phase: "live",
    marketCapUsd: 0,
    priceUsd: 0,
    volumeUsd24h: 0,
    holders: 0,
  };
  const t = fakeLaunchToTv2Token(stub);
  return {
    ...t,
    creator: {
      ...t.creator,
      wallet: "",
      handle,
      displayName: market.createdBy?.displayName ?? null,
      avatarUrl: market.createdBy?.avatarUrl ?? null,
    },
  };
}

/** One engagement kind on one market: count + active + toggle, on the REAL
 *  /engagement route (GET on mount, POST to toggle); local-only subjects
 *  toggle in place. */
function useMarketEngagement(
  market: LivePredictionCardData,
  kind: "HEART" | "REPOST",
  initialCount: number
) {
  const local = isLocalOnlyMarket(market);
  const [count, setCount] = useState(initialCount);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCount(initialCount);
    setActive(false);
    if (local) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/prediction-markets/${encodeURIComponent(market.slug)}/engagement`
        );
        if (!res.ok) return;
        const j = (await res.json()) as {
          counts?: Record<string, number>;
          activeKinds?: string[];
        };
        if (cancelled) return;
        const key = kind === "HEART" ? "heartCount" : "repostCount";
        if (j.counts && typeof j.counts[key] === "number") setCount(j.counts[key]);
        setActive(!!j.activeKinds?.includes(kind));
      } catch {
        /* counts stay at the payload's */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [market.slug, kind, initialCount, local]);
  const toggle = useCallback(async (): Promise<boolean> => {
    if (busy) return active;
    const next = !active;
    setActive(next);
    setCount((c) => Math.max(0, c + (next ? 1 : -1)));
    if (local) return next;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/prediction-markets/${encodeURIComponent(market.slug)}/engagement`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind }),
        }
      );
      if (!res.ok) {
        setActive(!next);
        setCount((c) => Math.max(0, c + (next ? -1 : 1)));
        flashItemToast(
          res.status === 401
            ? `Sign in to ${kind === "HEART" ? "heart" : "repost"}.`
            : "Couldn't save that — try again."
        );
        return !next;
      }
      const j = (await res.json()) as {
        active: boolean;
        counts: Record<string, number>;
      };
      setActive(j.active);
      const key = kind === "HEART" ? "heartCount" : "repostCount";
      if (typeof j.counts?.[key] === "number") setCount(j.counts[key]);
      return j.active;
    } catch {
      setActive(!next);
      setCount((c) => Math.max(0, c + (next ? -1 : 1)));
      flashItemToast("Couldn't reach Sigma. Try again.");
      return !next;
    } finally {
      setBusy(false);
    }
  }, [active, busy, kind, local, market.slug]);
  return { count, active, toggle, busy };
}

type ActivityApiRow = {
  betId: string;
  createdAt: string;
  user: { userId: string; username: string; avatarUrl: string | null };
  outcomeId: string;
  outcomeLabel: string;
  side: "YES" | "NO";
  stakeUsdc: string;
  priceAtBet: string;
  shares: string;
};

/** The market's bet tape: /[slug]/activity, else the payload's bundled
 *  recentActivity (the /open route's newest 3 — and the demo cohort's). */
function useMarketActivity(market: LivePredictionCardData) {
  const [rows, setRows] = useState<CardActivityPreview[]>(
    market.recentActivity ?? []
  );
  useEffect(() => {
    setRows(market.recentActivity ?? []);
    if (isLocalOnlyMarket(market)) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/prediction-markets/${encodeURIComponent(market.slug)}/activity?limit=20`
        );
        if (!res.ok) return;
        const j = (await res.json()) as { activity?: ActivityApiRow[] };
        if (cancelled || !j.activity?.length) return;
        setRows(
          j.activity.map((r) => ({
            username: r.user.username,
            avatarUrl: r.user.avatarUrl,
            side: r.side,
            stakeUsdc: r.stakeUsdc,
            createdAt: r.createdAt,
          }))
        );
      } catch {
        /* keep the bundled rows */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [market]);
  return rows;
}

/* ── the modal ───────────────────────────────────────────────────────── */

export function DockMarketSemiRedesign({
  market,
  onExpand,
  onClose,
  ads = [],
}: {
  market: LivePredictionCardData;
  /** Accepted for host-contract parity but NEVER rendered: MODAL RULES
   *  (founder 2026-08-23) — Prediction Markets are semi-expanded ONLY, no
   *  fully expanded version exists for them. */
  onExpand?: () => void;
  onClose?: () => void;
  /** THE BANNER IS AN AD SLOT (founder 2026-08-22: for prediction markets
   *  the top banner is advertisement space, not a creator banner). The same
   *  AdMedia creatives Tv2AdPanel rotates (images dwell ~5.5s, videos
   *  autoplay muted and advance ~22s). Empty → the plain plate.
   *
   *  ⚠️ SECOND CONSUMER as of 2026-10-09: the TOKEN semi takes the same
   *  treatment for AGGREGATED pairs (founder: "ad banner labeling"), and it
   *  copied this recipe rather than inventing one — the prop, the rotation
   *  cadence, the bannerUrl/bannerIsVideo/bannerPoster mapping, the
   *  `relative` wrapper and the AD chip's chrome and offsets. If you change
   *  the cadence or the chip here, change it in DockTokenSemiRedesign's
   *  banner block too, or the two ad slots drift. */
  ads?: AdMedia[];
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const frameH = useDockFrameHeight(frameRef);
  const demo = useDemoMode();
  const isDemo = isLocalOnlyMarket(market);
  const effectiveCloses = useEffectiveClose(market.closesAt, isDemo && demo ? market.id : null);

  // The ad slot's rotation — AdCarousel's own cadence (images dwell 5.5s,
  // videos advance at 22s as the fallback to "ended").
  const [adIdx, setAdIdx] = useState(0);
  useEffect(() => setAdIdx(0), [ads]);
  const ad = ads[adIdx % Math.max(1, ads.length)] ?? null;
  useEffect(() => {
    if (!ad || ads.length <= 1) return;
    const ms = ad.type === "image" ? 5500 : 22000;
    const t = window.setTimeout(() => setAdIdx((i) => (i + 1) % ads.length), ms);
    return () => window.clearTimeout(t);
  }, [ad, ads.length]);

  // Local outcome copy so a bet's fresh prices render immediately (the
  // same merge MarketViewV2 / the old dock view perform).
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
    // Optimistic calls are THIS market's — never carried to the next
    // (the localOutcomes reset's own rule).
    setPostedCalls([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.id]);
  const { yes, no } = yesNo(localOutcomes);
  const yesPrice = priceOf(yes);
  // The room's DeckMarket view of this market (re-derived as prices move) +
  // the bolt's bets as the surface's marks.
  const deckMarket = useMemo(
    () => ({
      ...marketToDeckMarket(market, localOutcomes),
      // The bet surface's bottom-right "Ends" — the SAME close the countdown
      // runs to, in the room's grammar (founder: adjust the days readout).
      closesIn: fmtEndsIn(effectiveCloses),
    }),
    [market, localOutcomes, effectiveCloses]
  );
  const [betMarks, setBetMarks] = useState<DeckBetMark[]>([]);
  useEffect(() => setBetMarks([]), [market.id]);

  // Creator = the market author (the REAL createdBy from /open; null on
  // payloads that don't carry it — the header then shows no handle line).
  const c = useMemo(
    () => ({
      handle: market.createdBy?.username ?? null,
      displayName: market.createdBy?.displayName ?? null,
      avatarUrl: market.createdBy?.avatarUrl ?? null,
      wallet: "" as string,
    }),
    [market.createdBy]
  );
  const auditToken = useMemo(() => marketToAuditToken(market, demo), [market, demo]);
  // Chat branching (founder 2026-08-23): the creator's Frat when one exists
  // (join wall, subscriber paywall when gated), the market's comment room
  // otherwise — MarketChatAccess is the one truth, shared with the feed.
  const creatorFrat = useCreatorFrat(c.handle);
  const creatorBadges = useCreatorBadgesProbe(c.handle);
  const [following, setFollowing] = useState(false);
  const { remind, toggleRemind } = useCreatorReminder({
    handle: c.handle,
    following,
    fixture: creatorBadges?.fixture ?? false,
  });

  // ♥ / ⇄ on the REAL market engagement route.
  const heart = useMarketEngagement(market, "HEART", market.heartCount ?? 0);
  const repost = useMarketEngagement(market, "REPOST", market.repostCount ?? 0);
  const rewards = useDiamondRewards();
  const sessionDiamonds = rewards?.bonus ?? 0;
  const heartRef = useRef<HTMLSpanElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const onHeart = async () => {
    const on = await heart.toggle();
    const heartRect = heartRef.current?.getBoundingClientRect() ?? null;
    if (on && heartRect) {
      rewards?.rewardFromHeart({
        heartRect,
        diamondRect: diamondRef.current?.getBoundingClientRect() ?? null,
        creatorRect: null,
      });
    }
  };

  // LIVE pill: the creator's live room (real: useLiveRooms by handle; demo:
  // a live fixture creator with this handle). Same click as the token.
  const liveRoomCtl = useOptionalLiveRoom();
  const liveInfo = useLiveRooms(null, c.handle);
  const demoLive =
    demo &&
    c.handle != null &&
    FAKE_SIGMA_LAUNCHES.some((f) => f.isLive && f.creator === c.handle);
  const creatorIsLive =
    c.handle != null && liveRoomCtl != null && (liveInfo.creatorLive || demoLive);
  const joinCreatorSpace = useCallback(() => {
    if (!c.handle || !liveRoomCtl) return;
    liveRoomCtl.openRoom(liveInfo.creatorStreamId ?? `space-${c.handle}`, {
      surface: "dock",
      meta: {
        title: `@${c.handle}'s space`,
        hostName: c.displayName ?? c.handle,
        hostUsername: c.handle,
        hostAvatarUrl: c.avatarUrl ?? null,
        ...(liveInfo.totalListeners
          ? { listenerCount: liveInfo.totalListeners }
          : demo
            ? {
                listenerCount: demoRoomListeners(
                  market.id,
                  Number.parseFloat(market.volumeUsdc) || 0,
                  true
                ),
              }
            : {}),
      },
    });
  }, [c, liveRoomCtl, liveInfo, market.id, market.volumeUsdc, demo]);

  // Share — the market's deep link (the Predictions page reads ?market=).
  const shareMarket = useCallback(async () => {
    const url = `${window.location.origin}/prediction-markets?market=${encodeURIComponent(market.id)}`;
    const title = market.question;
    const text = `${market.question} — predict it on Sigma`;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title, text, url });
        return;
      }
    } catch (e) {
      if ((e as { name?: string } | null)?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      flashItemToast("Link copied");
    } catch {
      flashItemToast("Couldn't copy the link.");
    }
  }, [market.id, market.question]);

  // ⇄ menu: Repost = REPOST engagement · Quote Post = the inline quote
  // composer (QUOTE engagement with a caption) · React = the Clip Studio
  // reaction over the market's art.
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteText, setQuoteText] = useState("");
  const [quoteBusy, setQuoteBusy] = useState(false);
  // Quote Post keeps its own sub-drawer (QUOTE engagement); 📣 Call now
  // opens the SHARED SemiCalloutDrawer (founder 2026-08-23: one callout
  // drawer across all three semi modals) — POST /api/callouts subjectKind
  // MARKET, the real write path MarketEngagementRow uses, 6h cooldown
  // store included.
  const [calloutOpen, setCalloutOpen] = useState(false);
  const [callBusy, setCallBusy] = useState(false);
  const [postedCalls, setPostedCalls] = useState<MarketCallRow[]>([]);
  const [reactSource, setReactSource] = useState<ReactionSource | null>(null);
  // 📣 Call on this MARKET — optimistic row, real POST unless demo. The
  // thesis is optional (a bare call stands); fired by the shared drawer.
  const submitCall = async (caption: string) => {
    if (callBusy) return;
    const row: MarketCallRow = {
      id: `posted-${Date.now().toString(36)}`,
      username: "you",
      avatarUrl: null,
      side,
      priceCents: Math.round((priceOf(side === "YES" ? yes : no) ?? 0.5) * 100),
      stakeUsd: null,
      quote: caption,
      at: new Date().toISOString(),
    };
    if (isDemo) {
      setPostedCalls((prev) => [row, ...prev]);
      flashItemToast(`Called ${side} on this market (demo — nothing written).`);
      setCalloutOpen(false);
      return;
    }
    setCallBusy(true);
    try {
      const res = await postCallout({
        subjectKind: "MARKET",
        subjectId: market.id,
        subjectName: market.question,
        quote: caption,
        // Persist the side + its price so by-market reads render this
        // call with the same YES/NO + return-since grammar (2026-08-24).
        side,
        priceCents: row.priceCents >= 1 && row.priceCents <= 99 ? row.priceCents : undefined,
      });
      if (!res.ok) {
        const mins = Math.ceil(res.remainingMs / 60_000);
        flashItemToast(`On cooldown — call again in ${mins >= 60 ? `${Math.ceil(mins / 60)}h` : `${mins}m`}.`);
        return;
      }
      setPostedCalls((prev) => [row, ...prev]);
      flashItemToast(res.reward > 0 ? `Called ${side} · +${res.reward} ◆` : `Called ${side}`);
      setCalloutOpen(false);
    } catch {
      flashItemToast("Couldn't record that call — try again.");
    } finally {
      setCallBusy(false);
    }
  };
  const postQuote = async () => {
    const caption = quoteText.trim();
    if (!caption || quoteBusy) return;
    if (isDemo) {
      flashItemToast("Quote posted (demo market — nothing written).");
      setQuoteText("");
      setQuoteOpen(false);
      return;
    }
    setQuoteBusy(true);
    try {
      const res = await fetch(
        `/api/prediction-markets/${encodeURIComponent(market.slug)}/engagement`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "QUOTE", caption }),
        }
      );
      if (!res.ok) {
        flashItemToast(
          res.status === 401 ? "Sign in to quote post." : "Couldn't post that quote."
        );
        return;
      }
      flashItemToast("Quote posted");
      setQuoteText("");
      setQuoteOpen(false);
    } catch {
      flashItemToast("Couldn't reach Sigma. Try again.");
    } finally {
      setQuoteBusy(false);
    }
  };

  /* ── Drawers (mutually exclusive; the token's discipline) ─────────── */
  const [chatOpen, setChatOpen] = useState(false);
  const [chatEverOpen, setChatEverOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapEverOpen, setSwapEverOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEverOpen, setAuditEverOpen] = useState(false);
  const [tradersOpen, setTradersOpen] = useState(false);
  const [tradersEverOpen, setTradersEverOpen] = useState(false);
  const closeAll = useCallback(() => {
    setChatOpen(false);
    setSwapOpen(false);
    setAuditOpen(false);
    setTradersOpen(false);
    setQuoteOpen(false);
    setCalloutOpen(false);
  }, []);
  // ⚠️ Close the PEERS directly and functional-toggle ONLY the own state
  // (the token view's exact discipline). The old `closeAll(); setX(v=>!v)`
  // batched closeAll's setX(false) FIRST, so the flip always computed
  // !false=true — the same footer button could open its drawer but never
  // close it (founder 2026-08-24: tap the button again OR click outside
  // must always exit).
  const toggleChat = useCallback(() => {
    setSwapOpen(false);
    setAuditOpen(false);
    setTradersOpen(false);
    setQuoteOpen(false);
    setCalloutOpen(false);
    setChatOpen((v) => !v);
    setChatEverOpen(true);
  }, []);
  const toggleSwap = useCallback(() => {
    setChatOpen(false);
    setAuditOpen(false);
    setTradersOpen(false);
    setQuoteOpen(false);
    setCalloutOpen(false);
    setSwapOpen((v) => !v);
    setSwapEverOpen(true);
  }, []);
  const toggleAudit = useCallback(() => {
    setChatOpen(false);
    setSwapOpen(false);
    setTradersOpen(false);
    setQuoteOpen(false);
    setCalloutOpen(false);
    setAuditOpen((v) => !v);
    setAuditEverOpen(true);
  }, []);
  const toggleTraders = useCallback(() => {
    setChatOpen(false);
    setSwapOpen(false);
    setAuditOpen(false);
    setQuoteOpen(false);
    setCalloutOpen(false);
    setTradersOpen((v) => !v);
    setTradersEverOpen(true);
  }, []);

  /* ── Tabs: Positions | Callouts | Thesis ───────────────────────────── */
  const [tab, setTab] = useState<"positions" | "callouts" | "thesis">("positions");
  const activity = useMarketActivity(market);
  const tradersApi = useTraders(
    isDemo ? null : `/api/prediction-markets/${encodeURIComponent(market.slug)}/traders`
  );
  // Traders: the per-market leaderboard; demo markets carry only their two
  // bundled topTraders, so the cohort is seeded from the tape's cast (sample).
  const traders: { rows: TraderRow[]; sample: boolean } = useMemo(() => {
    if (tradersApi.traders.length > 0) return { rows: tradersApi.traders, sample: false };
    const bundled: TraderRow[] = (market.topTraders ?? []).map((t, i) => ({
      userId: `${t.username}-${i}`,
      username: t.username,
      displayName: null,
      avatarUrl: t.avatarUrl,
      side: t.side,
      stakeUsdc: t.stakeUsdc,
      pnlUsdc: "0",
      pnlPct: t.pnlPct,
      betCount: 0,
    }));
    if (!isDemo || !demo) return { rows: bundled, sample: false };
    const rng = auditRng(`${market.id}:traders`);
    const taken = new Set(bundled.map((b) => b.username));
    const pool = Array.from(new Set([...TRADER_NAMES, ...HOLDER_NAMES])).filter(
      (h) => !taken.has(h) && h !== c.handle
    );
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const vol = Number.parseFloat(market.volumeUsdc) || 5_000;
    const seeded: TraderRow[] = pool.slice(0, 12).map((h, i) => {
      const stake = Math.round((vol * (0.03 + rng() * 0.12)) / (1 + i * 0.35));
      return {
        userId: h,
        username: h,
        displayName: null,
        avatarUrl: pravatarFor(h, 80),
        side: rng() < (yesPrice ?? 0.5) ? "YES" : "NO",
        stakeUsdc: String(stake),
        pnlUsdc: String(Math.round(stake * (-0.3 + rng() * 0.8))),
        pnlPct: Number((-30 + rng() * 80).toFixed(1)),
        betCount: 1 + Math.floor(rng() * 6),
      };
    });
    const rows = [...bundled, ...seeded].sort(
      (a, b) => Number.parseFloat(b.stakeUsdc) - Number.parseFloat(a.stakeUsdc)
    );
    return { rows, sample: true };
  }, [tradersApi.traders, market.topTraders, market.id, market.volumeUsdc, isDemo, demo, c.handle, yesPrice]);

  /* ── Quick bet (Σ bolt) — the token's arm/fire discipline ──────────── */
  const quickBuy = useQuickBuy();
  const { price: solUsd } = useSolUsd();
  const side: "YES" | "NO" = quickBuy.mode === "sell" ? "NO" : "YES";
  const liveKey = `${market.id}|${side}|${quickBuy.amountUsd}|${quickBuy.on ? "on" : "off"}`;
  const [armKey, setArmKey] = useState<string | null>(null);
  const boltArmed = armKey !== null && armKey === liveKey;
  useEffect(() => {
    setArmKey((k) => (k === null || k === liveKey ? k : null));
  }, [liveKey]);
  const [boltBusy, setBoltBusy] = useState(false);
  const boltRef = useRef<HTMLButtonElement | null>(null);
  const [boltNotice, setBoltNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sayBolt = useCallback((msg: string) => {
    setBoltNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setBoltNotice(null), 4200);
  }, []);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );
  const [fastBuyFill, setFastBuyFill] = useState<FastBuyFill | null>(null);
  const fastBuyKey = useRef(0);
  const boltBurstOrigin = useCallback((): BurstOrigin | null => {
    const btn = boltRef.current;
    const frame = frameRef.current;
    if (!btn || !frame) return null;
    const b = btn.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    if (!f.width || !f.height) return null;
    return {
      xPct: ((b.left + b.width / 2 - f.left) / f.width) * 100,
      yPct: ((b.top + b.height / 2 - f.top) / f.height) * 100,
    };
  }, []);
  const fireBoltDiamonds = useCallback(() => {
    const heartRect = boltRef.current?.getBoundingClientRect() ?? null;
    if (!heartRect) return;
    rewards?.rewardFromHeart({
      heartRect,
      diamondRect: null,
      creatorRect: null,
      amount: 1,
      glyph: "none",
    });
  }, [rewards]);
  const armBolt = useCallback(() => {
    if (!quickBuy.on) {
      sayBolt(
        "Quick Buy is off — turn it on in the ⚡ panel in the top bar to bet from here."
      );
      return;
    }
    setArmKey(liveKey);
  }, [quickBuy.on, liveKey, sayBolt]);
  const mergeOutcomes = useCallback(
    (outs: { id: string; currentPrice: string }[]) =>
      setLocalOutcomes((prev) =>
        prev.map((o) => {
          const u = outs.find((x) => x.id === o.id);
          return u ? { ...o, currentPrice: u.currentPrice } : o;
        })
      ),
    []
  );
  /** THE bet execution (demo sample + real AMM POST), shared by the ⚡
   *  bolt and the $ ticket's CTA (founder 2026-08-24: the ticket is the
   *  TradePanel-mirror layout and must fire the exact same path the
   *  bolt does — one submit ceremony, two triggers). Parimutuel markets
   *  never reach this: both triggers route them to the wallet-signed
   *  sheet instead. Reads `side` off the shared quickBuy store — the
   *  band pair, the ticket tabs and the bolt all write the same mode. */
  const executeBet = async (stakeUsd: number) => {
    const outcome = side === "YES" ? yes : no;
    if (!outcome) {
      sayBolt("No price on that side yet.");
      return;
    }
    const stakeSol = solUsd != null ? stakeUsd / solUsd : null;
    if (isDemo) {
      // SAMPLE fill — demo market, nothing charged, nothing earned.
      const p = priceOf(outcome) ?? 0.5;
      const bump = Math.min(0.03, Math.max(0.005, (stakeUsd / 100) * 0.01));
      const nextP = Math.max(0.01, Math.min(0.99, p + bump));
      mergeOutcomes(
        localOutcomes.map((o) => ({
          id: o.id,
          currentPrice:
            o.id === outcome.id ? nextP.toFixed(4) : (1 - nextP).toFixed(4),
        }))
      );
      fastBuyKey.current += 1;
      setFastBuyFill({
        key: fastBuyKey.current,
        ticker: side,
        solIn: stakeSol ?? 0,
        simulated: true,
        origin: boltBurstOrigin(),
        amountText: `$${stakeUsd.toFixed(0)}`,
      });
      setBetMarks((prev) => {
        const mark: DeckBetMark = { side: side === "YES" ? "yes" : "no", at: Date.now(), sol: stakeSol ?? 0, simulated: true };
        return [...prev, mark].slice(-12);
      });
      sayBolt(
        `Sample: $${stakeUsd.toFixed(0)} on ${side} @ ${outcomePct(outcome)} — demo market, nothing charged.`
      );
      fireBoltDiamonds();
      return;
    }
    setBoltBusy(true);
    try {
      const res = await fetch("/api/prediction-markets/bet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          marketId: market.id,
          outcomeId: outcome.id,
          stakeUsdc: Math.max(1, Math.round(stakeUsd)),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        bet?: { stakeUsdc: number; priceAtBet: number };
        market?: { outcomes: { id: string; currentPrice: string }[] };
      };
      if (!res.ok) {
        sayBolt(
          res.status === 401
            ? "Sign in to bet."
            : j.message ?? `Couldn't place that bet (${j.error ?? res.status}).`
        );
        return;
      }
      if (j.market?.outcomes) mergeOutcomes(j.market.outcomes);
      fastBuyKey.current += 1;
      setFastBuyFill({
        key: fastBuyKey.current,
        ticker: side,
        solIn: stakeSol ?? 0,
        diamonds: market.diamondReward ?? null,
        origin: boltBurstOrigin(),
        amountText: `$${stakeUsd.toFixed(0)}`,
      });
      setBetMarks((prev) => {
        const mark: DeckBetMark = { side: side === "YES" ? "yes" : "no", at: Date.now(), sol: stakeSol ?? 0 };
        return [...prev, mark].slice(-12);
      });
      sayBolt(
        `Bet $${j.bet?.stakeUsdc ?? Math.round(stakeUsd)} on ${side} @ ${
          j.bet ? `${Math.round(j.bet.priceAtBet * 100)}¢` : outcomePct(outcome)
        }`
      );
      fireBoltDiamonds();
    } catch {
      sayBolt("Couldn't reach Sigma. Try again.");
    } finally {
      setBoltBusy(false);
    }
  };

  // Parimutuel: the wallet-signed sheet owns the bet — opened by the
  // ticket's CTA (and the bolt routes the user into the ticket).
  const placeParimutuelBet = useParimutuelPlaceBet(market);
  const [pmSheetSide, setPmSheetSide] = useState<"YES" | "NO" | null>(null);

  const handleBolt = async () => {
    if (!boltArmed) {
      armBolt();
      return;
    }
    if (boltBusy) return;
    setArmKey(null);
    if (market.engine === "PARIMUTUEL") {
      // On-chain market: the wallet-signed sheet owns the bet. closeAll
      // FIRST — without it the ticket slid in over an already-open
      // drawer (the audit's exclusivity leak).
      closeAll();
      setSwapOpen(true);
      setSwapEverOpen(true);
      sayBolt("On-chain market — confirm the bet in the ticket.");
      return;
    }
    // USD-first: the stake IS the stored dollar figure — no oracle needed
    // to state it. SOL appears only in the celebration/mark plumbing.
    await executeBet(quickBuy.amountUsd);
  };

  return (
    <div
      ref={frameRef}
      className={cn("relative flex min-h-0 flex-col gap-1.5 py-1.5", DOCK_FRAME_H)}
      style={frameH != null ? { height: frameH } : undefined}
      data-testid="dock-semi-market"
    >
      {/* ── 1. Banner + avatar header (shared block). A market has no banner
             field: its own art is the banner; the avatar is the same art.
             Founder (surgical): the QUESTION rides one eyeline HIGHER than
             the token's title — overlapping the banner's bottom edge, running
             from the avatar to the right edge above the bell/Follow row — on
             a soft black gradient so it reads over any art. The header's
             own title slot keeps an invisible placeholder so nothing else
             (avatar, pill, bell, Follow, band) moves. */}
      <div className="relative">
      <SemiBannerHeader
        // AD SLOT — never the creator's (or the market's) banner.
        bannerUrl={ad ? ad.src : null}
        bannerIsVideo={ad?.type === "video"}
        bannerPoster={ad?.type === "video" ? ad.poster ?? null : null}
        // The creator token pages' own scrim (DockHeroHeader's recipe, a
        // touch darker): a full-width vertical fade that dissolves into the
        // banner — it backs the question overlay with no edges of its own.
        bannerOverlay={
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[68%] bg-gradient-to-t from-[#151815]/95 via-[#151815]/45 to-transparent"
            data-testid="dock-semi-market-scrim"
          />
        }
        onShare={() => void shareMarket()}
        shareLabel="Share this market"
        // No ⤢ — markets have no fully expanded modal (founder rule).
        onClose={onClose}
        isLive={creatorIsLive}
        liveLabel={`@${c.handle} is live — open their space`}
        onLive={joinCreatorSpace}
        avatar={
          // THE MARKET'S OWN GRAPHIC (founder: the big avatar belongs to the
          // prediction market, not the creator): its image, else the live
          // room's motif art for this market — the same tile the bubbles and
          // the bet surface draw. The creator lives beside it.
          market.imageUrl ? (
            <Avatar
              src={market.imageUrl}
              alt={market.question}
              size={96}
              className="!rounded-2xl"
            />
          ) : (
            <span
              aria-hidden
              className="relative block h-24 w-24 overflow-hidden rounded-2xl bg-black"
              data-testid="dock-semi-market-art"
            >
              <MotifArt
                seed={market.id}
                hue={hueFor(market.id, 220)}
                motif={motifFor(market.id)}
              />
            </span>
          )
        }
        title={
          // The question rides above (the overlay); THIS row — right of the
          // large avatar, level with the bell/Follow — carries the creator
          // (founder: "place the creator info below"): the token meta line's
          // grammar, 15px art · @handle · badges.
          c.handle ? (
            // Founder: the avatar is the Follow button's height (32px) on
            // its exact eye-line; the handle + badges the SAME size as the
            // Positions / Callouts rows' @handles (13px / 14px).
            <span
              className="flex min-w-0 items-center gap-2 text-[13px] font-extrabold leading-tight"
              data-testid="dock-semi-market-creator"
              data-fx-creator
            >
              {c.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={c.avatarUrl}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  decoding="async"
                  className="h-[32px] w-[32px] shrink-0 rounded-[5px] bg-ink-900 object-cover"
                />
              ) : null}
              <span className="truncate text-amber-300" title={`@${c.handle} created this market`}>
                @{c.handle}
              </span>
              {creatorBadges != null && creatorBadges.badges.length > 0 && (
                <BadgeRow badges={creatorBadges.badges} size={14} />
              )}
            </span>
          ) : (
            <span className="invisible select-none text-[17px]">·</span>
          )
        }
        // Founder (clean-up): no #number · age, no closes chip, and the
        // creator moved down to the band — the title stands alone up here. An
        // invisible placeholder keeps the meta line's height so the title
        // sits exactly where the token's does (top of the 50px band, level
        // with Follow) instead of sliding to the band's bottom.
        // 4px spacer (not the 15px meta line): with the 32px creator row the
        // column's bottom-aligned geometry then puts that row EXACTLY on the
        // Follow button's top/bottom (8px under the banner edge).
        meta={<span className="block h-1 select-none" aria-hidden />}
        right={
          <>
            {c.handle && (
              <SemiReminderBell remind={remind} onToggle={() => void toggleRemind()} />
            )}
            {c.handle && (
              <DockFollowSubscribeButton
                creator={auditToken.creator}
                probe={creatorBadges}
                following={following}
                onFollowingChange={setFollowing}
                showToast={toastNode}
              />
            )}
          </>
        }
      />
      {/* AD chip — AdCarousel's exact label, right of the share button; the
          sponsor + title ride its tooltip (the banner's base is the title's). */}
      {ad && (
        <span
          // The share button's exact chrome + size (28px rounded-square), on
          // its eye-line right beside it (founder: cohesive).
          className={cn(
            SEMI_CTRL,
            "pointer-events-auto absolute left-12 top-2 z-20 text-[9px] font-extrabold tracking-[0.12em]"
          )}
          // left = px-2 + share 28 + gap 8; top = the share's exact y (the
          // banner box's 1px border sits between the two origins).
          style={{ left: 8 + 28 + 8, top: 9 }}
          title={`Sponsored · ${ad.sponsor} — ${ad.title}`}
          data-testid="dock-semi-market-ad"
        >
          AD
        </span>
      )}
      {/* The question — one eyeline above the token's title slot: bottom 8px
          below the banner edge (level with the bell/Follow row's top), 17px
          over the art; left = the avatar's right edge + gap, right = the
          banner's edge. The gradient box hugs the text (inline-block). */}
      <div
        className="pointer-events-none absolute left-[126px] right-3 z-20 flex items-end"
        // Founder: +6px (42→48), then +5px (→53) so it doesn't crowd the
        // banner's bottom edge.
        style={{ bottom: 53 }}
        data-testid="dock-semi-market-title"
      >
        {/* Outer box hugs the text (inline-block); the inner clamps to TWO
            lines so a long question grows UP over the banner instead of
            cutting off — the box's bottom stays pinned at the Follow row. */}
        <span
          // A soft elliptical fade, not a shape: darkest under the text,
          // dissolving to nothing at the edges (founder: "blends with the
          // banner instead of looking like a distinct bubble"). The padding
          // grows the fade outward; the negative margins keep the TEXT at the
          // same x/y as before.
          className="pointer-events-auto -mx-4 -my-1 inline-block max-w-[calc(100%+2rem)] px-6 py-1.5"
          // No tint of its own any more: the banner's bottom scrim (the
          // creator pages' vertical fade) backs the question; the text-shadow
          // carries the rest.
          title={market.question}
        >
          <span
            className="line-clamp-2 break-words text-[16px] font-bold leading-tight text-white"
            style={{ textShadow: "0 1px 2px rgba(0,0,0,0.9), 0 0 10px rgba(0,0,0,0.7), 0 0 22px rgba(0,0,0,0.45)" }}
          >
            {market.question}
          </span>
        </span>
      </div>
      </div>

      {/* ── 2. Positions | Thesis over the 151px bubble (shared block). */}
      <SemiTabStrip
        tabs={
          [
            ["positions", "Positions"],
            ["callouts", "Callouts"],
            ["thesis", "Thesis"],
          ] as const
        }
        active={tab}
        onChange={setTab}
        right={
          <>
            <span
              ref={diamondRef}
              className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300"
              title="Diamonds you have earned this session — the same running total the PTS counter in the left rail is showing."
              data-testid="dock-semi-header-diamonds"
            >
              <DiamondGlyph size={12} glow />
              {sessionDiamonds > 0 ? sessionDiamonds : "0"}
            </span>
            <span ref={heartRef} className="relative inline-flex">
              <EngagementButton
                icon={
                  <Heart
                    size={13}
                    className={heart.active ? "fill-rose-400 text-rose-400" : ""}
                    strokeWidth={2}
                  />
                }
                count={heart.count}
                active={heart.active}
                activeClass="text-rose-300"
                label={heart.active ? "Unheart" : "Heart"}
                onClick={() => void onHeart()}
                compact
              />
            </span>
          </>
        }
      >
        {tab === "thesis" ? (
          <DockMarketThesisTab market={market} />
        ) : tab === "callouts" ? (
          <DockMarketCalloutsTab
            market={market}
            outcomes={localOutcomes}
            posted={postedCalls}
            launch={auditToken.launch as unknown as FakeSigmaLaunch}
            actions={{
              onRepost: () => void repost.toggle(),
              onQuote: () => {
                closeAll();
                setQuoteOpen(true);
              },
              onReact: () =>
                setReactSource(
                  makeReactionSource({
                    id: market.id,
                    title: market.question,
                    thumbnailUrl: market.imageUrl,
                    postText: market.description ?? market.question,
                    author: { username: c.handle ?? "sigma" },
                  })
                ),
            }}
            onCall={() => {
              closeAll();
              setCalloutOpen(true);
            }}
          />
        ) : (
          <div className="h-full overflow-y-auto" data-testid="dock-semi-market-positions-tab">
            {activity.length === 0 ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-ink-400">
                No positions on this market yet.
              </div>
            ) : (
              activity.map((a, i) => (
                <DockMarketPositionRow
                  key={`${a.username}-${a.createdAt}-${i}`}
                  entry={a}
                  onRepost={() => void repost.toggle()}
                  onQuote={() => {
                    closeAll();
                    setQuoteOpen(true);
                  }}
                  onReact={() =>
                    setReactSource(
                      makeReactionSource({
                        id: market.id,
                        title: market.question,
                        thumbnailUrl: market.imageUrl,
                        postText: market.description ?? market.question,
                        author: { username: c.handle ?? "sigma" },
                      })
                    )
                  }
                />
              ))
            )}
          </div>
        )}
      </SemiTabStrip>

      {/* ── The band (shared block): YES-probability bar · ⇄ · YES / NO. */}
      <SemiBand
        left={
          // Far left: the countdown (big green bold, borderless 7-seg LCD)
          // until the market closes. No bar — market metrics don't apply.
          <div className="ml-5 flex min-w-0 flex-1 items-center">
            <MarketCountdown closesAt={effectiveCloses} />
          </div>
        }
        right={
          <>
            {/* 📣 Callout — left of ⇄, the same 38px hollow rounded-square;
                opens the call composer (the real MARKET callout path). */}
            <button
              type="button"
              onClick={() => {
                closeAll();
                setCalloutOpen(true);
              }}
              aria-label="Call out on this market"
              title="Call it"
              data-testid="dock-semi-band-callout"
              className={cn(
                "inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border transition-colors",
                SEMI_TOGGLE_OFF
              )}
            >
              <Megaphone size={19} />
            </button>
            <span data-testid="dock-semi-band-repost">
              <RepostEntryMenu
                label="this market"
                onRepost={() => void repost.toggle()}
                onQuote={() => {
                  closeAll();
                  setQuoteOpen(true);
                }}
                onReact={() =>
                  setReactSource(
                    makeReactionSource({
                      id: market.id,
                      title: market.question,
                      thumbnailUrl: market.imageUrl,
                      postText: market.description ?? market.question,
                      author: { username: c.handle ?? "sigma" },
                    })
                  )
                }
                active={repost.active}
                iconSize={21}
                triggerTitle={repost.active ? "Reposted to your timeline" : "Repost"}
                triggerClassName={cn(
                  "inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border transition-colors",
                  repost.active ? SEMI_TOGGLE_ON : SEMI_TOGGLE_OFF,
                  repost.busy && "opacity-60"
                )}
              />
            </span>
            {!swapOpen && (
              <div className="flex shrink-0 items-center gap-1.5">
                {(["YES", "NO"] as const).map((m) => {
                  const active = side === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        writeQuickBuy({ ...quickBuy, mode: m === "YES" ? "buy" : "sell" })
                      }
                      aria-pressed={active}
                      data-testid={`dock-semi-market-side-${m.toLowerCase()}`}
                      title={m === "YES" ? "Lightning bolt bets Yes" : "Lightning bolt bets No"}
                      // THE LIVE ROOM'S PAIR, VERBATIM (DecksDrawer
                      // `deck-predict-yes/no`, founder: "must match the ones
                      // from the live rooms"): armed YES = sky wash, armed NO
                      // = orange wash, resting = the neutral ink chip. Only
                      // the token band's px-6 width differs from the drawer's
                      // flex-1 slot.
                      className={cn(
                        SEMI_PAIR_BTN,
                        active
                          ? m === "YES"
                            ? "bg-sky-500/[0.16] text-sky-300"
                            : "bg-orange-500/[0.16] text-orange-300"
                          : "bg-ink-800/60 text-ink-400 hover:text-white"
                      )}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        }
      />

      {/* ── 3. The chart box (shared block): the binary price line + drawers. */}
      <SemiChartBox>
        {/* The live room's binary bet surface (founder): dual YES/NO lines,
            tags on the line ends, timeframe cycle, the bolt's bets as marks,
            the creator strip — mounted whole, keyed by market. */}
        <div className="flex min-h-0 flex-1 flex-col" data-testid="dock-semi-market-chart">
          <DockMarketBetView
            key={market.id}
            market={deckMarket}
            marks={betMarks}
            onBack={() => {}}
            // The creator sits in the band above (founder) — once, not twice.
            showCreator={false}
            // The band clock + MARKET ENDS tag state the close (founder
            // 2026-08-24) — the strip's bottom-right Ends cell is redundant.
            hideEnds
          />
        </div>

        {/* Quote composer — a sub-drawer (the token's settings-drawer tier). */}
        <SemiDrawer open={quoteOpen} testid="dock-semi-market-quote" z={35}>
          <div className="flex shrink-0 items-center gap-2 border-b border-ink-800/60 px-3 py-2">
            <div className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-white">
              Quote this market
            </div>
            <button
              type="button"
              onClick={() => setQuoteOpen(false)}
              aria-label="Close quote"
              title="Close"
              className={SEMI_CTRL}
            >
              <X size={14} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <div className="truncate text-[11.5px] font-bold text-ink-400">
              {market.question}
            </div>
            <textarea
              value={quoteText}
              onChange={(e) => setQuoteText(e.target.value.slice(0, 280))}
              rows={3}
              placeholder="Your take…"
              aria-label="Quote caption"
              className="w-full resize-none rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-2 text-[12.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
            />
            <button
              type="button"
              disabled={quoteText.trim() === "" || quoteBusy}
              onClick={() => void postQuote()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-green-500 text-[12px] font-bold text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
            >
              <Megaphone size={13} /> Post quote
            </button>
          </div>
        </SemiDrawer>

        {/* 📣 Call — THE shared callout drawer (founder 2026-08-23): the
               same component the token/pre-sale modal mounts. */}
        <SemiCalloutDrawer
          open={calloutOpen}
          onClose={() => setCalloutOpen(false)}
          title={`Call ${side} on this market`}
          subject={market.question}
          busy={callBusy}
          onSubmit={submitCall}
        />

        {/* Traders leaderboard — the Users seat (the token's Holders). */}
        <SemiDrawer open={tradersOpen} testid="dock-semi-traders-drawer">
          {tradersEverOpen && (
            <DockMarketTradersBoard
              market={market}
              rows={traders.rows}
              sample={traders.sample}
              loading={tradersApi.loading}
              onClose={() => setTradersOpen(false)}
            />
          )}
        </SemiDrawer>

        {/* Creator audit — σ, with the market as its subject. */}
        <SemiDrawer open={auditOpen} testid="dock-semi-audit-drawer">
          {auditEverOpen && (
            <DockDevAudit
              key={market.id}
              token={auditToken}
              probe={creatorBadges}
              following={following}
              remind={remind}
              toggleRemind={toggleRemind}
              marketSubject={market}
              onCloseDrawer={() => setAuditOpen(false)}
            />
          )}
        </SemiDrawer>

        {/* Chat — the branched access (founder 2026-08-23): the creator's
            Frat (join wall / subscriber paywall) when one exists, the
            market's synced comment room otherwise. */}
        <SemiDrawer open={chatOpen} testid="dock-semi-chat-drawer">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800/60 px-3 py-2">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-extrabold text-white">
                {creatorFrat ? creatorFrat.name : market.question}
              </div>
              <div className="truncate text-[10.5px] font-bold text-ink-400">
                {creatorFrat ? "Frat chat" : "Comments"}
                {c.handle ? (
                  <>
                    {" · "}
                    <span className="text-amber-300">@{c.handle}</span>{" "}
                    {/* Affiliate/Δ marks right of the handle (founder
                        2026-08-23) — BadgeRow is inline-flex/align-middle,
                        so it rides the truncating caption cleanly. */}
                    <HandleBadges handle={c.handle} size={10} />
                  </>
                ) : null}
              </div>
            </div>
            {c.handle && (
              <DockFollowSubscribeButton
                creator={auditToken.creator}
                probe={creatorBadges}
                following={following}
                onFollowingChange={setFollowing}
                showToast={toastNode}
              />
            )}
            <button
              type="button"
              onClick={() => setChatOpen(false)}
              aria-label="Close chat"
              title="Close chat"
              className={SEMI_CTRL}
            >
              <X size={14} />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {chatEverOpen && <MarketChatBody market={market} />}
          </div>
        </SemiDrawer>

        {/* Bet ticket — $: InlineTrade, the real YES/NO ticket. */}
        {/* Founder 2026-08-24: the ticket wears the token drawer's EXACT
            TradePanel layout — the only differences are the YES/NO pair
            in sky/orange where the token wears Buy/Sell green/rose. The
            submit path is the bolt's own executeBet (AMM/demo) or the
            wallet-signed parimutuel sheet — nothing new touches money. */}
        <SemiDrawer open={swapOpen} testid="dock-semi-swap-drawer">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2.5 pb-2 pt-2">
            {swapEverOpen && (
              <DockFitScale>
                <MarketBetTicket
                  side={side}
                  onSide={(s) =>
                    writeQuickBuy({
                      ...quickBuy,
                      mode: s === "YES" ? "buy" : "sell",
                    })
                  }
                  yes={yes}
                  no={no}
                  busy={boltBusy}
                  parimutuel={market.engine === "PARIMUTUEL"}
                  onExecute={(stakeUsd) => void executeBet(stakeUsd)}
                  onParimutuel={(s) => setPmSheetSide(s)}
                />
              </DockFitScale>
            )}
          </div>
        </SemiDrawer>
      </SemiChartBox>

      {/* ── 4. Footer (shared block): chat · Traders · Σ bolt · σ · $. */}
      <SemiActionBar
        onChat={toggleChat}
        onHolders={toggleTraders}
        holdersActive={tradersOpen}
        holdersLabel="Traders"
        onArm={armBolt}
        onSigma={toggleAudit}
        sigmaActive={auditOpen}
        onDollar={toggleSwap}
        dollarLabel="Open bet ticket"
        bolt={
          boltArmed || boltBusy
            ? {
                ticker: side,
                armed: boltArmed,
                amountUsd: quickBuy.amountUsd,
                mode: quickBuy.mode,
                busy: boltBusy,
              }
            : null
        }
        onBolt={boltArmed || boltBusy ? () => void handleBolt() : undefined}
        boltRef={boltRef}
      />
      <SemiOutsideCatcher
        open={
          swapOpen || chatOpen || auditOpen || tradersOpen || quoteOpen || calloutOpen
        }
        onClose={closeAll}
      />
      <SemiBoltNotice notice={boltNotice} />
      <FastBuyCelebration fill={fastBuyFill} />
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
      {/* Wallet-signed confirm for on-chain (parimutuel) markets — the
          same sheet + placeBet→mirror ceremony InlineTrade runs on the
          rail; the ticket's CTA opens it with the chosen side. */}
      <ParimutuelBetSheet
        open={pmSheetSide !== null}
        onClose={() => setPmSheetSide(null)}
        marketId={market.id}
        question={market.question}
        side={pmSheetSide ?? "YES"}
        currency={market.currency ?? "SOL"}
        poolYesRaw={market.poolYesRaw}
        poolNoRaw={market.poolNoRaw}
        totalFeeBps={(market.platformFeeBps ?? 400) + (market.creatorFeeBps ?? 100)}
        onPlaced={placeParimutuelBet}
      />
    </div>
  );
}

/* ── $ ticket — the token drawer's TradePanel layout, YES/NO edition ──
 * Founder 2026-08-24: "exactly like the token modal's ticket — the only
 * differences are the buttons: sky/orange YES/NO instead of green/rose
 * Buy/Sell." Structure, sizes and classes mirror TradePanel
 * (controlsSize="lg") + the dock drawer's quick-fill chips row: side
 * tabs → big $ figure → BET meta row → balance/MAX → CTA → slider →
 * chips. No settings gear (bets carry no priority-fee/slippage knobs)
 * and no sell-% presets (no position to size against) — mechanics that
 * do not exist here, not layout choices. */
function MarketBetTicket({
  side,
  onSide,
  yes,
  no,
  busy,
  parimutuel,
  onExecute,
  onParimutuel,
}: {
  side: "YES" | "NO";
  onSide: (s: "YES" | "NO") => void;
  yes: LivePredictionCardOutcome | undefined;
  no: LivePredictionCardOutcome | undefined;
  busy: boolean;
  parimutuel: boolean;
  onExecute: (stakeUsd: number) => void;
  onParimutuel: (s: "YES" | "NO") => void;
}) {
  const wallet = useSigmaWallet();
  const { price: solUsd } = useSolUsd();
  const [amount, setAmount] = useState(0);
  const [amountText, setAmountText] = useState<string | null>(null);
  const solBalance = wallet.solBalance;
  const usdLabel =
    solBalance == null || solUsd == null
      ? "—"
      : `$${(solBalance * solUsd).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
  const isYes = side === "YES";
  // The prediction pair's solid faces — the exact grammar of the token
  // ticket's Buy green / Sell rose, in the app's YES sky / NO orange.
  const solidOn = isYes
    ? "bg-[#38bdf8] text-[#082f49]"
    : "bg-[#fb923c] text-[#431407]";
  const submit = () => {
    if (busy) return;
    if (parimutuel) {
      onParimutuel(side);
      return;
    }
    onExecute(Math.max(1, Math.round(amount)));
  };
  return (
    <>
      {/* CARD face, verbatim from TradeViewV2's ticket. */}
      <div className="rounded-2xl border border-[#232723] bg-[#151815] p-4">
        {/* YES / NO tabs — the Buy/Sell pair's geometry. */}
        <div className="grid grid-cols-2 gap-2">
          {(["YES", "NO"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onSide(s)}
              aria-pressed={side === s}
              data-testid={`dock-semi-market-ticket-${s.toLowerCase()}`}
              className={cn(
                "h-[50px] rounded-xl text-[13px] font-extrabold uppercase tracking-wide transition",
                side === s
                  ? s === "YES"
                    ? "bg-[#38bdf8] text-[#082f49]"
                    : "bg-[#fb923c] text-[#431407]"
                  : "border border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
              )}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Amount — the big direct-typing dollar figure. */}
        <div className="relative flex items-center justify-center py-8">
          <div className="flex items-start gap-1">
            <span className="pt-2 text-[28px] font-semibold text-[#646c64]">
              $
            </span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Stake in USD"
              value={amountText ?? (amount === 0 ? "" : amount.toLocaleString())}
              placeholder="0"
              onFocus={() => setAmountText(amount === 0 ? "" : String(amount))}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9.]/g, "");
                const firstDot = raw.indexOf(".");
                const clean =
                  firstDot === -1
                    ? raw
                    : raw.slice(0, firstDot + 1) +
                      raw.slice(firstDot + 1).replace(/\./g, "");
                const n = Math.min(15000, parseFloat(clean) || 0);
                setAmountText(clean);
                setAmount(n);
              }}
              onBlur={() => setAmountText(null)}
              size={1}
              style={{
                width: `${Math.max(
                  1,
                  (amountText ?? (amount === 0 ? "0" : amount.toLocaleString()))
                    .length
                )}ch`,
              }}
              className={cn(
                "bg-transparent text-[64px] font-semibold leading-none tabular-nums focus:outline-none",
                isYes ? "caret-[#38bdf8]" : "caret-[#fb923c]",
                amount === 0 && amountText == null
                  ? "text-[#646c64] placeholder-[#646c64]"
                  : "text-white"
              )}
            />
          </div>
        </div>

        {/* Balance row — ABOVE the Position line (founder 2026-08-24:
            the two rows swapped places). */}
        <div className="flex items-center justify-between text-[14px]">
          <span className="text-[#a8b2a8]">
            Balance <span className="font-semibold text-white">{usdLabel}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              if (solBalance == null || solUsd == null) return;
              const spendable = Math.max(0, solBalance - 0.01);
              setAmount(Math.min(15000, Math.floor(spendable * solUsd)));
              setAmountText(null);
            }}
            // Founder 2026-08-24: POSITION's black weight; then 4px
            // further down + ~12% larger (16→18px) on review.
            className="translate-y-[6px] text-[18px] font-black text-[#c9d1c9] transition hover:text-white"
          >
            MAX
          </button>
        </div>

        {/* POSITION meta — the token ticket's $TICKER slot (founder
            2026-08-24: "Position", not "Bet"). */}
        <div className="flex items-end justify-between">
          <span
            className="text-[26px] font-black uppercase leading-none tracking-tight text-ink-200"
            data-testid="dock-semi-market-ticket-title"
          >
            Position
          </span>
          {/* Founder 2026-08-24: more legible — a step larger and a
              shade brighter than the old 11px ink-400. */}
          <span className="text-[12.5px] font-extrabold tabular-nums text-ink-300">
            Yes {outcomePct(yes)} · No {outcomePct(no)}
          </span>
        </div>

        {/* CTA — the token ticket's side-solid button, in the pair. */}
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          data-testid="dock-semi-market-ticket-cta"
          className={cn(
            "mt-3 h-[54px] w-full rounded-xl text-[15px] font-bold transition",
            busy
              ? "cursor-wait bg-[#232723] text-[#8b938b]"
              : cn(solidOn, isYes ? "hover:bg-[#7dd3fc]" : "hover:bg-[#fdba74]")
          )}
        >
          {/* Founder 2026-08-24: the buy bar carries the SIDE alone —
              no "Bet" prefix (the ticket header says POSITION). */}
          {busy ? "Placing…" : parimutuel ? `${side} on-chain` : side}
        </button>

        {/* Stake slider — $0–$15,000, tracked in the side's color. */}
        <div className="mt-4">
          <input
            type="range"
            min={0}
            max={15000}
            step={25}
            value={amount}
            onChange={(e) => {
              setAmount(Number(e.target.value));
              setAmountText(null);
            }}
            aria-label="Stake in USD"
            className={cn(
              "h-2 w-full cursor-pointer appearance-none rounded-full outline-none",
              "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2",
              "[&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:transition",
              isYes
                ? "[&::-moz-range-thumb]:border-[#082f49] [&::-moz-range-thumb]:bg-[#38bdf8] [&::-webkit-slider-thumb]:border-[#082f49] [&::-webkit-slider-thumb]:bg-[#38bdf8] [&::-webkit-slider-thumb]:shadow-[0_0_0_4px_rgba(56,189,248,0.25)]"
                : "[&::-moz-range-thumb]:border-[#431407] [&::-moz-range-thumb]:bg-[#fb923c] [&::-webkit-slider-thumb]:border-[#431407] [&::-webkit-slider-thumb]:bg-[#fb923c] [&::-webkit-slider-thumb]:shadow-[0_0_0_4px_rgba(251,146,60,0.25)]"
            )}
            style={{
              background: `linear-gradient(to right, ${
                isYes ? "#38bdf8" : "#fb923c"
              } ${(amount / 15000) * 100}%, #232723 ${(amount / 15000) * 100}%)`,
            }}
          />
          <div className="mt-1.5 flex items-center justify-between text-[11px] font-semibold tabular-nums text-[#8b938b]">
            <span>$0</span>
            <span>$15,000</span>
          </div>
        </div>
      </div>

      {/* Quick-populate row — the token drawer's chips, in the pair's
          wash. Additive, founder r20: 500 once → $500, again → $1000. */}
      <div className="flex shrink-0 items-center gap-1.5 pt-2">
        {[50, 100, 250, 500].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => {
              setAmount((a) => Math.min(15000, a + v));
              setAmountText(null);
            }}
            data-testid={`dock-semi-market-ticket-fill-${v}`}
            title={`Add $${v}`}
            className={cn(
              "h-9 min-w-0 flex-1 rounded-lg text-[13px] font-extrabold tabular-nums transition active:scale-[0.97]",
              isYes
                ? "bg-sky-500/[0.16] text-sky-300 hover:bg-sky-500/[0.24] hover:text-sky-200"
                : "bg-orange-500/[0.16] text-orange-300 hover:bg-orange-500/[0.24] hover:text-orange-200"
            )}
          >
            {v}
          </button>
        ))}
      </div>
    </>
  );
}

/* ── Callouts tab — THE existing CalloutsList (same bubbles), market rows ── */

export interface MarketCallRow {
  id: string;
  username: string;
  avatarUrl: string | null;
  /** null = a persisted call from before side was recorded (2026-08-24) —
   *  rendered without a side chip or return, never guessed. */
  side: "YES" | "NO" | null;
  /** 0 = unknown (legacy row) — no return-since is computed from it. */
  priceCents: number;
  stakeUsd: number | null;
  quote: string | null;
  at: string;
}

/** Real markets read their callers back via GET /api/callouts/by-market
 *  (side + price-at-call persisted with the POST since 2026-08-24; older
 *  rows render side-less). This session's own optimistic rows prepend;
 *  demo markets keep the labelled sample cohort. The bubbles are
 *  CalloutsList's own — nothing redesigned. */
function DockMarketCalloutsTab({
  market,
  outcomes,
  posted,
  launch,
  onCall,
  actions,
}: {
  market: LivePredictionCardData;
  outcomes: LivePredictionCardOutcome[];
  posted: MarketCallRow[];
  launch: FakeSigmaLaunch;
  onCall: () => void;
  actions: { onRepost: () => void; onQuote: () => void; onReact: () => void };
}) {
  const demo = isLocalOnlyMarket(market);
  // The sample cohort is the viewer's demo switch's to show; the real read
  // still skips local-only subjects (they have no callouts route row).
  const demoOn = useDemoMode();
  const { yes } = yesNo(outcomes);
  const yesP = priceOf(yes) ?? 0.5;
  // Real markets: the persisted callers, fetched once per market. The
  // session's own optimistic rows (posted) prepend — they were created
  // AFTER this read, so the two never duplicate within a mount, and a
  // remount re-reads the server copy (postedCalls resets with it).
  const [fetched, setFetched] = useState<MarketCallRow[]>([]);
  useEffect(() => {
    setFetched([]);
    if (demo) return;
    let dead = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/callouts/by-market?market=${encodeURIComponent(market.id)}`
        );
        if (!res.ok) return; // honest empty — the tab says "no calls yet"
        const data = (await res.json()) as {
          callouts?: Array<{
            id: string;
            handle: string | null;
            avatarUrl: string | null;
            side: "YES" | "NO" | null;
            priceCents: number | null;
            quote: string | null;
            calledAt: string;
          }>;
        };
        if (dead || !Array.isArray(data.callouts)) return;
        setFetched(
          data.callouts.map((c) => ({
            id: c.id,
            username: c.handle ?? "anon",
            avatarUrl: c.avatarUrl,
            side: c.side,
            priceCents: c.priceCents ?? 0,
            stakeUsd: null, // a call is not a bet — no wager is recorded
            quote: c.quote,
            at: c.calledAt,
          }))
        );
      } catch {
        // Network hiccup → the tab keeps its honest empty/session view.
      }
    })();
    return () => {
      dead = true;
    };
  }, [demo, market.id]);
  const sample = useMemo<MarketCallRow[]>(() => {
    if (!demo || !demoOn) return [];
    const rng = auditRng(`${market.id}:callouts`);
    const pool = Array.from(new Set([...TRADER_NAMES, ...HOLDER_NAMES]));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const takes = [
      "flows say yes — sizing up here",
      "priced way too rich, fading this",
      "timeline + catalyst line up, easy yes",
      "no shot before the deadline",
      "the base rate says no, the tape says yes",
      "adding on every dip under 50¢",
    ];
    const vol = Number.parseFloat(market.volumeUsdc) || 5_000;
    return pool.slice(0, 6).map((h, i) => {
      const side: "YES" | "NO" = rng() < yesP ? "YES" : "NO";
      const drift = (rng() - 0.5) * 0.16;
      const yesAtCall = Math.max(0.03, Math.min(0.97, yesP + drift));
      return {
        id: `sample-${h}`,
        username: h,
        avatarUrl: pravatarFor(h, 72),
        side,
        // The SIDE's price when they called (YES price, or 1 − it for NO).
        priceCents: Math.round((side === "YES" ? yesAtCall : 1 - yesAtCall) * 100),
        stakeUsd: Math.round(vol * (0.004 + rng() * 0.03)),
        quote: takes[i % takes.length],
        at: new Date(Date.now() - Math.round((0.3 + rng() * 30) * 3_600_000)).toISOString(),
      };
    });
  }, [demo, demoOn, market.id, market.volumeUsdc, yesP]);
  // Price now per side (¢) — the position's return is measured against the
  // side's CURRENT price, exactly as the token row's multiple is measured
  // against the cap on screen.
  const { no } = yesNo(outcomes);
  const yesNow = Math.round(yesP * 100);
  const noNow = Math.round((priceOf(no) ?? 1 - yesP) * 100);
  const rows = useMemo<CalloutRow[]>(
    () =>
      [...posted, ...fetched, ...sample].map((r) => {
        // A side-less legacy row gets NO now/return — nothing is guessed.
        const now = r.side == null ? null : r.side === "YES" ? yesNow : noNow;
        const at = r.priceCents > 0 ? r.priceCents : null;
        const ret = now != null && at != null ? ((now - at) / at) * 100 : null;
        return {
          id: r.id,
          username: r.username,
          avatarUrl: r.avatarUrl,
          calledAtMc: null,
          multiple: null,
          ageLabel: tv2Ago(r.at).replace(" ago", ""),
          stakeUsd: r.stakeUsd,
          side: r.side,
          quote: r.quote,
          calledAtCents: at,
          nowCents: now,
          returnPct: ret,
        };
      }),
    [posted, fetched, sample, yesNow, noNow]
  );
  return (
    <div className="h-full" data-testid="dock-semi-market-callouts-tab">
      <CalloutsList
        launch={launch}
        compact
        repostInMenu
        rows={rows}
        subjectName="this market"
        marketActions={actions}
        renderHandleSuffix={(u) => <HandleBadges handle={u} />}
        footer={
          <div className="flex items-center justify-center gap-2 px-3 pb-2">
            <button
              type="button"
              onClick={onCall}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-green-500 px-3 text-[11px] font-bold text-black transition hover:bg-green-400"
              data-testid="dock-semi-market-call"
            >
              <Megaphone size={12} /> Call it
            </button>
            {demo && sample.length > 0 && (
              <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-600">
                sample calls · demo market
              </span>
            )}
          </div>
        }
      />
    </div>
  );
}

/* ── Positions row — the token modal's Trades row grammar, in bet terms ── */

/** One position: the RecentTradesBody row verbatim (30px art · @handle ·
 *  side · stake · tinted age · ⋮), with YES/NO wearing the live room's pair
 *  colours (sky / orange) where Buy/Sell wear green / rose. */
function DockMarketPositionRow({
  entry: a,
  onRepost,
  onQuote,
  onReact,
}: {
  entry: CardActivityPreview;
  onRepost: () => void;
  onQuote: () => void;
  onReact: () => void;
}) {
  const demo = useDemoMode();
  const yes = a.side === "YES";
  const stake = Number.parseFloat(a.stakeUsdc);
  // A stock face stands in for a missing avatar only with the viewer's demo
  // switch on; off, the bettor gets the initial tile.
  const avatarSrc = a.avatarUrl ?? (demo ? pravatarFor(a.username, 72) : null);
  return (
    <div
      className="flex items-center gap-2.5 border-b border-ink-800/60 px-3 py-2 transition-colors hover:bg-white/[0.03]"
      data-testid="dock-semi-market-position"
    >
      {avatarSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarSrc}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="shrink-0 rounded-md bg-ink-900 object-cover"
          style={{ width: 30, height: 30 }}
        />
      ) : (
        <Avatar src={null} alt={a.username} size={30} className="shrink-0" />
      )}
      {/* Identity left; the metrics cluster rides the RIGHT, just left of
          the ⋮ (founder): YES/NO · bold USD · age. */}
      <span className="flex min-w-0 flex-1 items-center gap-1 text-[13px] font-extrabold text-white">
        <span className="truncate">@{a.username}</span>
        <HandleBadges handle={a.username} />
      </span>
      <div className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap text-[12px] tabular-nums">
        <span className={cn("font-extrabold uppercase", yes ? "text-sky-300" : "text-orange-300")}>
          {a.side}
        </span>
        <span className="text-[13px] font-extrabold text-white">
          {Number.isFinite(stake) ? `$${stake.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : a.stakeUsdc}
        </span>
        <span className={cn("font-semibold", yes ? "text-sky-400" : "text-orange-400")}>
          {tv2Ago(a.createdAt).replace(" ago", "")}
        </span>
      </div>
      <ItemActionsMenu
        label={`${a.side} by @${a.username}`}
        actions={[
          { label: "Repost", icon: Repeat2, onClick: onRepost },
          { label: "Quote Post", icon: Quote, onClick: onQuote },
          { label: "React", icon: PictureInPicture2, onClick: onReact },
        ]}
      />
    </div>
  );
}

/* ── Thesis tab — the creator's case for the market ──────────────────── */

function DockMarketThesisTab({ market }: { market: LivePredictionCardData }) {
  const demoOn = useDemoMode();
  const demo = isLocalOnlyMarket(market) && demoOn;
  // REAL: PredictionMarket.description (passed through by /open). Demo
  // markets carry none — a clearly-labelled sample stands in so the tab is
  // reviewable; it never prints as the author's words.
  const thesis = market.description?.trim()
    ? market.description.trim()
    : demo
      ? `${market.question.replace(/\?$/, "")} — the set-up is there: flows, narrative and timing are lining up, and the current ${Math.round(
          (Number.parseFloat(yesNo(market.outcomes).yes?.currentPrice ?? "0.5") || 0.5) * 100
        )}¢ Yes price underrates it. Sizing in early, adding on dips.`
      : null;
  const closes = new Date(market.closesAt);
  return (
    <div
      className="flex h-full min-h-0 flex-col px-3 py-2"
      data-testid="dock-semi-market-thesis-tab"
    >
      <div className="flex shrink-0 items-center justify-between">
        <span className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide text-ink-400">
          {market.createdBy?.username ? `@${market.createdBy.username}'s thesis` : "Thesis"}
          {market.createdBy?.username && <HandleBadges handle={market.createdBy.username} size={11} />}
          {demo && thesis ? " · sample" : ""}
        </span>
        <span className="text-[10px] font-bold text-ink-500">{market.category}</span>
      </div>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto text-[12.5px] font-semibold leading-snug text-ink-100">
        {thesis ?? <span className="text-ink-500">No thesis posted yet.</span>}
      </div>
      <div className="mt-1 shrink-0 text-[10px] font-bold text-ink-500">
        Closes {closes.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
        {market.displayNumber ? ` · ${market.displayNumber}` : ""}
      </div>
    </div>
  );
}

/* ── Audit tab — the binary market's figures (kept for the σ/review use) ─ */

/* ── Traders drawer — the Frats leaderboard of this market's bettors ──── */

function DockMarketTradersBoard({
  market,
  rows,
  sample,
  loading,
  onClose,
}: {
  market: LivePredictionCardData;
  rows: TraderRow[];
  sample: boolean;
  loading: boolean;
  onClose: () => void;
}) {
  const demo = useDemoMode();
  const leaderRows = useMemo<RoomLeaderRow[]>(
    () =>
      rows.map((t) => {
        const pnl = t.pnlPct;
        return {
          handle: t.username,
          displayName: t.displayName ?? titleCase(t.username),
          nameSuffix: <HandleBadges handle={t.username} />,
          avatarUrl: t.avatarUrl ?? (demo ? pravatarFor(t.username, 80) : null),
          value: usd(t.stakeUsdc),
          valueSub: (
            <>
              <span className={t.side === "YES" ? "text-green-300" : "text-rose-300"}>
                {t.side}
              </span>
              {" · "}
              <span className={pnl >= 0 ? "text-green-300" : "text-rose-300"}>
                {pnl >= 0 ? "+" : ""}
                {pnl.toFixed(1)}%
              </span>
            </>
          ),
        };
      }),
    [rows, demo]
  );
  const label = market.displayNumber ?? market.category;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="dock-semi-market-traders-board">
      <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2.5 pt-3">
        <span className="ml-1 truncate text-[13px] font-extrabold tracking-tight text-white" data-testid="dock-semi-traders-title">
          {label} LEADERBOARD
        </span>
        <span className="ml-auto shrink-0 text-[10.5px] font-semibold text-ink-500">
          top traders{sample ? " · sample" : ""}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close traders"
          title="Close traders"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-ink-400">
            {loading ? "Loading traders…" : "No bets on this market yet."}
          </div>
        ) : (
          <RoomLeaderboardPanel
            title={`${label} LEADERBOARD`}
            subtitle="top traders"
            rows={leaderRows}
            hideHeader
            devWallet={
              market.escrowAddress
                ? {
                    contractAddress: market.escrowAddress,
                    address: `${market.escrowAddress.slice(0, 4)}…${market.escrowAddress.slice(-4)}`,
                    href: `https://solscan.io/account/${market.escrowAddress}`,
                    holds: `${usd(market.volumeUsdc)} vol`,
                  }
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
