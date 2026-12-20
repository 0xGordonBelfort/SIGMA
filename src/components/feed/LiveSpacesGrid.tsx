"use client";

// Renders the Live tab's grid of currently-active spaces.
// Each card shows: background image, host avatar, listener count, title.
// Cards link to /streams/[id].
//
// ── Round 39: the app-wide Live Spaces pattern ───────────────────────
// This card is the art-forward sibling of the LiveSpaceBubble (top-bar
// drawer + Docking Station module) and now speaks the same language:
//   • NO audio-vs-video split — no "Audio space"/"Video room" label, no
//     Headphones-vs-Video icon. A room is a LIVE SPACE and the people in
//     it are LISTENERS. One word, everywhere.
//   • The host avatar carries the green LIVE ring + the shared
//     `.sigma-live-pulse-green` halo from globals.css, so the ring reads
//     as live rather than as decoration.
// Everything else (art block, metric row, join behaviour) is unchanged.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  useLiveRoom,
  type LiveRoomMeta,
} from "@/components/liveroom/LiveRoomController";
import { Avatar } from "@/components/ui/Avatar";
import { Headphones, Heart, Loader2, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { MOCK_LIVE_SPACES, truncateLiveTitle } from "@/lib/mock-content";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { CuePill } from "@/components/cuecards/CreatorTokenCueCard";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import {
  seedDiamonds,
  seedHearts,
} from "@/components/launchpad/EngagementCounters";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import {
  flashItemToast,
  standardItemActions,
} from "@/components/launchpad/standardItemActions";
// App-standard heart cooldown (sigma:heart:<id> localStorage stamp, 1h
// window) — the same convention useCardEngagement / CueCardAvatar use, so
// a live-space heart behaves like every other cue heart: survives reload,
// can't be re-fired within the hour, and syncs across simultaneous mounts
// (grid + dock + timeline embed) via a window event keyed on the space id.
import { onCooldown, stamp } from "@/components/launchpad/CueCardAvatar";
// ONE key + ONE sync event per space, shared with MarketEngagementRow (the
// timeline row this card's Discover sibling renders below its art). They used
// to be private copies here, which is how the same space ended up with two
// independent cooldown windows — see spaceHeartKey's note.
import { SPACE_HEART_EVENT, spaceHeartKey } from "@/lib/heartCooldown";

const heartKey = spaceHeartKey;
const HEART_EVENT = SPACE_HEART_EVENT;

/**
 * Adapt a live space into the subject shape the timeline's ENGAGEMENT ROW
 * takes (MarketEngagementRow), so the Discover space slot can render the
 * platform-standard row — ♥ · repost · comment · 📣 · ◆ · ⋮ — under its art
 * instead of a bespoke 3-icon plate painted on it (founder 2026-08-04).
 *
 * The token slot in the same DiscoveryCard already does exactly this through
 * `launchToPredictionShape`; this is the space-shaped sibling of that adapter,
 * built on the SAME conventions:
 *
 *   • `slug` carries the LOCAL-ONLY prefix `sp-`. There is no PredictionMarket
 *     row behind a live space, so POST /api/prediction-markets/<slug>/engagement
 *     would 404 and revert every tap. isLocalOnlySubject() in
 *     MarketEngagementRow recognises the prefix and keeps the optimistic local
 *     state instead — the same contract token cue cards get from their `t-`
 *     slug. ⚠️ THIS MEANS ♥ / repost / comment / bookmark COUNTS ON A SPACE ARE
 *     NOT PERSISTED YET. The reward economy (diamond flight + PTS credit + the
 *     60-minute cooldown) is real and unchanged; only the counters are local,
 *     exactly as they already were on the on-art plate this row replaces. A
 *     real space engagement endpoint (or a CueHeart-backed ♥) replaces the
 *     prefix and nothing else here changes.
 *   • NO `tokenSubject` and NO `outcomes` — a space is neither a token nor a
 *     market, and every read site gates its YES/NO block on
 *     `outcomes.length >= 2` and its ticker/market-cap block on `tokenSubject`,
 *     so both correctly render nothing rather than inventing a price.
 *
 * ⚠️ 📣 CALL: the callout DOES persist for a space (POST /api/callouts has no
 * foreign key — it records `subjectId` + `subjectName` and pays the reward),
 * but `CalloutSubjectKind` is a Prisma enum with exactly TOKEN | MARKET, so a
 * space call is stored under MARKET. The record is real and keyed by the space
 * id; only the KIND label is coarse, and adding a SPACE member to that enum is
 * a migration, not a code change. Flagged rather than hidden.
 */
/** The room-open path for a live space, in ONE place.
 *
 *  Every space surface (this card, the Discover timeline slot's comment
 *  button, the dock module) opens the SAME v2 room through the SAME
 *  controller call — LiveRoomController.openRoom — with the SAME meta, so the
 *  room always lands on the space that was actually clicked with the right
 *  host identity and listener count. It was inlined in LiveSpaceCard.join;
 *  hoisting it is what let the comment button reuse it verbatim instead of
 *  inventing a second way in.
 *
 *  `openChat` asks the room to arrive with its Live Chat drawer pulled up —
 *  a space's reply surface. Everything else is byte-identical to the join
 *  the card body has always performed. */
export function useOpenSpaceRoom() {
  const { openRoom } = useLiveRoom();
  return useCallback(
    (
      space: LiveSpaceCardData,
      opts?: { surface?: "modal" | "dock"; openChat?: boolean }
    ) => {
      const host = space.creator;
      const meta: LiveRoomMeta = {
        title: space.title,
        hostName: host.displayName ?? host.username,
        hostUsername: host.username,
        hostUserId: host.id,
        hostAvatarUrl: host.avatarUrl,
        listenerCount: space.listenerEstimate,
      };
      openRoom(space.id, {
        // Dock-if-available (controller falls back to modal when no dock
        // column is mounted) — the same rule every other join path follows.
        surface: opts?.surface ?? "dock",
        meta,
        openChat: opts?.openChat,
      });
    },
    [openRoom]
  );
}

export function spaceToEngagementSubject(
  space: LiveSpaceCardData,
  demo: boolean
): LivePredictionCardData {
  return {
    id: space.id,
    slug: `sp-${space.id}`,
    question: space.title,
    imageUrl: space.backgroundUrl,
    category: "GENERAL",
    displayNumber: null,
    diamondReward: null,
    // Cold-render seeds — the SAME deterministic per-id seeds the on-art
    // plate showed, so moving the row below the card doesn't change a number.
    // Demo content: 0 (the truth for an un-hearted space) unless `demo`, the
    // viewer's switch.
    heartCount: seedHearts(space.id, demo),
    replyCount: 0,
    repostCount: 0,
    bookmarkCount: 0,
    shareCount: 0,
    marketType: "BINARY",
    // A live space doesn't "close" while it is live; far-future keeps any
    // pulse/countdown consumer lit rather than reading as already ended.
    closesAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
    volumeUsdc: "0",
    liquidityUsdc: null,
    outcomes: [],
    topTraders: [],
    recentActivity: [],
    chartSeries: [],
    createdBy: {
      username: space.creator.username,
      displayName: space.creator.displayName,
      avatarUrl: space.creator.avatarUrl,
    },
    createdAt: space.startedAt,
  };
}

export interface LiveSpaceCardData {
  id: string;
  title: string;
  /** Persisted broadcast medium (Stream.mode). Round 39: this no longer
   *  drives ANY Live Spaces presentation — no icon branch, no
   *  "Audio space"/"Video room" label, no watching/listening split. It is
   *  still real backend state that the live ROOM and the clip composer
   *  read, so it stays on the payload. */
  mode: "AUDIO" | "VIDEO";
  backgroundUrl: string | null;
  startedAt: string | null;
  creator: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  hosts: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }[];
  listenerEstimate: number;
  /** Whether the current viewer already has a reminder set for this space. */
  viewerHasReminder?: boolean;
  /** Set at create-time when the host opted in to "Enable Co-Pilot
   *  (Max AI)". When true, the live-room renders Max as a special
   *  speaker tile (see `<MaxCoHostTile />`) and routes the in-room
   *  chat overlay through Max's chat API. */
  coPilotEnabled?: boolean;
  /** Free-form context blurb the host seeded for Max at create time.
   *  Sent through to /api/max/chat as room-scoped context so Max's
   *  replies stay on-topic for THIS space. Not rendered on the grid. */
  coPilotContext?: string | null;
}

export function LiveSpacesGrid({
  initialSpaces,
}: {
  initialSpaces?: LiveSpaceCardData[];
}) {
  // The viewer's demo switch — the fixture grid below follows it.
  const demo = useDemoMode();
  const [spaces, setSpaces] = useState<LiveSpaceCardData[]>(
    initialSpaces ?? []
  );
  const [loading, setLoading] = useState(!initialSpaces);

  useEffect(() => {
    if (initialSpaces) return; // already provided
    fetch("/api/streams/live")
      .then((r) => r.json())
      .then((d) => {
        setSpaces(d.streams ?? []);
        setLoading(false);
      })
      // Without this, a failed initial fetch left the spinner running
      // forever — the grid never resolved to content OR an empty state.
      .catch(() => setLoading(false));
  }, [initialSpaces]);

  // Auto-refresh every 20s. Skipped while the document is hidden (a
  // backgrounded feed tab shouldn't hammer the route all night); refetches
  // immediately when the tab comes back so the grid is never stale on
  // return. Same pattern CreatorTokenTimelineList polls with.
  useEffect(() => {
    const refresh = async () => {
      try {
        const r = await fetch("/api/streams/live");
        const d = await r.json();
        setSpaces(d.streams ?? []);
      } catch {
        // A failed poll keeps the last grid; the next tick asks again.
      }
    };
    const t = window.setInterval(() => {
      if (document.hidden) return;
      void refresh();
    }, 20_000);
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 size={18} className="animate-spin text-ink-400" />
      </div>
    );
  }

  // Design-review fallback (the viewer's demo switch only): when the
  // database has no live spaces yet, render the mock fixture grid so the Live
  // tab feels alive while testing layouts. With the switch off the grid shows
  // real streams only — the rest of the component is unchanged.
  const display =
    spaces.length > 0 ? spaces : demo ? MOCK_LIVE_SPACES : [];

  if (display.length === 0) {
    return (
      <div className="px-6 py-16 text-center text-ink-400">
        No one is live right now.
      </div>
    );
  }

  return (
    <div className="-mx-4 px-4 grid grid-cols-1 sm:grid-cols-2 gap-3 py-4">
      {display.map((s) => (
        <LiveSpaceCard key={s.id} space={s} />
      ))}
    </div>
  );
}

export function LiveSpaceCard({
  space,
  context = "feed",
  hideMetrics = false,
  layout = "below",
}: {
  space: LiveSpaceCardData;
  /** "dock" opens the v2 room INSIDE the Docking Station column; "feed"
   *  (default) opens it as a mid-screen modal. */
  context?: "feed" | "dock";
  /** Skip the in-card ♥/◆/⋮ metric row. Timeline embeds pass this —
   *  the PostCard engagement bar directly below already carries the
   *  heart/diamond pair (the d49be19 de-dup convention: metrics live
   *  ONLY in the engagement row on timeline surfaces). Standalone
   *  mounts (live grid, dock module) keep the row. */
  hideMetrics?: boolean;
  /** Card shape. OPT-IN — every existing mount (live grid, dock module,
   *  launchpad drawer) stays on the default and is untouched.
   *   • "below" (DEFAULT) — round 32: clean art on top, title · host ·
   *     listeners · metrics stacked underneath.
   *   • "overlay" — the graphic-overlay grammar the timeline's OTHER cue
   *     cards use: everything painted ON the 16:9 art. Founder ask
   *     2026-08-04, for the For You "Discover" live-space slot, whose
   *     token/market siblings are already overlay cue cards. The chrome
   *     is the SAME recipe PostCard's LiveSpaceCardOverlay paints for a
   *     post-embedded space (glowing LIVE pill top-left, Headphones
   *     listener chip top-right, title centred on both axes, host row
   *     avatar/name/@handle/HOST bottom-left) so the two space cards
   *     read as one look.
   *     FOUNDER REVISION, same day: the art carries CREATOR · TITLE ·
   *     TUNED-IN COUNT and nothing else. The engagement metrics moved
   *     BELOW the card into the platform's normal timeline row — which is
   *     what `hideMetrics` is for, and what the Discover slot now passes
   *     (see FeedTabs' DiscoveryCard). The on-art plate below is kept only
   *     for a caller that wants a self-contained overlay card. */
  layout?: "below" | "overlay";
}) {
  const host = space.creator;
  const openSpaceRoom = useOpenSpaceRoom();
  // The viewer's demo switch — the seeded ♥/◆ baselines below follow it.
  const demo = useDemoMode();
  // Round 37 (item 1): the card carries the timeline metric row now —
  // ♥ first, ◆ second-to-last, ⋮ vertical last. Heart fires the
  // app-standard reward flight to the row's own ◆ counter.
  const rewards = useDiamondRewards();
  const heartRef = useRef<HTMLButtonElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartBump, setHeartBump] = useState(0);
  // Hydrate the persisted cooldown (client-only — SSR renders unhearted)
  // and follow hearts fired from OTHER mounts of the same space.
  useEffect(() => {
    if (onCooldown(heartKey(space.id))) {
      setHearted(true);
      setHeartBump(1);
    }
    const onPeerHeart = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== space.id) return;
      setHearted(true);
      setHeartBump(1);
    };
    window.addEventListener(HEART_EVENT, onPeerHeart);
    return () => window.removeEventListener(HEART_EVENT, onPeerHeart);
  }, [space.id]);
  // Seeded counts are demo content: with the switch off a space starts at 0.
  const hearts = seedHearts(space.id, demo) + heartBump;
  const diamonds = seedDiamonds(space.id, demo) + heartBump;
  const join = () =>
    openSpaceRoom(space, {
      // Dock-if-available from every context — the controller's
      // effectiveHome falls back to the modal when no dock column is
      // mounted, so this IS "dock where a dock exists, modal elsewhere".
      surface: "dock",
    });

  // ── Metric cluster (round 37): ♥ first · ◆ second-to-last · ⋮ vertical
  // last — the timeline cue-card grammar. Built ONCE here and rendered by
  // BOTH layouts so the ♥ button, the ◆ counter and their refs are
  // literally the same nodes on every shape: the reward flight always
  // originates at the real ♥ and lands on the real ◆ counter, whichever
  // card the user tapped. Only the wrapper chrome differs — `below` keeps
  // the hairline-topped content row, `overlay` wears the house art-chip
  // plate (black/60 + backdrop-blur) so the numbers stay legible on art.
  // Clicks stop here so taps never join the room by accident.
  const renderMetrics = (variant: "below" | "overlay") => (
    <div
      className={cn(
        "flex items-center gap-4",
        variant === "below"
          ? "mt-2.5 border-t border-white/[0.06] pt-2"
          : "shrink-0 rounded-lg bg-black/60 px-2 py-1.5 backdrop-blur-sm"
      )}
      data-testid="live-space-metrics"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        ref={heartRef}
        aria-pressed={hearted}
        aria-label={hearted ? "Hearted" : "Heart this space"}
        title={`${hearts.toLocaleString()} hearts`}
        onClick={() => {
          if (hearted || onCooldown(heartKey(space.id))) return;
          setHearted(true);
          setHeartBump((b) => b + 1);
          stamp(heartKey(space.id));
          window.dispatchEvent(
            new CustomEvent(HEART_EVENT, { detail: space.id })
          );
          const rect = heartRef.current?.getBoundingClientRect() ?? null;
          if (rect) {
            // Burst originates at the ♥; one diamond flies to THIS
            // card's ◆ counter (`diamondRect` — the destination since
            // the point-of-action inversion; it used to be passed as
            // `creatorRect` when that was the flight target).
            rewards?.rewardFromHeart({
              heartRect: rect,
              diamondRect: diamondRef.current?.getBoundingClientRect() ?? null,
            });
          }
        }}
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums transition-all duration-150 active:scale-90",
          hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
        )}
      >
        <Heart size={12} fill="currentColor" strokeWidth={0} />
        <span key={hearts} className="sigma-count-pop">
          {hearts.toLocaleString()}
        </span>
      </button>

      <span
        ref={diamondRef}
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300",
          // `below` is a full-width row (◆ pushed to the far right);
          // `overlay` is a compact plate where the three sit adjacent.
          variant === "below" && "ml-auto"
        )}
        title={`${diamonds.toLocaleString()} diamond reward points`}
      >
        <DiamondGlyph size={11} glow />
        <span key={diamonds} className="sigma-count-pop">
          {diamonds.toLocaleString()}
        </span>
      </span>

      {/* ⋮ — the standard six. Space-post flows aren't wired yet, so
          the unwired actions surface the house toast (flagged). */}
      <ItemActionsMenu
        label={space.title}
        triggerIconSize={14}
        actions={standardItemActions({
          onPost: () => flashItemToast("Post — coming to Live Spaces"),
          onQuotePost: () =>
            flashItemToast("Quote Post — coming to Live Spaces"),
          onSendDM: () => flashItemToast("Send via DM — coming to Live Spaces"),
          onPinLiveRoom: () =>
            flashItemToast("Pin to Live Room — coming to Live Spaces"),
          onVideoOverlay: () =>
            flashItemToast("Video Overlay — coming to Live Rooms"),
          onReactVideo: () =>
            flashItemToast("React with Video — coming to Live Spaces"),
        })}
      />
    </div>
  );

  // Shared root behaviour for both shapes — join on click, and only join
  // on Enter/Space when the CARD ITSELF is focused (the metric row stops
  // click propagation but keydowns on its ♥/⋮ still bubble here, and
  // joining on those would fire the control AND open the room in one
  // keypress — the PostCard Q-card wrapper's guard).
  const rootProps = {
    role: "button" as const,
    tabIndex: 0,
    "aria-label": `Open ${space.title} — join the live room`,
    onClick: join,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        join();
      }
    },
  };

  // ── OVERLAY SHAPE — the graphic-overlay cue card (founder 2026-08-04).
  // Chrome recipes are lifted verbatim from PostCard's LiveSpaceCardOverlay
  // LIVE branch so a space reads identically whether it arrives as a post
  // embed or as a Discover item. After the same-day revision the two are now
  // the SAME shape end to end: art carrying only creator · title · tuned-in
  // count, with the engagement row rendered BELOW it by the host (the post's
  // own engagement bar there, MarketEngagementRow in the Discover slot).
  //
  // ⚠️ TWINNED, NOT SHARED. The LIVE-pill glow, the listener chip and the
  // centred-title layer are DUPLICATED between here and
  // PostCard.LiveSpaceCardOverlay (src/components/post/PostCard.tsx, the LIVE
  // branch — the pill glow string is at PostCard.tsx:1343 and again below at
  // :452 in this file). A tweak to the space-card look must be made in BOTH.
  // Hoisting them into one shared recipe module is the right fix and was
  // deliberately NOT done in this pass: PostCard.tsx is under a concurrent
  // session's edit window and this session is limited to attribute-level
  // changes there. Do it as its own change, touching both files together.
  if (layout === "overlay") {
    return (
      <div {...rootProps} className="group block w-full cursor-pointer text-left">
        <div
          className="relative aspect-[16/9] min-h-[240px] w-full overflow-hidden rounded-2xl border border-ink-700 bg-ink-950 transition group-hover:border-white"
          style={
            space.backgroundUrl
              ? {
                  backgroundImage: `url(${space.backgroundUrl})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }
              : undefined
          }
        >
          <div
            className={cn(
              "pointer-events-none absolute inset-0",
              space.backgroundUrl
                ? "bg-gradient-to-b from-black/30 via-black/55 to-black/85"
                : "bg-gradient-to-br from-ink-700 to-ink-900"
            )}
          />
          <div className="relative flex h-full flex-col justify-between px-7 py-6">
            {/* TITLE — its own centred layer with SYMMETRIC insets, so its
                box centre is the CARD's centre on both axes while the pills
                stay pinned top-left/top-right and the host row bottom-left.
                The 76px insets clear the pill and the 44px host avatar, so a
                long title clamps to two lines instead of colliding.
                pointer-events-none keeps the layer transparent to the card. */}
            <div className="pointer-events-none absolute inset-x-7 bottom-[76px] top-[76px] flex items-center justify-center">
              <h3 className="line-clamp-2 text-center text-xl font-extrabold leading-tight tracking-tight text-white drop-shadow lg:text-4xl lg:leading-[1.1]">
                {space.title}
              </h3>
            </div>

            {/* TOP — glowing LIVE pill left · Headphones listener chip right. */}
            <div className="flex items-start justify-between gap-3">
              <span
                className="inline-flex items-center gap-1.5 self-start rounded-md bg-ink-600 px-2.5 py-1 text-[10px] font-extrabold tracking-wider text-white"
                style={{
                  boxShadow:
                    "0 0 8px rgba(74, 222, 128, 0.65), 0 0 14px rgba(74, 222, 128, 0.4)",
                }}
              >
                <span
                  className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400"
                  style={{
                    boxShadow:
                      "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
                  }}
                />
                LIVE
              </span>
              <span
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-ink-400 bg-black/60 px-3 py-1.5 text-xs font-bold tabular-nums text-white"
                title={`${space.listenerEstimate.toLocaleString()} ${
                  space.listenerEstimate === 1 ? "listener" : "listeners"
                }`}
              >
                <Headphones size={13} />
                {space.listenerEstimate.toLocaleString()}
                <span className="sr-only"> listeners</span>
              </span>
            </div>

            {/* BOTTOM — host identity block left · metric plate right (the
                slot the ENDED overlay card gives its Σ clip button). */}
            <div className="flex min-w-0 items-end justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {/* Green LIVE ring + the shared .sigma-live-pulse-green halo
                    on the WRAPPER (both are box-shadow — on one element the
                    keyframes would erase the ring). */}
                <span className="inline-flex shrink-0 rounded-lg sigma-live-pulse-green">
                  <Avatar
                    src={host.avatarUrl}
                    alt={host.username}
                    size={44}
                    className="shrink-0 ring-2 ring-green-400/80"
                  />
                </span>
                <span className="flex min-w-0 flex-col leading-tight">
                  {host.displayName && (
                    <span className="truncate text-sm font-semibold text-white">
                      {host.displayName}
                    </span>
                  )}
                  <span
                    className={cn(
                      "truncate",
                      host.displayName
                        ? "text-xs text-ink-300"
                        : "text-sm font-semibold text-white"
                    )}
                  >
                    @{host.username}
                  </span>
                </span>
                <span className="shrink-0 rounded-md border border-white/30 bg-white/10 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                  Host
                </span>
              </div>
              {!hideMetrics && renderMetrics("overlay")}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    // Round 32 (item 8, user redesign of the previously-locked card): the
    // info no longer OVERLAYS the graphic. Cue-card grammar instead — a
    // clean art block on top (cover image / gradient, nothing printed over
    // it), then title · host · listeners · badges stacked in a content
    // block underneath, exactly like the rail cards. ONE component — every
    // mount (live grid, feed items, dock module) inherits this shape.
    // Round 37: root is a div[role=button] (was <button>) so the new
    // metric row's interactive children don't nest buttons — the house
    // guard against the nested-button hydration warning.
    <div {...rootProps} className="group block w-full cursor-pointer text-left">
      {/* ── ART — clean, no overlaid info. ── */}
      <div
        className="relative aspect-[16/9] w-full overflow-hidden rounded-2xl border border-ink-700 bg-ink-950 transition group-hover:border-white"
        style={
          space.backgroundUrl
            ? {
                backgroundImage: `url(${space.backgroundUrl})`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }
            : undefined
        }
      >
        {!space.backgroundUrl && (
          <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
        )}
        {/* Status pill — the canonical CuePill, top-right of the art like
            every other cue card (green pulse dot). Replaces the bespoke
            LiveBadge that used to sit in the info row. */}
        <CuePill label="LIVE" />
      </div>

      {/* ── INFO BLOCK — plain surface below the art (V15: the art is
          the only bordered element; no card box). ── */}
      <div className="pt-3">
        <div className="flex items-center gap-2">
          {/* One word, no media fork — this is a Live Space whether the
              host is on a mic or a camera. */}
          <span className="text-[10px] uppercase text-ink-300 font-semibold tracking-wide">
            Live space
          </span>
          <span
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-white"
            title={`${space.listenerEstimate.toLocaleString()} listeners`}
          >
            <Users size={11} />
            {space.listenerEstimate}
            <span className="sr-only"> listeners</span>
          </span>
        </div>

        <h3
          className="mt-2 text-[14px] font-bold leading-snug text-white whitespace-nowrap overflow-hidden text-ellipsis"
          title={space.title}
        >
          {truncateLiveTitle(space.title)}
        </h3>

        <div className="mt-2 flex items-center gap-2">
          {/* Live host — green ring + the SHARED green pulse primitive
              (.sigma-live-pulse-green, globals.css), the same signal the
              LiveSpaceBubble avatars carry. Halo on the WRAPPER, ring on the
              Avatar: `ring-*` and the pulse are both box-shadow, so on one
              element the keyframes would win and erase the ring. */}
          <span className="inline-flex shrink-0 rounded-lg sigma-live-pulse-green">
            <Avatar
              src={host.avatarUrl}
              alt={host.username}
              size={26}
              className="ring-2 ring-green-400/80"
            />
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-white truncate leading-tight">
              {host.displayName ?? host.username}
            </div>
            <div className="text-[10px] text-ink-400 truncate leading-tight">
              {/* r22 handle cap — the same 10-char rule the token, presale
                  and market cue cards apply via CreatorRow's
                  truncateHandle, so a long handle can't push the row's
                  layout around on the narrowest mounts. */}
              @
              {host.username.length > 10
                ? `${host.username.slice(0, 10)}…`
                : host.username}
            </div>
          </div>
          {space.hosts.length > 1 && (
            <div className="ml-auto flex -space-x-2">
              {space.hosts.slice(1, 4).map((h) => (
                <Avatar
                  key={h.id}
                  src={h.avatarUrl}
                  alt={h.username}
                  size={20}
                  className="ring-2 ring-ink-800"
                />
              ))}
            </div>
          )}
        </div>

        {/* ── Metric row (round 37): ♥ first · ◆ second-to-last · ⋮
            vertical last — the timeline cue-card grammar. Rendered from
            the SHARED renderMetrics() above so the overlay shape reuses
            these exact nodes/refs. Hidden on timeline embeds
            (hideMetrics) — the post engagement bar below the card
            already carries ♥/◆. */}
        {!hideMetrics && renderMetrics("below")}
      </div>
    </div>
  );
}
