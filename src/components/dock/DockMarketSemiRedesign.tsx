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
import { Flame, Heart, Megaphone, PictureInPicture2, Quote, Repeat2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { DEMO_MODE } from "@/lib/demoMode";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { EngagementButton } from "@/components/prediction-markets/MarketEngagementRow";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import { demoRoomListeners } from "@/components/launchpad/liveSpaces";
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
import { SplitRow } from "@/components/launchpad/tradeViewV2/TradeViewV2";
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
import { SevenSegLCD } from "@/components/cuecards/SevenSegLCD";
import {
  InlineTrade,
  TraderRowComponent,
  useTraders,
  type TraderRow,
} from "@/components/prediction-markets/PredictionPageRightRail";
import type { BuyFormSuccessPayload } from "@/components/prediction-markets/PredictionBuyForm";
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
  fmtUntil,
  outcomePct,
  useCreatorBadgesProbe,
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

/** A user's affiliate / Δ badges right after their @handle — the same
 *  /api/users/[handle]/badges probe the banner's creator uses (demo 404 →
 *  the demo cohort's seeded marks). Renders nothing when there are none. */
function HandleBadges({ handle, size = 12 }: { handle: string | null | undefined; size?: number }) {
  const probe = useCreatorBadgesProbe(handle ?? null);
  if (!probe || probe.badges.length === 0) return null;
  return <BadgeRow badges={probe.badges} size={size} />;
}

/** Time left until the market closes, ticking — "117d" + HH:MM:SS. */
function useCountdown(closesAt: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const ms = Math.max(0, new Date(closesAt).getTime() - now);
  // Founder: "just hours" — the hour field runs as TOTAL hours (no day
  // roll-over): 117 days reads 2831:59:45, not 117d 23:59:45.
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { ms, hours: h, clock: `${pad(h)}:${pad(m)}:${pad(sec)}`, closed: ms <= 0 };
}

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
  const { hours, clock, closed } = useCountdown(closesAt);
  return (
    <div
      className="flex shrink-0 items-center gap-1.5"
      title={closed ? "This market has closed" : `Closes ${new Date(closesAt).toLocaleString()}`}
      data-testid="dock-semi-market-countdown"
      aria-label={closed ? "Market closed" : `${hours} hours ${clock.slice(clock.indexOf(":") + 1)} until this market closes`}
      style={{ filter: "drop-shadow(0 0 8px rgba(74,222,128,.45)) drop-shadow(0 1px 3px rgba(0,0,0,.8))" }}
    >
      {closed ? (
        <span className="text-[14px] font-black uppercase tracking-wider text-green-300">Closed</span>
      ) : (
        <SevenSegLCD value={clock} color="rgba(74,222,128,.95)" height={22} />
      )}
    </div>
  );
}

/** DockFollowSubscribeButton's toast slot takes a node; the house DOM toast
 *  takes text — flatten the simple cases. */
const toastNode = (node: React.ReactNode) => {
  if (typeof node === "string" || typeof node === "number") flashItemToast(String(node));
};

/** MarketEngagementRow's rule: demo / synthetic subjects never hit the
 *  engagement or bet routes — they toggle locally. */
const isLocalOnlyMarket = (m: LivePredictionCardData) =>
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
 *  switches the token-specific copy off. */
function marketToAuditToken(market: LivePredictionCardData): Tv2TokenData {
  const base = FAKE_SIGMA_LAUNCHES[0];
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
   *  autoplay muted and advance ~22s). Empty → the plain plate. */
  ads?: AdMedia[];
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const frameH = useDockFrameHeight(frameRef);
  const isDemo = isLocalOnlyMarket(market);
  const effectiveCloses = useEffectiveClose(market.closesAt, isDemo ? market.id : null);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.id]);
  const { yes, no } = yesNo(localOutcomes);
  const yesPrice = priceOf(yes);
  const closesIn = fmtUntil(market.closesAt);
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
  const auditToken = useMemo(() => marketToAuditToken(market), [market]);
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
    DEMO_MODE &&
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
          : DEMO_MODE
            ? {
                listenerCount: demoRoomListeners(
                  market.id,
                  Number.parseFloat(market.volumeUsdc) || 0
                ),
              }
            : {}),
      },
    });
  }, [c, liveRoomCtl, liveInfo, market.id, market.volumeUsdc]);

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
  // The same sub-drawer composer serves Quote Post (QUOTE engagement) and
  // 📣 Call (POST /api/callouts, subjectKind MARKET — the real write path
  // MarketEngagementRow uses, 6h cooldown store included).
  const [composerMode, setComposerMode] = useState<"quote" | "callout">("quote");
  const [postedCalls, setPostedCalls] = useState<MarketCallRow[]>([]);
  const [reactSource, setReactSource] = useState<ReactionSource | null>(null);
  const postQuote = async () => {
    const caption = quoteText.trim();
    if (!caption || quoteBusy) return;
    if (composerMode === "callout") {
      // 📣 Call on this MARKET — optimistic row, real POST unless demo.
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
        setQuoteText("");
        setQuoteOpen(false);
        return;
      }
      setQuoteBusy(true);
      try {
        const res = await postCallout({
          subjectKind: "MARKET",
          subjectId: market.id,
          subjectName: market.question,
          quote: caption,
        });
        if (!res.ok) {
          const mins = Math.ceil(res.remainingMs / 60_000);
          flashItemToast(`On cooldown — call again in ${mins >= 60 ? `${Math.ceil(mins / 60)}h` : `${mins}m`}.`);
          return;
        }
        setPostedCalls((prev) => [row, ...prev]);
        flashItemToast(res.reward > 0 ? `Called ${side} · +${res.reward} ◆` : `Called ${side}`);
        setQuoteText("");
        setQuoteOpen(false);
      } catch {
        flashItemToast("Couldn't record that call — try again.");
      } finally {
        setQuoteBusy(false);
      }
      return;
    }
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
  }, []);
  const toggleChat = useCallback(() => {
    closeAll();
    setChatOpen((v) => !v);
    setChatEverOpen(true);
  }, [closeAll]);
  const toggleSwap = useCallback(() => {
    closeAll();
    setSwapOpen((v) => !v);
    setSwapEverOpen(true);
  }, [closeAll]);
  const toggleAudit = useCallback(() => {
    closeAll();
    setAuditOpen((v) => !v);
    setAuditEverOpen(true);
  }, [closeAll]);
  const toggleTraders = useCallback(() => {
    closeAll();
    setTradersOpen((v) => !v);
    setTradersEverOpen(true);
  }, [closeAll]);

  /* ── Tabs: Bets | Traders | Audit ──────────────────────────────────── */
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
    if (!isDemo) return { rows: bundled, sample: false };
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
  }, [tradersApi.traders, market.topTraders, market.id, market.volumeUsdc, isDemo, c.handle, yesPrice]);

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
  const handleBolt = async () => {
    if (!boltArmed) {
      armBolt();
      return;
    }
    if (boltBusy) return;
    setArmKey(null);
    const outcome = side === "YES" ? yes : no;
    if (!outcome) {
      sayBolt("No price on that side yet.");
      return;
    }
    // USD-first: the stake IS the stored dollar figure — no oracle needed
    // to state it. SOL appears only in the celebration/mark plumbing.
    const stakeUsd = quickBuy.amountUsd;
    const stakeSol = solUsd != null ? stakeUsd / solUsd : null;
    if (market.engine === "PARIMUTUEL") {
      // On-chain market: the wallet-signed sheet owns the bet.
      setSwapOpen(true);
      setSwapEverOpen(true);
      sayBolt("On-chain market — confirm the bet in the ticket.");
      return;
    }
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

  const ageLabel = market.createdAt ? tv2Ago(market.createdAt).replace(" ago", "") : null;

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
                  className="h-[32px] w-[32px] shrink-0 rounded-[8px] bg-ink-900 object-cover"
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
                setComposerMode("quote");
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
              setComposerMode("callout");
              setQuoteOpen(true);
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
                    setComposerMode("quote");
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
                setComposerMode("callout");
                setQuoteOpen(true);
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
                  setComposerMode("quote");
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
          />
        </div>

        {/* Quote composer — a sub-drawer (the token's settings-drawer tier). */}
        <SemiDrawer open={quoteOpen} testid="dock-semi-market-quote" z={35}>
          <div className="flex shrink-0 items-center gap-2 border-b border-ink-800/60 px-3 py-2">
            <div className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-white">
              {composerMode === "callout" ? `Call ${side} on this market` : "Quote this market"}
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
              placeholder={composerMode === "callout" ? `Your thesis for ${side}…` : "Your take…"}
              aria-label={composerMode === "callout" ? "Call thesis" : "Quote caption"}
              className="w-full resize-none rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-2 text-[12.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
            />
            <button
              type="button"
              disabled={quoteText.trim() === "" || quoteBusy}
              onClick={() => void postQuote()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-green-500 text-[12px] font-bold text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
            >
              <Megaphone size={13} /> {composerMode === "callout" ? `Post call · ${side}` : "Post quote"}
            </button>
          </div>
        </SemiDrawer>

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
                    <span className="text-amber-300">@{c.handle}</span>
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
        <SemiDrawer open={swapOpen} testid="dock-semi-swap-drawer">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2.5 pb-2 pt-2">
            {swapEverOpen && (
              <DockFitScale>
                <div className="mb-2 flex items-end justify-between">
                  <span
                    className="text-[26px] font-black uppercase leading-none tracking-tight text-ink-200"
                    data-testid="dock-semi-market-ticket-title"
                  >
                    Bet
                  </span>
                  <span className="text-[11px] font-bold text-ink-400">
                    Yes {outcomePct(yes)} · No {outcomePct(no)}
                  </span>
                </div>
                <InlineTrade
                  marketId={market.id}
                  outcomes={localOutcomes}
                  market={market}
                  onSuccess={(result: BuyFormSuccessPayload) => {
                    mergeOutcomes(result.market.outcomes);
                    flashItemToast(
                      `Bet $${result.stakeUsdc} @ ${Math.round(result.priceAtBet * 100)}¢`
                    );
                  }}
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
        open={swapOpen || chatOpen || auditOpen || tradersOpen || quoteOpen}
        onClose={closeAll}
      />
      <SemiBoltNotice notice={boltNotice} />
      <FastBuyCelebration fill={fastBuyFill} />
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
    </div>
  );
}

/* ── Callouts tab — THE existing CalloutsList (same bubbles), market rows ── */

export interface MarketCallRow {
  id: string;
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  priceCents: number;
  stakeUsd: number | null;
  quote: string | null;
  at: string;
}

/** Honesty: POST /api/callouts accepts MARKET subjects (the real write path
 *  used here), but no route READS a market's callouts back yet — so the list
 *  shows this session's own calls plus, for demo markets, a labelled sample
 *  cohort (with sample USD stakes); a real market with no session calls says
 *  so. The bubbles are CalloutsList's own — nothing redesigned. */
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
  const { yes } = yesNo(outcomes);
  const yesP = priceOf(yes) ?? 0.5;
  const sample = useMemo<MarketCallRow[]>(() => {
    if (!demo) return [];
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
  }, [demo, market.id, market.volumeUsdc, yesP]);
  // Price now per side (¢) — the position's return is measured against the
  // side's CURRENT price, exactly as the token row's multiple is measured
  // against the cap on screen.
  const { no } = yesNo(outcomes);
  const yesNow = Math.round(yesP * 100);
  const noNow = Math.round((priceOf(no) ?? 1 - yesP) * 100);
  const rows = useMemo<CalloutRow[]>(
    () =>
      [...posted, ...sample].map((r) => {
        const now = r.side === "YES" ? yesNow : noNow;
        const at = r.priceCents;
        const ret = at > 0 ? ((now - at) / at) * 100 : null;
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
    [posted, sample, yesNow, noNow]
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
  const yes = a.side === "YES";
  const stake = Number.parseFloat(a.stakeUsdc);
  return (
    <div
      className="flex items-center gap-2.5 border-b border-ink-800/60 px-3 py-2 transition-colors hover:bg-white/[0.03]"
      data-testid="dock-semi-market-position"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={a.avatarUrl ?? pravatarFor(a.username, 72)}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        className="shrink-0 rounded-md bg-ink-900 object-cover"
        style={{ width: 30, height: 30 }}
      />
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
  const demo = isLocalOnlyMarket(market);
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

function DockMarketAuditTab({
  market,
  outcomes,
  traders,
  tradersSample,
}: {
  market: LivePredictionCardData;
  outcomes: LivePredictionCardOutcome[];
  traders: TraderRow[];
  tradersSample: boolean;
}) {
  const { yes, no } = yesNo(outcomes);
  const yesP = priceOf(yes);
  const noP = priceOf(no);
  const closesIn = fmtUntil(market.closesAt);
  const vol = Number.parseFloat(market.volumeUsdc);
  // Liquidity: the AMM pool figure when the payload carries it, else the
  // on-chain pools (parimutuel, base units); "—" otherwise.
  const poolYes = market.poolYesRaw != null ? Number(market.poolYesRaw) : null;
  const poolNo = market.poolNoRaw != null ? Number(market.poolNoRaw) : null;
  const unit = market.currency === "SOL" ? 1e9 : 1e6;
  const liquidity =
    market.liquidityUsdc != null
      ? usd(market.liquidityUsdc)
      : poolYes != null && poolNo != null && poolYes + poolNo > 0
        ? `${auditCompact((poolYes + poolNo) / unit)} ${market.currency ?? ""}`.trim()
        : "—";
  // YES / NO stake + bettor splits from the per-market leaderboard
  // (REAL rows aggregate real stake; sample rows are labelled).
  const yesStake = traders.filter((t) => t.side === "YES").reduce((a, t) => a + (Number.parseFloat(t.stakeUsdc) || 0), 0);
  const noStake = traders.filter((t) => t.side === "NO").reduce((a, t) => a + (Number.parseFloat(t.stakeUsdc) || 0), 0);
  const yesN = traders.filter((t) => t.side === "YES").length;
  const noN = traders.filter((t) => t.side === "NO").length;
  const haveTraders = traders.length > 0;
  const tiles = [
    {
      key: "volume",
      label: "Volume",
      value: usd(Number.isFinite(vol) ? vol : null),
      hint: "Total stake traded on this market.",
    },
    {
      key: "liquidity",
      label: "Liquidity",
      value: liquidity,
      hint: "Pool depth backing the odds.",
    },
    {
      key: "closes",
      label: "Closes",
      value: closesIn ?? "closed",
      hint: `Closes ${new Date(market.closesAt).toLocaleString()}`,
    },
  ];
  return (
    <div
      className="flex h-full min-h-0 flex-col justify-between px-2.5 py-2"
      data-testid="dock-semi-market-audit-tab"
    >
      <div className="grid shrink-0 grid-cols-3 gap-1.5">
        {tiles.map((a) => (
          <div
            key={a.key}
            title={a.hint}
            className="flex h-[38px] flex-col items-center justify-center rounded-lg bg-gradient-to-b from-black/90 to-black/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
            data-testid={`dock-semi-market-tile-${a.key}`}
          >
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide leading-none text-ink-400">
              {a.label}
            </div>
            <div className="mt-1 text-[13px] font-extrabold leading-none tabular-nums text-white">
              {a.value}
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-1.5" title={tradersSample ? "Sample figures (demo market)" : "Live figures"}>
        <SplitRow
          compact
          leftVal={outcomePct(yes)}
          leftLabel="yes"
          rightVal={outcomePct(no)}
          rightLabel="no"
          leftPct={yesP != null ? yesP * 100 : 0}
          unknown={yesP == null || noP == null}
        />
        <SplitRow
          compact
          leftVal={haveTraders ? usd(yesStake) : "—"}
          leftLabel="yes stake"
          rightVal={haveTraders ? usd(noStake) : "—"}
          rightLabel="no stake"
          leftPct={yesStake + noStake > 0 ? (yesStake / (yesStake + noStake)) * 100 : 0}
          unknown={!haveTraders || yesStake + noStake === 0}
        />
        <SplitRow
          compact
          leftVal={haveTraders ? String(yesN) : "—"}
          leftLabel="yes bettors"
          rightVal={haveTraders ? String(noN) : "—"}
          rightLabel="no bettors"
          leftPct={yesN + noN > 0 ? (yesN / (yesN + noN)) * 100 : 0}
          unknown={!haveTraders}
        />
      </div>
    </div>
  );
}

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
  const leaderRows = useMemo<RoomLeaderRow[]>(
    () =>
      rows.map((t) => {
        const pnl = t.pnlPct;
        return {
          handle: t.username,
          displayName: t.displayName ?? titleCase(t.username),
          nameSuffix: <HandleBadges handle={t.username} />,
          avatarUrl: t.avatarUrl ?? (DEMO_MODE ? pravatarFor(t.username, 80) : null),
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
    [rows]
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
