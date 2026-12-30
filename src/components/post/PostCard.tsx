"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Heart,
  Megaphone,
  MessageCircle,
  Headphones,
  Play,
  Disc,
  Repeat2,
  Quote,
  Calendar,
  Pin,
  AlertTriangle,
  Sparkles,
  Eye,
  DollarSign,
  Bell,
  Check,
  Loader2,
  Lock,
  PictureInPicture2,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { FitWidth, ThesisPair } from "@/components/thesis/ThesisBubble";
import type { ShapedThesis } from "@/lib/thesis/types";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { useQuoteCompose } from "@/components/post/QuoteComposeContext";
import { repostFailureMessage } from "@/components/post/repostFailure";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { CreatorSubscribeModal } from "@/components/creator-subs/CreatorSubscribeModal";
import {
  PostActionsMenu,
  PortalDropdown,
} from "@/components/post/PostActionsMenu";
import { ReactionButton, ReactionSummary } from "@/components/post/ReactionButton";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import {
  HostCameraPreview,
  useInViewport,
} from "@/components/post/HostCameraPreview";
import { ChartPlaceholder } from "@/components/stream/ChartPlaceholder";
import { ReplayModal } from "@/components/streams/ReplayModal";
import { ClipButton } from "@/components/post/ClipButton";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { reactionSourceFromPost } from "@/lib/reaction-sources";
import { seedFrom } from "@/lib/cuecards/seeds";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { CuePill, tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import {
  CalloutTimelineHeader,
  useTimelineCallout,
} from "@/components/feed/CalloutTimelineHeader";
import {
  TimelineLaunchCard,
  TimelineMarketCard,
} from "@/components/cuecards/TimelineCueCards";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { marketToCueVM } from "@/components/cuecards/adapters";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";
import dynamic from "next/dynamic";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";
import { CreatorChatSheet } from "@/components/prediction-markets/MarketChatAccess";
// The token Q-card's comment surface. Lazy for the same reason FeedTabs
// loads it lazily: it is large, and a timeline must not pay for a modal most
// sessions never open.
const LaunchDetailModal = dynamic(
  () =>
    import("@/components/launchpad/LaunchDetailModal").then(
      (m) => m.LaunchDetailModal
    ),
  { ssr: false }
);
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { tunedInFor } from "@/lib/mock-content";
// The phone's own card and page (the "On a phone" block inside the component).
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { Door, warmDoor } from "@/components/post/phone/door";
import { EndedRoom } from "@/components/post/phone/EndedRoom";
import { LiveRoom } from "@/components/post/phone/LiveRoom";
import { PhonePost } from "@/components/post/phone/PhonePost";
import { PhonePostPage, type PageAt } from "@/components/post/phone/PhonePostPage";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { usePostThesis } from "@/components/post/phone/usePostThesis";
import { ownReplies } from "@/components/post/phone/sampleReplies";
import type { FirstReplies } from "@/components/post/phone/useReplies";
import { Gems } from "@/components/token/phone/Gems";
import { countShort } from "@/components/token/phone/tabMath";
import { ThesisCard } from "@/components/token/phone/ThesisTab";
import x from "@/components/token/phone/tokenTabs.module.css";
import type { PostThesis } from "@/lib/thesis/tokenTheses";
// The viewer's demo switch (beta header toggle): fixture LIVE SPACE embeds
// (and a post that is nothing but one), the seeded diamond count, the Q-card
// market adapter and the TRADE-mode placeholder chart all follow it.
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { claimHeartReward, heartRewardKey } from "@/lib/heartCooldown";
import { cn } from "@/lib/utils";
import { RelativeTime } from "@/components/ui/RelativeTime";
// LIVE timeline shares open the v2 room through the SAME controller the
// canonical LiveSpaceCard uses — the overlay card below is a Link for
// new-tab semantics only; a plain click is intercepted into openRoom().
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { usePhoneRoom } from "@/components/liveroom/phone/openRoom";
import { hangInRoom, takeDown } from "@/components/liveroom/phone/pinning";
import { usePinning, type Sharer } from "@/components/liveroom/phone/roomDesk";
import { roomOf, useEnterRoom } from "@/components/liveroom/phone/useEnterRoom";
import { PinnedPost } from "@/components/post/phone/PinnedPost";

export interface LinkedStream {
  id: string;
  title: string;
  backgroundUrl: string | null;
  status: "SCHEDULED" | "LIVE" | "ENDED";
  recordingUrl: string | null;
  recordingEnabled: boolean;
  hosts: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }[];
  /** UTC ISO. Present for SCHEDULED + LIVE streams; null otherwise. */
  scheduledFor?: string | null;
  /** Audience size — LIVE streams only. Excludes hosts. */
  listenerCount?: number;
  /** Up to three audience profile pics for the stacked avatar group. */
  audience?: {
    id: string;
    username: string;
    avatarUrl: string | null;
  }[];
  /** Whether the current viewer already has a reminder set for this space. */
  viewerHasReminder?: boolean;
  /** Whether at least one host has their camera on right now. Server-
      hydrated; the card's preview component polls to keep it fresh. */
  hostCameraOn?: boolean;
  /** LiveKit identity of the host whose camera the preview should
      subscribe to. Server-hydrated; the polling loop keeps it fresh. */
  cameraHostIdentity?: string | null;
  /** LiveKit room name — needed so the preview component can mint the
      right viewer token without an extra round-trip. */
  roomName?: string | null;
  /** Current view mode the host has the room set to. Drives the cue
      card's background strategy:
        - AUDIO         → graphic only
        - STAGE/PODCAST → graphic + live camera feed
        - TRADE         → graphic + low-opacity chart overlay
      Defaults to AUDIO when missing/null so old data renders sanely. */
  viewMode?: "AUDIO" | "STAGE" | "PODCAST" | "TRADE" | null;
  /** UTC ISO, when it went live, and the most who listened at once: an ended
      room's card on the phone says both (phone/EndedRoom). A sample has
      neither. */
  startedAt?: string | null;
  peakListeners?: number | null;
}

export interface PostCardData {
  id: string;
  body: string | null;
  type: "TEXT" | "PHOTO" | "VIDEO" | "MIXED";
  createdAt: string;
  // Legacy bookmarked field — preferred path is viewer.bookmarked
  bookmarked?: boolean;
  author: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
  /** When non-null, this post is a share of a live space. */
  stream?: LinkedStream | null;
  /** When non-null, this post is a quote-post embedding another post. */
  quotedPost?: PostCardData | null;
  /** When non-null, this post is a repost/quote of a TOKEN launch.
   *  Rendered as a cue-card "Q-card" (LaunchCueCard) with a
   *  MarketEngagementRow beneath it (so the 📣 Call button shows).
   *  Phase 2: client-side rendering only — not yet persisted. */
  quotedLaunch?: FakeSigmaLaunch | null;
  /** When non-null, this post is a repost/quote of a PREDICTION
   *  MARKET. Rendered as a LivePredictionCard Q-card with a
   *  MarketEngagementRow beneath it. */
  quotedMarket?: LivePredictionCardData | null;
  media: {
    id: string;
    url: string;
    thumbnailUrl: string | null;
    kind: "image" | "video" | string;
    width: number | null;
    height: number | null;
    /** Video length in seconds when known (persisted at create). */
    durationSec?: number | null;
  }[];
  counts?: {
    likes: number;
    comments: number;
    bookmarks: number;
    reposts: number;
  };
  viewer?: {
    liked: boolean;
    bookmarked: boolean;
    reposted: boolean;
    /** Which emoji the viewer reacted with — null when not reacted.
     *  Drives the like-button's active glyph + the highlighted chip
     *  in the reaction summary row beneath the post. */
    reactionEmoji?: string | null;
  };
  /** Per-emoji breakdown of reactions on the post — drives the
   *  Facebook-style chip row beneath the engagement bar. */
  reactions?: { emoji: string; count: number }[];
  /**
   * Author moderation state — drives the 3-dot menu. Optional so callers
   * that don't need the menu (search results, embeds) can omit them.
   */
  pinnedAt?: string | null;
  highlightedAt?: string | null;
  replyAudience?: "PUBLIC" | "FOLLOWERS" | "MENTIONED";
  contentDisclosure?: "NONE" | "SENSITIVE" | "AI_GENERATED" | "GRAPHIC";
  promotionalLabel?: boolean;
  editedAt?: string | null;
  /** Set when this post is a REPLY. Replies cannot be pinned to a profile
   *  (the profile's pinned lookup reads top-level posts only), so the ⋮
   *  menu hides "Pin to profile" for them. */
  parentPostId?: string | null;
  /** Set when this entry surfaced through someone's REPOST (feeds, and the
   *  reposter's own profile timeline) — renders the "@x reposted" line. */
  repostedBy?: { username: string; displayName: string | null } | null;
  /** Creator subscriptions (phase 3): the post's content audience —
   *  "SUBSCRIBERS" shows the pill even on readable (author/subscriber)
   *  views. */
  audience?: "PUBLIC" | "SUBSCRIBERS";
  /** True when the fetch layer REDACTED this post for the viewer (body
   *  null, media urls stripped) — renders the locked card + Subscribe
   *  CTA in place of content. Counts/engagement stay live. */
  gated?: boolean;
  gate?: { priceUsd: number | null } | null;
  /** The thesis this post carries (Create Thesis), drawn under its text:
   *  the bubble, the metrics card and the market icon (designs 8 and 9). */
  thesis?: ShapedThesis | null;
  /** Fired when the user clicks the quote button — parent owns the compose modal. */
  onQuotePost?: never; // not on data; handled via prop on PostCard
}

/** Id prefixes that mark a post as a DEMO_MODE fixture with no Post row —
 *  see the isFixturePost block inside the component for what each shape is
 *  and why the list keeps growing. ADD NEW SEED SHAPES HERE, not inline:
 *  every prefix missing from this list ships as "hearts don't work". */
const FIXTURE_POST_ID_PREFIXES = [
  "__fake_",
  "p_fy_",
  "p_tr_",
  "demo-",
  "clip-post-",
];

// Memo boundary (perf, 2026-07-26): feed pagination re-renders the whole
// column 2-3x per appended page; post objects keep their identity across
// appends and FeedTabs pins onDeleted, so memo limits those renders to
// the NEW page's cards. Callers passing inline props simply opt out.
/** The fields the ⋮ menu can change on a post (edit, disclosure, label,
 *  pin, highlight, reply audience), mirrored from the PATCH response. */
export type PostLocalPatch = Partial<
  Pick<
    PostCardData,
    | "body"
    | "editedAt"
    | "contentDisclosure"
    | "promotionalLabel"
    | "pinnedAt"
    | "highlightedAt"
    | "replyAudience"
  >
>;

/** The open live room, to the post it has on the timeline (PostCard `room`). */
export interface RoomOfPost {
  /** Its comments are open. */
  open: boolean;
  onCount: (by: 1 | -1) => void;
  onBack: () => void;
}

const TOP: PageAt = { at: "post", asked: 0 };

export const PostCard = memo(function PostCard({
  post: postProp,
  onQuoteRequested,
  embedded,
  viewerUserId,
  pinnedHeader,
  onDeleted,
  onAuthorBlocked,
  sample,
  page,
  room,
  sharedBy,
  me,
}: {
  post: PostCardData;
  /** Called when the user wants to quote this post — host should open the composer */
  onQuoteRequested?: (post: PostCardData) => void;
  /** When true, render in compact "embedded inside another post" mode (no actions) */
  embedded?: boolean;
  /** Current viewer's User.id — drives the 3-dot author menu visibility. */
  viewerUserId?: string | null;
  /** When true, render a small "Pinned post" tag above the row. */
  pinnedHeader?: boolean;
  /** Called after a successful delete so client-side feeds can drop the row. */
  onDeleted?: (postId: string) => void;
  /** Called after the viewer blocks this post's author from the ⋮ menu, so
   *  client-side feeds can drop EVERY card by that author. Without it the
   *  card falls back to `onDeleted` and removes only itself. */
  onAuthorBlocked?: (authorId: string) => void;
  /** Phone only: the thesis a sample post stands for (Demo switch on). */
  sample?: PostThesis;
  /** Phone only: this is the post's own address, so the card is its page and
   *  not a row of a list. */
  page?: FirstReplies & { onBack: () => void };
  /** Phone only: the open live room's own post. No row of it is drawn; its page is the
   *  room's comments (liveroom/phone/PhoneRoom), and the card stays while that is shut,
   *  with the hearts, reposts and comments the reader gave it. */
  room?: RoomOfPost;
  /** Phone only: it hangs beside a live room's video, and this is who pinned it there
   *  (liveroom/phone/RoomReel). A page of that is drawn, and not a row. */
  sharedBy?: Sharer;
  /** Phone only: whoever reads, as what they write under a sample has them; its comments'
   *  own cards are given the same. */
  me?: PostCardData["author"];
}) {
  const phone = usePhoneLayout();
  // Edits made from the ⋮ menu (body + editedAt, disclosure, label, pin…).
  // Client-state feeds (FeedTabs) hold their post objects in useState and
  // router.refresh() never re-seeds them, so without this mirror a saved edit
  // left the OLD text on screen with no "edited" tag — and reopening Edit
  // pre-filled the stale body.
  const [localPatch, setLocalPatch] = useState<PostLocalPatch | null>(null);
  const post: PostCardData = localPatch ? { ...postProp, ...localPatch } : postProp;
  const quoteCtx = useQuoteCompose();
  // If parent didn't pass an explicit handler, fall back to the global compose context
  const handleQuoteRequest =
    onQuoteRequested ??
    ((p: PostCardData) => quoteCtx?.openQuoteModal(p));

  // Clip Studio in reaction mode over THIS post (repost menu → React).
  // State-held so the source reference stays stable while the studio is
  // open (its reset-on-open keys on the reactionTo reference).
  /** The token Q-card's comment surface — the launch's own room. */
  const [tokenChatOpen, setTokenChatOpen] = useState(false);
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  // Optimistic engagement state
  const initial = post.viewer ?? {
    liked: false,
    bookmarked: !!post.bookmarked,
    reposted: false,
    reactionEmoji: null,
  };
  const initialCounts = post.counts ?? {
    likes: 0,
    comments: 0,
    bookmarks: 0,
    reposts: 0,
  };

  // Token / prediction-market Q-card. When the post wraps a token
  // launch or a prediction market, it renders as a cue-card with
  // MarketEngagementRow instead of the regular post engagement bar.
  // Suppressed in `embedded` mode (a Q-card never nests inside
  // another quote embed).
  const quotedLaunch = post.quotedLaunch ?? null;
  const quotedMarket = post.quotedMarket ?? null;
  const isQcard = !embedded && !!(quotedLaunch || quotedMarket);
  // A thesis post (Create Thesis) draws its thesis row under the text, and
  // its ◆ takes the 📣 slot in the action row ("diamonds are the social
  // reward signal now"). Never in an embedded quote, never on a Q-card.
  const thesisRow: ShapedThesis | null = !embedded && !isQcard ? post.thesis ?? null : null;

  // Whole-Q-card click → the token's full-page trading view. Same
  // canonical URL LaunchpadPageLayout itself navigates with
  // (?token=<mint> drives the Padre-style TokenTradingView). A div
  // onClick (not a <Link>) so the cue card's inner star button can
  // stopPropagation without triggering a native anchor navigation.
  const router = useRouter();
  // Founder 2026-08-10: Q-card taps open the SEMI-EXPANDED ticket first
  // (dock or modal per the platform rule); its Expand goes to the full view.
  const { openTokenSemi, portal: tokenSemiPortal } = useOpenTokenSemi();

  // TIMELINE CALLOUT HEADER — when the author of this token Q-card genuinely
  // CALLED that token, the generic byline above the bubble is replaced by the
  // callout line (@handle · called-at MC · current MC · multiple ±%). Real
  // Callout rows only (GET /api/callouts/by-mint); null → the byline stays.
  // Called unconditionally and BEFORE the `embedded` early return so hook
  // order is stable; a null mint is the hook's documented no-fetch input, and
  // `isQcard` is already false in embedded mode.
  const timelineCallout = useTimelineCallout({
    mint: isQcard && quotedLaunch && phone === false ? quotedLaunch.mint : null,
    username: post.author.username,
    nearIso: post.createdAt,
  });

  const [liked, setLiked] = useState(initial.liked);
  const [reactionEmoji, setReactionEmoji] = useState<string | null>(
    initial.reactionEmoji ?? (initial.liked ? "❤️" : null)
  );
  const [bookmarked, setBookmarked] = useState(initial.bookmarked);
  const [reposted, setReposted] = useState(initial.reposted);
  const [likeCount, setLikeCount] = useState(initialCounts.likes);
  const [reactions, setReactions] = useState<
    { emoji: string; count: number }[]
  >(post.reactions ?? []);
  const [bookmarkCount, setBookmarkCount] = useState(initialCounts.bookmarks);
  const [repostCount, setRepostCount] = useState(initialCounts.reposts);
  /** The viewer's demo switch — the seeded diamond base just below, the
   *  Q-card market adapter and the whole-post backstop further down. */
  const demoOn = useDemoMode();

  // Diamond counter shown in the engagement row (just before the ⋮ menu, per
  // review): the cue-card economy — a fresh heart from the viewer MINTS a
  // diamond, so the count ticks up (with a sigma-count-pop) the moment they
  // react. The seeded 40–4040 base is a DEMO seam on the viewer's switch —
  // with it off every post, real or not, shows only real mints (the viewer's
  // own heart until a per-post diamond aggregate exists server-side).
  const baseDiamonds = demoOn
    ? 40 + (seedFrom(`${post.id}-diamonds`) % 4000)
    : 0;
  const diamondCount = baseDiamonds + (liked ? 1 : 0);
  const thesisDiamondCount = (thesisRow?.diamonds ?? 0) + (liked ? 1 : 0);

  // ── DIAMOND REWARD ANIMATION ────────────────────────────────────────
  // The app-wide heart reward (heart flutters up, the ◆ chip explodes,
  // one diamond flies to the viewer's footer PTS counter, one flies to
  // the post AUTHOR) — the exact same bus every other surface uses
  // (BountyCard, CreatorTokenCard, LiveCardReactions, …). It is NULL
  // outside a DiamondRewardsProvider, so every call below is optional-
  // chained: a surface that doesn't mount the bus simply gets no FX
  // instead of a crash.
  const rewards = useDiamondRewards();
  /** The ◆ chip in the engagement row — origin of the explosion. */
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  /** The author's @handle in the byline — the reward's second
   *  destination (the creator's diamond). */
  const creatorRef = useRef<HTMLSpanElement>(null);

  /**
   * Fire the reward — ONLY on a genuine no-react → reacted transition.
   *
   * This is the single most important correctness rule on this card.
   * The points engine (src/lib/points.ts) is DERIVED: the liker earns
   * from `like.count({ where: { userId } })` and the author earns from
   * the likes-RECEIVED aggregate. Both read the SAME single Like row,
   * and POST /api/posts/[id]/like UPSERTS one row per (user, post).
   * So swapping ❤️ → 🔥 mints nothing new, and neither does un-reacting
   * and re-reacting the same row. Animating either one would promise a
   * diamond the engine will never pay.
   */
  /** The author's @handle rect, measured at press time. Handed to the
   *  Q-card's MarketEngagementRow so ITS heart sends the creator diamond
   *  to the same place this card's own heart does. Returns null when the
   *  byline was replaced by the callout header (no handle span) — the
   *  bus then simply skips the creator leg. */
  const getCreatorRect = () =>
    creatorRef.current?.getBoundingClientRect() ?? null;
  /** The same two on a phone, in the row and on the post's page. */
  const rowGems = useRef<HTMLSpanElement>(null);
  const rowHandle = useRef<HTMLSpanElement>(null);
  const pageGems = useRef<HTMLSpanElement>(null);
  const pageHandle = useRef<HTMLSpanElement>(null);
  /** On a phone: the heart's diamond is on its way to the ◆, whose count goes
   *  up when it is there. Only the last one sent counts: `flight` is its number,
   *  and moves on when the heart is taken back or refused. */
  const [inAir, setInAir] = useState(false);
  const flight = useRef(0);
  const ground = () => {
    flight.current += 1;
    setInAir(false);
  };

  function fireHeartReward(heartRect: DOMRect | null | undefined) {
    if (!rewards || !heartRect) return;
    // 60-MINUTE COOLDOWN (founder, 2026-08-03) — the app-standard
    // sigma:heart:<…> window, claimed only after the guards above so a tap
    // that could not animate anyway never burns it. The LIKE is untouched:
    // the optimistic state, the emoji chips and the POST all still run.
    // Only the flyer + the footer PTS bonus are withheld, which is exactly
    // the drift the derived points engine never pays for (see the doc
    // comment on setReaction and src/lib/heartCooldown.ts).
    const first = claimHeartReward(heartRewardKey("post", post.id, viewerUserId));
    if (phone || shown) {
      // A phone has its diamonds on every heart that is given ("every time
      // someone hearts a post", founder, 2026-12-30): the hour is only the
      // reader's own total's there.
      const mine = (flight.current += 1);
      setInAir(true);
      rewards.rewardFromHeart({
        heartRect,
        diamondRect: (shown ? pageGems : rowGems).current?.querySelector("svg")?.getBoundingClientRect() ?? null,
        creatorRect: (shown ? pageHandle : rowHandle).current?.getBoundingClientRect() ?? null,
        amount: 1,
        uncredited: !first,
        onLand: () => {
          if (flight.current !== mine) return false;
          setInAir(false);
          return true;
        },
      });
      return;
    }
    if (!first) return;
    rewards.rewardFromHeart({
      heartRect,
      diamondRect: diamondChipRef.current?.getBoundingClientRect() ?? null,
      creatorRect: creatorRef.current?.getBoundingClientRect() ?? null,
      amount: 1,
    });
  }

  async function toggleBookmark() {
    const next = !bookmarked;
    setBookmarked(next);
    setBookmarkCount((c) => c + (next ? 1 : -1));
    if (isFixturePost) return; // no DB row to write against
    try {
      const res = await fetch("/api/bookmarks", {
        method: next ? "POST" : "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ postId: post.id }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setBookmarked(!next);
      setBookmarkCount((c) => c - (next ? 1 : -1));
    }
  }

  /** Mutate the local chip array — bumps target emoji + decrements
   *  the previous one. Used for both setReaction and clearReaction. */
  function adjustReactionRow(prev: string | null, next: string | null) {
    setReactions((rows) => {
      const map = new Map(rows.map((r) => [r.emoji, r.count]));
      if (prev) map.set(prev, Math.max(0, (map.get(prev) ?? 0) - 1));
      if (next) map.set(next, (map.get(next) ?? 0) + 1);
      return Array.from(map.entries())
        .map(([emoji, count]) => ({ emoji, count }))
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count);
    });
  }

  // DEMO_MODE fixture posts (buildFakeEndedPosts → "__fake_…" ids) have no
  // Post row, so every engagement POST against them fails on the FK and the
  // optimistic state rolls back — the "hearts don't work on my profile"
  // report on any demo build. Treat them as local-only, the same seam
  // MarketEngagementRow uses for `t-` token subjects.
  // Fixture ids come in TWO shapes and the guard originally covered only the
  // first: buildFakeEndedPosts uses "__fake_…" (profile) and MOCK_FOR_YOU_POSTS
  // uses "p_fy_…" (For You). The p_fy_ posts therefore still POSTed to
  // /api/posts/p_fy_1/like, which 404s, so hearts/bookmarks/reposts landed
  // optimistically and then rolled back — the original "hearts don't work"
  // symptom, on any demo build.
  // THIRD shape, found while wiring the like reward: the DEMO PERSONA
  // posts (src/lib/profile-demo.ts → "demo-profile-…", plus the
  // "demo-callout-…" / "demo-qcard-…" / "demo-market-…" siblings) render
  // on the PROFILE timeline — the exact surface the reward work had to
  // cover — and they have no Post row either. They were still POSTing to
  // /api/posts/demo-profile-…/like, which answers 404 (401 on the
  // unauthenticated /preview), so the heart lit up and then bounced
  // straight back: "hearts don't work on my profile", third variant.
  // FOURTH and FIFTH shapes, both merged into the For You / Following seed
  // by FeedTabs' DEMO_TIMELINE_TAIL: MOCK_TRENDING_POSTS ("p_tr_…") and the
  // MOCK_CLIPS timeline posts ("clip-post-…"). Same 404-then-rollback as the
  // three above — src/lib/bookmarks/demoBookmarks.ts had been re-issuing its
  // trending picks under "__fake_bm_" ids purely to dodge this gap.
  // Real Post ids are Prisma cuids, so no genuine row can collide with
  // these prefixes (a cuid is [a-z0-9] only — no underscore, no hyphen).
  const isFixturePost = FIXTURE_POST_ID_PREFIXES.some((p) =>
    post.id.startsWith(p)
  );

  /** Destination of every "open this post" affordance (Reply, and the quote
   *  embed's own frame). Null on a fixture post: /posts/[id] resolves the id
   *  against the Post table and notFound()s when it misses, so a link there
   *  is a guaranteed 404 on the seeded feed. */
  const replyHref = isFixturePost ? null : `/posts/${post.id}`;

  /** Set the viewer's reaction to `next` — replaces the current emoji
   *  if any. The total like count only changes when going from no-react
   *  to react (or react to no-react via clearReaction). */
  async function setReaction(next: string, heartRect?: DOMRect | null) {
    const wasLiked = liked;
    const prev = reactionEmoji;
    // Optimistic
    setLiked(true);
    setReactionEmoji(next);
    if (!wasLiked) setLikeCount((c) => c + 1);
    adjustReactionRow(prev, next);
    // Reward fires on the ADD only (see fireHeartReward). An emoji SWAP
    // on an already-liked post lands here too — `wasLiked` is what keeps
    // it from minting a second diamond, and the 60-minute cooldown inside
    // fireHeartReward covers the unlike → re-like case. Fired optimistically, before the
    // round-trip, so the animation is instant rather than waiting on the
    // network (the same order every other reward surface uses).
    if (!wasLiked) fireHeartReward(heartRect);
    if (isFixturePost) return; // no DB row to write against
    try {
      const res = await fetch(`/api/posts/${post.id}/like`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ emoji: next }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      // Reconcile the count + chip row to the server's canonical state
      // — covers race conditions when other viewers reacted simultaneously.
      if (typeof data.count === "number") setLikeCount(data.count);
      if (Array.isArray(data.breakdown)) setReactions(data.breakdown);
    } catch {
      // Roll back optimistic state on failure.
      if (!wasLiked) ground();
      setLiked(wasLiked);
      setReactionEmoji(prev);
      if (!wasLiked) setLikeCount((c) => c - 1);
      adjustReactionRow(next, prev);
    }
  }

  /** Remove the viewer's reaction entirely. */
  async function clearReaction() {
    if (!liked) return;
    ground();
    if (isFixturePost) {
      // Local-only: mirror the optimistic clear without a doomed roundtrip.
      setLiked(false);
      const prev = reactionEmoji;
      setReactionEmoji(null);
      setLikeCount((c) => Math.max(0, c - 1));
      adjustReactionRow(prev, null);
      return;
    }
    const prev = reactionEmoji;
    setLiked(false);
    setReactionEmoji(null);
    setLikeCount((c) => c - 1);
    adjustReactionRow(prev, null);
    try {
      const res = await fetch(`/api/posts/${post.id}/like`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (typeof data.count === "number") setLikeCount(data.count);
      if (Array.isArray(data.breakdown)) setReactions(data.breakdown);
    } catch {
      setLiked(true);
      setReactionEmoji(prev);
      setLikeCount((c) => c + 1);
      adjustReactionRow(null, prev);
    }
  }

  async function toggleRepost() {
    const next = !reposted;
    setReposted(next);
    setRepostCount((c) => c + (next ? 1 : -1));
    if (isFixturePost) return; // no DB row to write against
    // A refusal used to roll the ⇄ back with no word at all, so a block
    // (403 BLOCKED) or a post the viewer may not read (404) looked like a tap
    // that didn't register — and invited the retry that can never succeed.
    // Roll back AND say why.
    let message: string;
    try {
      const res = await fetch(`/api/posts/${post.id}/repost`, {
        method: next ? "POST" : "DELETE",
      });
      if (res.ok) return;
      const code = ((await res.json().catch(() => null)) as {
        error?: unknown;
      } | null)?.error;
      message = repostFailureMessage(res.status, code, { undo: !next });
    } catch {
      message = next
        ? "Couldn't repost — check your connection."
        : "Couldn't undo the repost — check your connection.";
    }
    setReposted(!next);
    setRepostCount((c) => c - (next ? 1 : -1));
    flashItemToast(message);
  }

  // ── ON A PHONE ──
  // Founder, 2026-12-25, of the picture of the approved card on the timeline:
  // "the timeline thesis and token look via posts look like number 3 (all of
  // them look this way)". Below `lg` the post is that row (post/phone), with
  // this card's own state and actions behind its buttons. Where a tap goes, in
  // the founder's words of the same day:
  //   "if they click on the token graphic or thesis market it's supposed to
  //    take them direct to the chart with that token or that market tee'd up
  //    and ready to trade instantly"                               → door
  //   "if they tap out the text it could let them view post and comments"
  //                                                                → screen
  //   "If the[y] click in comments … to [the] comment section with reply bar
  //    ready to go"                             → screen, in the reply box
  const under = usePostThesis({
    post,
    thesis: thesisRow,
    launch: embedded ? null : quotedLaunch,
    sample,
    on: phone === true && !embedded,
    real: !isFixturePost,
  });
  const { card, reload: reloadCard } = under;
  const [screen, setScreen] = useState<PageAt | null>(page ? { at: "post", asked: 0 } : null);
  const [door, setDoor] = useState<DoorAsk | null>(null);
  const pinning = usePinning(post.id, post.stream?.id, isFixturePost);
  const shown = room ? (room.open ? (screen ?? TOP) : null) : screen;
  const [repliesHere, setRepliesHere] = useState(() => ownReplies(post.id).length);
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const closeDoor = useCallback(() => {
    setDoor(null);
    // It may have been bought there, or a market seeded.
    reloadCard();
  }, [reloadCard]);
  const roomBack = room?.onBack;
  const closeScreen = useCallback(() => {
    setScreen(null);
    roomBack?.();
  }, [roomBack]);
  const roomCount = room?.onCount;
  const countReply = useCallback(
    (by: 1 | -1) => {
      setRepliesHere((n) => n + by);
      roomCount?.(by);
    },
    [roomCount]
  );
  const onPerp = card?.thesis.assetClass === "PERP";
  const toOpen = under.seen && !card?.href;
  useEffect(() => {
    if (toOpen) warmDoor(onPerp);
  }, [toOpen, onPerp]);

  // Whole-post backstop for the viewer's demo switch, after every hook
  // (hook order). LiveSpaceCardOverlay drops a fixture space's EMBED when
  // the switch is off, but a fixture post whose only content IS that embed
  // (buildFakeEndedPosts' `__fake_ended_*` shares: no body, no media, no
  // quote) would then draw as an empty shell — author row, a months-old
  // date and a bare engagement bar. Any caller that still hands one in
  // with the switch off gets nothing instead. A post with anything else
  // to show keeps rendering; only its embed goes. Same for a share whose
  // fixture subject never resolved at all: a ⇄ repost of a fixture token
  // (`quotedLaunchMint` only — shapePosts resolves fixture mints for the
  // switch only) or of a demo room (no Stream row, so `stream` is null)
  // arrives with nothing to draw.
  if (
    !demoOn &&
    // An EMBEDDED quote is shaped with no stream and no quoted launch, so a
    // quote of a real go-live post or token repost arrives bare and must
    // still draw; only a top-level card with nothing to show is dropped.
    (post.stream ? isDemoRoomId(post.stream.id) : !embedded) &&
    !post.body &&
    post.media.length === 0 &&
    !post.quotedPost &&
    !post.quotedLaunch &&
    !post.quotedMarket &&
    !post.gated
  ) {
    return null;
  }

  // Embedded variant — used inside a quote post. Skip action buttons.
  if (embedded) {
    const openQuoted = () => {
      if (replyHref) router.push(replyHref);
    };
    return (
      // role="link" rather than an <a>: the embed can contain a <video> with
      // native controls, and inside an anchor every play/pause/scrub click
      // bubbles into a navigation instead. Same seam the quoted-launch cue
      // card above uses — inner controls stop propagation, the frame doesn't.
      // Target is the QUOTED POST (X convention), not its author's profile;
      // a fixture quote has no detail page, so it stays inert there.
      <div
        role={replyHref ? "link" : undefined}
        tabIndex={replyHref ? 0 : undefined}
        aria-label={
          replyHref
            ? `Open @${post.author.username}'s quoted post`
            : undefined
        }
        onClick={replyHref ? openQuoted : undefined}
        onKeyDown={
          replyHref
            ? (e) => {
                // Only Enter pressed ON the frame itself — a keypress aimed at
                // the embedded video's controls bubbles here too.
                if (e.key === "Enter" && e.target === e.currentTarget)
                  openQuoted();
              }
            : undefined
        }
        className={cn(
          "block mt-3 rounded-2xl border border-ink-600 px-3 py-2.5 transition",
          replyHref && "cursor-pointer hover:bg-ink-800/40"
        )}
      >
        <div className="flex items-center gap-2 text-xs">
          {/* The quote frame is a clickable div (not an anchor), so the
              author's graphic can carry its own profile link (beta item 7);
              Avatar stops the click before it reaches openQuoted. */}
          <Avatar
            src={post.author.avatarUrl}
            alt={post.author.username}
            size={32}
            profileHandle={post.author.username}
          />
          <span className="font-bold text-white truncate">
            {post.author.displayName ?? post.author.username}
          </span>
          <span className="text-ink-400 truncate">@{post.author.username}</span>
          <span className="text-ink-500">·</span>
          <RelativeTime date={post.createdAt} className="text-ink-400" />
        </div>
        {/* Gated embed — compact lock note (the quoted content was
            redacted server-side; the full lock wall lives on the
            top-level card, not inside quote frames). */}
        {post.gated && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-green-500/30 bg-green-500/5 px-3 py-2 text-[12px] text-green-300 font-semibold">
            <Lock size={12} />
            Subscribers only
            {post.gate?.priceUsd != null && ` · $${post.gate.priceUsd}/mo`}
          </div>
        )}
        {post.body && (
          <p className="mt-1 text-sm text-ink-100 whitespace-pre-wrap break-words line-clamp-4">
            {post.body}
          </p>
        )}
        {!post.gated && post.media.length > 0 && (
          <div className="mt-2 rounded-xl overflow-hidden border border-ink-600 aspect-video relative bg-ink-800">
            <DisclosureMediaCover disclosure={post.contentDisclosure}>
            {post.media[0].kind === "video" ? (
              <video
                src={post.media[0].url}
                poster={post.media[0].thumbnailUrl ?? undefined}
                className="w-full h-full object-cover"
                controls
                playsInline
                // Play/pause/scrub clicks land on the <video>; keep them out of
                // the frame's navigation handler. (Tapping the image branch
                // still opens the quoted post — only the controls are exempt.)
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <Image
                src={post.media[0].url}
                alt=""
                fill
                sizes="(max-width: 768px) 100vw, 600px"
                className="object-cover"
              />
            )}
            </DisclosureMediaCover>
          </div>
        )}
      </div>
    );
  }

  // The parts of a post that a phone draws as a desktop does.
  /* Disclosure + promotional pills — sit between the byline and the
     body so they're impossible to miss. The Subscribers pill
     marks readable subscriber-only posts (author / subscriber
     view); gated viewers get the full lock card below instead. */
  const pills =
    (post.contentDisclosure && post.contentDisclosure !== "NONE") ||
    post.promotionalLabel ||
    (post.audience === "SUBSCRIBERS" && !post.gated) ? (
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {post.audience === "SUBSCRIBERS" && !post.gated && (
          <DisclosurePill
            icon={<Lock size={11} />}
            label="Subscribers"
            className="border-green-500/50 text-green-300 bg-green-500/10"
          />
        )}
        {post.contentDisclosure === "SENSITIVE" && (
          <DisclosurePill
            icon={<Eye size={11} />}
            label="Sensitive content"
            className="border-amber-500/50 text-amber-300 bg-amber-500/10"
          />
        )}
        {post.contentDisclosure === "AI_GENERATED" && (
          <DisclosurePill
            icon={<Sparkles size={11} />}
            label="AI-generated"
            className="border-violet-500/50 text-violet-300 bg-violet-500/10"
          />
        )}
        {post.contentDisclosure === "GRAPHIC" && (
          <DisclosurePill
            icon={<AlertTriangle size={11} />}
            label="Graphic content"
            className="border-red-500/50 text-red-300 bg-red-500/10"
          />
        )}
        {post.promotionalLabel && (
          <DisclosurePill
            icon={<DollarSign size={11} />}
            label="Paid promotion · Disclosed by author"
            className="border-ink-400 text-ink-200 bg-ink-800"
          />
        )}
      </div>
    ) : null;

  /* Live-space share card */
  const spaceCard = (onPhone = false) => !isQcard && post.stream && (
    <LiveSpaceCardOverlay
      phone={onPhone}
      postedAt={post.createdAt}
      author={post.author}
      stream={post.stream}
      // Un-setting a reminder DELETES the auto-created reminder post
      // server-side. When the deleted post IS this bubble, drop it the
      // same way PostActionsMenu's delete does — otherwise it stays
      // rendered and interactive over a row that no longer exists.
      onReminderRemoved={
        onDeleted
          ? (deletedPostId) => {
              if (deletedPostId === post.id) onDeleted(post.id);
            }
          : undefined
      }
    />
  );

  const media = !post.gated && !isQcard && post.media.length > 0 && (
    <DisclosureMediaCover
      disclosure={post.contentDisclosure}
      className="mt-3 rounded-2xl overflow-hidden border border-ink-600 aspect-video"
    >
    <div
      className={cn(
        "mt-3 grid gap-1 rounded-2xl overflow-hidden border border-ink-600",
        post.media.length === 1 && "grid-cols-1",
        post.media.length === 2 && "grid-cols-2",
        post.media.length === 3 && "grid-cols-2",
        post.media.length >= 4 && "grid-cols-2"
      )}
    >
      {post.media.slice(0, 4).map((m) => (
        <div
          key={m.id}
          className="relative bg-ink-800 aspect-video"
        >
          {m.kind === "video" ? (
            <video
              src={m.url}
              poster={m.thumbnailUrl ?? undefined}
              controls
              playsInline
              className="w-full h-full object-cover"
            />
          ) : (
            <Image
              src={m.url}
              alt=""
              fill
              sizes="(max-width: 768px) 100vw, 600px"
              className="object-cover"
            />
          )}
        </div>
      ))}
    </div>
    </DisclosureMediaCover>
  );

  const actionsMenu = (onPhone = false) => (
    <PostActionsMenu
      phone={onPhone}
      postId={post.id}
      authorId={post.author.id}
      authorUsername={post.author.username}
      isReply={!!post.parentPostId}
      onPostUpdated={(next) =>
        setLocalPatch((cur) => ({ ...(cur ?? {}), ...next }))
      }
      // Blocking is only offered on real rows (a fixture author
      // has no User row for the block route to resolve).
      onAuthorBlocked={
        isFixturePost
          ? undefined
          : () => {
              if (onAuthorBlocked) onAuthorBlocked(post.author.id);
              else onDeleted?.(post.id);
            }
      }
      body={post.body}
      createdAt={post.createdAt}
      viewerUserId={viewerUserId}
      pinnedAt={post.pinnedAt}
      highlightedAt={post.highlightedAt}
      replyAudience={post.replyAudience}
      contentDisclosure={post.contentDisclosure}
      promotionalLabel={post.promotionalLabel}
      // "View analytics" / "View interactions" both route to a
      // /posts/[id]/… page that findUnique()s the id and
      // notFound()s when it misses — so on a fixture post they
      // are dead-end 404s. Same gate the Reply link uses.
      analyticsAvailable={!isFixturePost}
      // Bookmark moved OUT of the engagement row and into
      // this menu (founder, 2026-08-03). Same toggle, same
      // amber active state, same count — new home.
      bookmarked={bookmarked}
      bookmarkCount={bookmarkCount}
      onToggleBookmark={toggleBookmark}
      livePin={
        onPhone && pinning
          ? {
              on: pinning === "unpin",
              toggle: () =>
                pinning === "unpin"
                  ? takeDown(post.id)
                  : hangInRoom(post, sample),
            }
          : undefined
      }
      onDeleted={
        onDeleted ? () => onDeleted(post.id) : undefined
      }
    />
  );

  // The phone's row, and the post's page over it. Both stand hidden beside the
  // desktop's until the width is known (usePhoneLayout).
  if (phone !== false) {
    const comments = Math.max(0, initialCounts.comments + repliesHere);
    // ◆ is what the post has earned: one for every heart on it, whoever gave it
    // (a heart is a recorded point, lib/points), and a thesis's own besides. No
    // number at zero, and none made up for a reply. A sample has its own figure,
    // and the viewer's heart on top. While a heart's diamond is on its way there,
    // it is not counted yet.
    const given = sample || isFixturePost ? Number(liked) : likeCount;
    const own = sample ? sample.thesis.diamonds : thesisRow ? thesisRow.diamonds : post.parentPostId ? 0 : baseDiamonds;
    const gems = own + given - (inAir && liked ? 1 : 0);
    const openScreen = (at: PageAt["at"]) => {
      under.near.current?.querySelectorAll("video").forEach((v) => v.pause());
      // Under a live room's video the keyboard leaves no more than a strip: what nobody has
      // answered yet stands in it, and not its empty list.
      const first = at === "comments" && comments === 0 && document.documentElement.dataset.liveRoom !== undefined ? "post" : at;
      // Now, and not on the next render: a phone brings its keyboard up only
      // for a box that is entered inside the tap itself.
      flushSync(() => setScreen((was) => ({ at: first, asked: (was?.asked ?? 0) + 1 })));
      if (at === "comments") replyBox.current?.focus({ preventScroll: true });
    };
    const enter = (to: DoorAsk["to"]) => () => {
      if (!card) return;
      if (card.href) router.push(card.href);
      else setDoor({ to, card, launch: sample ? undefined : quotedLaunch ?? undefined });
    };
    const thesisCard = card ? (
      <ThesisCard
        t={card.thesis}
        priceUsd={card.priceUsd}
        capUsd={card.capUsd}
        always
        shared={card.shared}
        canSeed={!card.waiting}
        on={{ onToken: enter("chart"), onMarket: enter("market"), onSeed: enter("seed") }}
      />
    ) : null;
    const phonePost = (on: "row" | "page") => (
      <PhonePost
        post={post}
        pinned={pinnedHeader}
        rowRef={on === "row" || page || room ? under.near : undefined}
        handleRef={on === "row" ? rowHandle : pageHandle}
        pills={pills}
        onOpen={on === "row" ? () => openScreen("post") : undefined}
        acts={
          <div className={x.acts}>
            <ReactionButton
              phone
              liked={liked}
              reactionEmoji={reactionEmoji}
              count={likeCount}
              onSetReaction={(e, rect) => void setReaction(e, rect)}
              onClear={() => void clearReaction()}
            />
            <button type="button" className={x.act} aria-label={`Comments, ${comments}`} onClick={() => openScreen("comments")}>
              <MessageCircle size={16} strokeWidth={2} aria-hidden="true" />
              {comments > 0 && <span className="tabular-nums">{countShort(comments)}</span>}
            </button>
            <RepostMenu
              phone
              reposted={reposted}
              count={repostCount}
              onRepost={toggleRepost}
              onQuote={() => handleQuoteRequest(post)}
              canQuote={!isFixturePost}
              onReact={() => setReactSource(reactionSourceFromPost(post))}
            />
            <Gems at={on === "row" ? rowGems : pageGems} count={gems} />
            {actionsMenu(true)}
          </div>
        }
      >
        {post.gated && <GatedContentWall post={post} />}
        {thesisCard}
        {spaceCard(true)}
        {!isQcard && post.quotedPost && <PostCard post={post.quotedPost} embedded />}
        {media}
        {on === "page" && <ReactionSummary reactions={reactions} viewerEmoji={reactionEmoji} />}
      </PhonePost>
    );
    const onPhone = (
      <>
        {page || room ? null : sharedBy ? (
          <PinnedPost post={post} by={sharedBy} at={under.near} card={thesisCard} menu={actionsMenu(true)} onOpen={() => openScreen("post")} />
        ) : (
          phonePost("row")
        )}
        {/* Before the page under it, which holds the last scroll lock. */}
        {door && <Door.Component ask={door} onGone={closeDoor} />}
        {shown && (
          <PhonePostPage
            post={post}
            page={shown}
            replyBox={replyBox}
            signedIn={!!viewerUserId}
            sample={isFixturePost}
            first={page}
            room={!!room}
            me={me}
            onCount={countReply}
            onClose={page ? page.onBack : closeScreen}
            reply={(r, onGone) => <PostCard key={r.id} post={r} viewerUserId={viewerUserId} onDeleted={onGone} me={me} />}
          >
            {phonePost("page")}
          </PhonePostPage>
        )}
        <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
      </>
    );
    if (phone || page || room || sharedBy) return onPhone;
    return (
      <>
        <div className="lg:hidden">{onPhone}</div>
        <div className="max-lg:hidden">{onDesktop()}</div>
      </>
    );
  }
  return onDesktop();

  // The desktop's card.
  function onDesktop() {
  return (
    <article className="border-b border-ink-600 px-4 py-3 hover:bg-ink-800/30 transition">
      {!embedded && post.repostedBy && (
        <div className="ml-14 -mt-0.5 mb-1 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-ink-400">
          <Repeat2 size={11} />
          <Link
            href={`/profile/${post.repostedBy.username}`}
            className="hover:text-white hover:underline"
          >
            {post.repostedBy.displayName ?? `@${post.repostedBy.username}`}
          </Link>{" "}
          reposted
        </div>
      )}
      {pinnedHeader && (
        <div className="ml-14 -mt-0.5 mb-1 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-ink-400">
          <Pin size={11} /> Pinned post
        </div>
      )}
      <div className="flex gap-3">
        <Link href={`/profile/${post.author.username}`} className="shrink-0">
          <Avatar src={post.author.avatarUrl} alt={post.author.username} size={44} />
        </Link>

        <div className="flex-1 min-w-0">
          {/* HEADER ABOVE THE BUBBLE. A token Q-card whose author really
              called that token gets the CALLOUT line instead of the generic
              byline: one line, @handle (green, hover bubble, real profile
              link) on the left, called-at MC / current MC / multiple ±% on
              the right. Everything else — and any Q-card with no matching
              Callout row — keeps the standard byline below. The post's own
              timestamp moves into the callout line's tooltips (the call's
              age is the relevant clock there). */}
          {timelineCallout && quotedLaunch ? (
            <CalloutTimelineHeader
              launch={quotedLaunch}
              callout={timelineCallout}
              badges={post.author.badges}
            />
          ) : (
            <div className="flex items-center gap-1 text-sm">
              <Link
                href={`/profile/${post.author.username}`}
                className="font-bold text-white hover:underline"
              >
                {post.author.displayName ?? post.author.username}
              </Link>
              {post.author.badges && post.author.badges.length > 0 && (
                <BadgeRow badges={post.author.badges} size={14} />
              )}
              {/* The author's handle IS the reward's creator target —
                  one diamond flies here on a like (creatorRect). */}
              <span ref={creatorRef} className="text-ink-400">
                @{post.author.username}
              </span>
              <span className="text-ink-400">·</span>
              <RelativeTime date={post.createdAt} className="text-ink-400" />
              {post.editedAt && (
                <span
                  className="text-ink-500 italic"
                  title={`Edited ${new Date(post.editedAt).toLocaleString()}`}
                >
                  · edited
                </span>
              )}
            </div>
          )}

          {pills}

          {/* Locked content — the fetch layer stripped body/media for
              this viewer; render the lock wall in their place. The
              engagement bar below stays live (counts intact). */}
          {post.gated && <GatedContentWall post={post} />}

          {post.body && (
            <p
              className={cn(
                "mt-1 text-white whitespace-pre-wrap break-words",
                thesisRow && "text-[15px] font-medium leading-[22px] [text-wrap:balance]"
              )}
            >
              {post.body}
            </p>
          )}

          {/* The thesis under its text: the bubble, then 5 px under it the
              metrics card with the market icon at its right. One block,
              scaled by one factor in a column narrower than its 592 px. */}
          {thesisRow && (
            <div className="mt-2">
              <FitWidth>
                <ThesisPair thesis={thesisRow} />
              </FitWidth>
            </div>
          )}

          {/* Token / pre-sale / prediction-market Q-card. The quoter's
              text (if any) sits above via the body block, then the
              HORIZONTAL timeline cue card (TimelineLaunchCard /
              TimelineMarketCard — cuecards layout="timeline": clean art
              square left, content column right, ◆/♥ reactions bottom),
              inside a padded border frame that sizes to its own content.
              MarketEngagementRow sits beneath so the 📣 Call button
              appears in the engagement bar. */}
          {isQcard && (
            <div className="mt-3">
              {quotedLaunch ? (
                <div
                  role="link"
                  tabIndex={0}
                  aria-label={`Open ${quotedLaunch.ticker} on the launchpad`}
                  // Round 28 (user) → amended 2026-08-10: quoted Q-cards
                  // open the semi-expanded ticket first (dock where a dock
                  // column exists, TakeoverModalShell elsewhere); the
                  // ticket's Expand lands on the V2 trade view.
                  onClick={(e) => {
                    // {tokenSemiPortal} mounts TakeoverModalShell on <body>,
                    // but its clicks (✕, backdrop) bubble through the REACT
                    // tree back to this wrapper — without this guard every
                    // dismiss instantly reopened the ticket.
                    if (!e.currentTarget.contains(e.target as Node)) return;
                    // Cmd/Ctrl/Shift-click = open-in-new-tab muscle memory;
                    // a div role=link has no href to honor it, so do it by
                    // hand with the full trade view.
                    if (e.metaKey || e.ctrlKey || e.shiftKey) {
                      window.open(
                        tokenHref(quotedLaunch.mint),
                        "_blank",
                        "noopener"
                      );
                      return;
                    }
                    openTokenSemi(quotedLaunch);
                  }}
                  onAuxClick={(e) => {
                    // Middle-click — same new-tab intent.
                    if (e.button !== 1) return;
                    if (!e.currentTarget.contains(e.target as Node)) return;
                    window.open(
                      tokenHref(quotedLaunch.mint),
                      "_blank",
                      "noopener"
                    );
                  }}
                  onKeyDown={(e) => {
                    // Only act on Enter pressed ON the wrapper itself —
                    // inner controls (the cue card's star button) stop
                    // click propagation but their Enter KEYDOWN bubbles
                    // here, and acting on it would toggle the favorite
                    // AND navigate in the same keypress.
                    if (e.key === "Enter" && e.target === e.currentTarget) {
                      openTokenSemi(quotedLaunch);
                    }
                  }}
                  className="rounded-2xl border border-ink-700 cursor-pointer p-3"
                >
                  <TimelineLaunchCard
                    launch={quotedLaunch}
                    onOpen={() => openTokenSemi(quotedLaunch)}
                  />
                  {tokenSemiPortal}
                </div>
              ) : quotedMarket ? (
                <div className="rounded-2xl border border-ink-700 p-3">
                  {/* TimelineMarketCard shapes BINARY markets only (returns
                      null otherwise) — multi-outcome/sports quotes fall back
                      to the compact LivePredictionCard so the frame is never
                      an empty bordered box. */}
                  {marketToCueVM(quotedMarket, demoOn) ? (
                    <TimelineMarketCard market={quotedMarket} />
                  ) : (
                    <LivePredictionCard market={quotedMarket} compact />
                  )}
                </div>
              ) : null}
              <div className="mt-1 px-3">
                {/* Reply routes to the POST detail page (this bubble IS a
                    post — replies, and the full ⋮ post menu with delete,
                    live there). The strip's other actions stay subject-
                    scoped; an in-row post-⋮ needs a design call (two
                    kebabs in one row) — flagged.
                    Fixture Q-cards have no Post row, so the detail page
                    notFound()s — leave onReply unset there rather than
                    routing the demo feed's pinned cards into a 404.
                    `hideReply` must travel WITH that decision: the row draws
                    the Comment slot whenever !hideReply, so an unset onReply
                    on its own left a fully-painted, hoverable button that
                    does nothing — on the four demo Q-cards pinned to the top
                    of the feed, the first thing a beta tester clicks. */}
                {quotedLaunch ? (
                  <MarketEngagementRow
                    market={launchToPredictionShape(quotedLaunch)}
                    // COMMENT — the resolution DiscoveryCard already carries
                    // (c16901c5, "comments that actually open"), applied here:
                    // the subject of a token repost is the TOKEN, and a token
                    // has exactly one real room. So the comment opens that
                    // room rather than the post thread, and it is drawn on
                    // every token Q-card — including the fixture ones, which
                    // have no /posts/[id] behind them and used to lose the
                    // slot entirely (`hideReply={!replyHref}`). That was the
                    // regression: six slots on a real post, five on a demo
                    // one, and the gap sat on the cards pinned to the top of
                    // the feed.
                    onReply={() => setTokenChatOpen(true)}
                    getCreatorRect={getCreatorRect}
                  />
                ) : quotedMarket ? (
                  <MarketEngagementRow
                    market={quotedMarket}
                    onReply={replyHref ? () => router.push(replyHref) : undefined}
                    hideReply={!replyHref}
                    getCreatorRect={getCreatorRect}
                  />
                ) : null}
              </div>
              {tokenChatOpen && quotedLaunch && (
                // PRE-SALE: no fully expanded modal exists, so the 💬 opens
                // the same branched sheet the pre-sale semi modal mounts —
                // the `p-<mint>` comments room. (`p-`, not `c-`: c-<mint> is
                // the TOKEN-GATED community room and 403s a pre-sale buyer,
                // whose purchase is still escrowed.)
                //
                // EVERYTHING ELSE: LaunchDetailModal, whose right column IS
                // TokenChatHoldersPanel — the launch's community chat. Both
                // are the real components, loaded on demand.
                quotedLaunch.phase === "presale" ? (
                  <CreatorChatSheet
                    subject={{
                      creatorHandle: quotedLaunch.creator ?? null,
                      creatorAvatarUrl: quotedLaunch.mockHost?.avatarUrl ?? null,
                      commentsRoomKey: `p-${quotedLaunch.mint}`,
                      commentsRoomName: "Comments",
                      sheetTitle: quotedLaunch.name,
                    }}
                    onClose={() => setTokenChatOpen(false)}
                  />
                ) : (
                  <LaunchDetailModal
                    open
                    launch={quotedLaunch}
                    onClose={() => setTokenChatOpen(false)}
                  />
                )
              )}
            </div>
          )}

          {spaceCard(phone === true)}

          {/* Quoted post embed */}
          {!isQcard && post.quotedPost && (
            <PostCard post={post.quotedPost} embedded />
          )}

          {media}

          {/* Reaction summary — Facebook-style chip row showing the
              top emojis people reacted with. The viewer's own emoji
              gets a red-tinted highlight. Empty array → renders
              nothing so untouched posts stay clean. Hidden on Q-cards
              (their engagement lives in MarketEngagementRow above). */}
          {!isQcard && (
            <ReactionSummary
              reactions={reactions}
              viewerEmoji={reactionEmoji}
            />
          )}

          {/* Engagement bar — slot order (founder 2026-10-06, superseding
              the 2026-08-03 lock): heart · COMMENT · repost · callout ·
              ◆ diamonds · ⋮ — the comment moved from third to second, here
              and in MarketEngagementRow together, so the two bars a reader
              sees in one scroll can't disagree.
              Bookmark is NOT a slot any more; it lives inside the ⋮
              post-actions menu. Token / prediction-market Q-cards skip
              this entirely — their engagement bar is the
              MarketEngagementRow rendered with the cue card above. */}
          {!isQcard && (
            <div className="mt-3 flex items-center justify-between gap-2 text-ink-400">
              <div className="flex items-center justify-between text-ink-400 max-w-md flex-1">
                {/* Long-PRESS (mouse hold or touch hold) opens the emoji
                    picker; single-tap = ❤️ everywhere. The component owns
                    its own picker overlay and hands back the heart pill's
                    rect so the reward animation can launch from it. */}
                <ReactionButton
                  liked={liked}
                  reactionEmoji={reactionEmoji}
                  count={likeCount}
                  onSetReaction={(e, rect) => void setReaction(e, rect)}
                  onClear={() => void clearReaction()}
                />
                {/* Reply → the post detail page, EXCEPT on a fixture post,
                    which has no Post row for /posts/[id] to find: it goes
                    inert there (same treatment as 📣 below) rather than
                    handing the seeded feed a link that always 404s. */}
                <ActionButton
                  icon={<MessageCircle size={16} />}
                  count={initialCounts.comments}
                  hoverClass="hover:text-blue-400"
                  label="Reply"
                  href={replyHref ?? undefined}
                  disabled={!replyHref}
                  disabledTitle="Replies aren't available on demo posts"
                />
                <RepostMenu
                  reposted={reposted}
                  count={repostCount}
                  onRepost={toggleRepost}
                  onQuote={() => handleQuoteRequest(post)}
                  // Quote is the ONE action in this menu that was still wired
                  // unconditionally: POST /api/posts validates quotedPostId
                  // first and answers 404 NOT_FOUND, so quoting a fixture
                  // always failed after the composer had been filled in.
                  // Repost / react / bookmark all early-return on the same
                  // flag; the Reply link already nulls out on it.
                  canQuote={!isFixturePost}
                  onReact={() => setReactSource(reactionSourceFromPost(post))}
                />
                {/* 📣 Callout — RENDERED on every post so the six-slot
                    rhythm never breaks, but INERT on a regular post: a
                    call is a claim about a token's market cap, and this
                    post has no token subject to call. Token / market
                    Q-cards get the live 📣 from MarketEngagementRow
                    instead (this bar doesn't render for them at all). */}
                {/* On a thesis post the ◆ takes this slot (designs 8 and 9):
                    the thesis's own diamonds, plus the viewer's fresh heart.
                    No number at zero, and never the demo seed. */}
                {thesisRow ? (
                  <span
                    ref={diamondChipRef}
                    data-testid="engagement-diamonds"
                    className="inline-flex h-8 shrink-0 items-center gap-1 text-[13px] font-bold text-green-300"
                    title={`${thesisDiamondCount} diamonds earned`}
                  >
                    <DiamondGlyph size={13} />
                    {thesisDiamondCount > 0 && (
                      <span key={thesisDiamondCount} className="sigma-count-pop tabular-nums">
                        {thesisDiamondCount >= 1000
                          ? `${(thesisDiamondCount / 1000).toFixed(1)}K`
                          : thesisDiamondCount}
                      </span>
                    )}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    aria-label="Call"
                    title="Callouts are only available on token posts"
                    className="inline-flex items-center gap-1.5 text-sm text-ink-600 cursor-not-allowed"
                  >
                    <span className="h-8 w-8 rounded-full inline-flex items-center justify-center">
                      <Megaphone size={16} />
                    </span>
                  </button>
                )}
              </div>
              {/* ◆ diamond counter — earned diamonds for this post, on the
                  bottom row right before the ⋮ menu; a fresh heart mints one
                  (count pops). */}
              {!thesisRow && (
              <span
                ref={diamondChipRef}
                // Same stable hook MarketEngagementRow's ◆ carries: it is how
                // a cue card embedded in this post (whose timeline layout owns
                // no in-card ◆) resolves "the item's diamond counter" as the
                // destination for its star's flying diamond — see
                // findItemDiamondRect in CueCardStar. Presentation unchanged.
                data-testid="engagement-diamonds"
                className="inline-flex shrink-0 items-center gap-1 text-[13px] font-bold text-green-300"
                title={`${diamondCount} diamonds earned`}
              >
                <DiamondGlyph size={13} />
                <span key={diamondCount} className="sigma-count-pop tabular-nums">
                  {diamondCount >= 1000
                    ? `${(diamondCount / 1000).toFixed(1)}K`
                    : diamondCount}
                </span>
              </span>
              )}
              {!embedded && actionsMenu()}
            </div>
          )}
        </div>
      </div>

      {/* Clip Studio in reaction mode — opened from the repost menu's
          React action. Lazy: nothing mounts until the first open. */}
      {!embedded && (
        <ReactStudioLauncher
          source={reactSource}
          onClose={() => setReactSource(null)}
        />
      )}
    </article>
  );
  }
});

/* ── GatedContentWall ──────────────────────────────────────────────
 * The locked-content stand-in for redacted subscriber-only posts —
 * the LiveHero blur + community Lock-wall precedents fused: a blurred
 * shimmer layer sized like content (taller when the post carries
 * media), the lock + "Subscribers only · $X/mo" line, and the
 * Subscribe CTA opening the item-2 USDC checkout. The body/media were
 * stripped SERVER-side (nothing here to hide — this is presentation,
 * not security). */
export function GatedContentWall({ post }: { post: PostCardData }) {
  const [subOpen, setSubOpen] = useState(false);
  const hasMedia = post.media.length > 0;
  return (
    <div
      className={cn(
        "relative mt-2 rounded-2xl border border-green-500/25 overflow-hidden",
        hasMedia ? "h-[220px]" : "h-[120px]"
      )}
      // Stop the row's open-post-detail click navigation — the wall's
      // only action is Subscribe.
      onClick={(e) => e.stopPropagation()}
    >
      {/* Blur layer — abstract green-on-ink shimmer standing in for the
          hidden content (urls never reached the client). */}
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-br from-green-500/20 via-ink-800 to-green-400/10 blur-2xl scale-110"
      />
      <div className="absolute inset-0 bg-black/45 backdrop-blur-sm" />
      <div className="relative h-full flex flex-col items-center justify-center gap-2 px-4 text-center">
        <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-green-400/50 bg-green-400/10 text-green-300">
          <Lock size={15} />
        </span>
        <div className="text-[13px] font-extrabold text-white">
          Subscribers only
          {post.gate?.priceUsd != null && (
            <span className="text-green-300"> · ${post.gate.priceUsd}/mo</span>
          )}
        </div>
        {/* A null price means the creator is not selling right now (subs
            disabled or their badge lapsed) — checkout would refuse, so no
            Subscribe CTA. */}
        {post.gate?.priceUsd != null ? (
          <button
            type="button"
            onClick={() => setSubOpen(true)}
            className="h-8 px-3.5 rounded-full bg-green-500 hover:bg-green-400 text-black text-[12px] font-extrabold transition active:scale-[0.97]"
          >
            Subscribe to @{post.author.username}
          </button>
        ) : (
          <div className="text-[11.5px] text-ink-400">
            @{post.author.username} isn&apos;t taking new subscribers right now.
          </div>
        )}
      </div>
      <CreatorSubscribeModal
        creator={{
          username: post.author.username,
          displayName: post.author.displayName,
        }}
        open={subOpen}
        onClose={() => setSubOpen(false)}
        onSubscribed={() => {
          // Content is unlocked server-side now — the simplest honest
          // refresh is a reload (matches the composer's post-create
          // convention).
          if (typeof window !== "undefined") window.location.reload();
        }}
      />
    </div>
  );
}

/**
 * Media behind an author's SENSITIVE / GRAPHIC disclosure is covered until
 * the reader chooses to see it. Covered = the media is NOT mounted at all
 * (no image fetch, no video load), so the disclosure actually protects the
 * reader instead of being a label above fully rendered media. Every other
 * disclosure passes the children straight through.
 *
 * `className` sizes the cover box when the wrapper has no sized parent (the
 * main media grid); inside an already-sized frame (the quote embed) it fills
 * the frame.
 */
function DisclosureMediaCover({
  disclosure,
  className,
  children,
}: {
  disclosure?: "NONE" | "SENSITIVE" | "AI_GENERATED" | "GRAPHIC";
  className?: string;
  children: React.ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);
  const covered =
    (disclosure === "SENSITIVE" || disclosure === "GRAPHIC") && !revealed;
  if (!covered) return <>{children}</>;
  const graphic = disclosure === "GRAPHIC";
  return (
    <div
      className={cn(
        "relative flex flex-col items-center justify-center gap-2 bg-ink-900 px-4 text-center",
        className ?? "absolute inset-0"
      )}
      // The cover sits inside cards whose frame navigates on click.
      onClick={(e) => e.stopPropagation()}
    >
      {graphic ? (
        <AlertTriangle size={20} className="text-red-300" />
      ) : (
        <Eye size={20} className="text-amber-300" />
      )}
      <p className="text-[13px] font-semibold text-white">
        {graphic ? "Graphic content" : "Sensitive content"}
      </p>
      <p className="text-[12px] text-ink-400">
        The author marked this media as {graphic ? "graphic" : "sensitive"}.
      </p>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setRevealed(true);
        }}
        className="mt-1 rounded-full border border-ink-500 px-3 py-1 text-[12px] font-semibold text-white hover:bg-ink-800"
      >
        Show
      </button>
    </div>
  );
}

function DisclosurePill({
  icon,
  label,
  className,
}: {
  icon: React.ReactNode;
  label: string;
  className: string;
}) {
  return (
    <span
      className={
        "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wider " +
        className
      }
    >
      {icon}
      {label}
    </span>
  );
}

function ActionButton({
  icon,
  count,
  onClick,
  active,
  activeClass,
  hoverClass,
  label,
  href,
  disabled,
  disabledTitle,
}: {
  icon: React.ReactNode;
  count: number;
  onClick?: () => void;
  active?: boolean;
  activeClass?: string;
  hoverClass?: string;
  label: string;
  /** When provided, the action renders as a Link (e.g. comments → /posts/[id]) */
  href?: string;
  /** Keeps the slot rendered — the engagement bar's rhythm depends on a
   *  fixed slot count — but drops the link/handler and dims it. */
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const inner = (
    <>
      <span
        className={cn(
          "h-8 w-8 rounded-full inline-flex items-center justify-center transition",
          hoverClass && !disabled && "group-hover:bg-ink-800/60"
        )}
      >
        {icon}
      </span>
      {count > 0 && <span className="text-xs">{formatNumber(count)}</span>}
    </>
  );
  const className = cn(
    "flex items-center gap-1.5 text-sm transition group",
    active ? activeClass : "text-ink-400",
    !disabled && hoverClass,
    disabled && "text-ink-600 cursor-not-allowed"
  );
  if (disabled) {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        aria-label={label}
        title={disabledTitle}
        className={className}
      >
        {inner}
      </button>
    );
  }
  if (href) {
    return (
      <Link href={href} aria-label={label} className={className}>
        {inner}
      </Link>
    );
  }
  return (
    <button onClick={onClick} aria-label={label} className={className}>
      {inner}
    </button>
  );
}

function RepostMenu({
  reposted,
  count,
  onRepost,
  onQuote,
  canQuote = true,
  onReact,
  phone = false,
}: {
  /** Drawn as the phone's row of actions has it (post/phone/PhonePost). */
  phone?: boolean;
  reposted: boolean;
  count: number;
  onRepost: () => void;
  onQuote: () => void;
  /** False when the post has no Post row for the API to quote against
   *  (DEMO_MODE fixtures) — the item then renders disabled instead of
   *  handing the composer a request that always 404s. */
  canQuote?: boolean;
  /** Opens the Clip Studio in reaction mode over this post (camera
   *  green-screen/PiP — same system as clip reactions). */
  onReact: () => void;
}) {
  const [open, setOpen] = useState(false);
  /** Trigger wrapper — the anchor the portaled panel is measured against. */
  const anchorRef = useRef<HTMLDivElement>(null);
  /** The portaled panel. REQUIRED by PortalDropdown, which measures it to
   *  place itself. */
  const menuRef = useRef<HTMLDivElement>(null);
  return (
    <div className="relative" ref={anchorRef} style={phone ? { display: "flex", width: "21%" } : undefined}>
      {phone ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="Repost"
          className={cn(x.act, reposted && x.actAgain)}
          style={{ width: "100%" }}
        >
          <Repeat2 size={17} strokeWidth={2} aria-hidden="true" />
          {count > 0 && <span className="tabular-nums">{countShort(count)}</span>}
        </button>
      ) : (
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label="Repost"
          className={cn(
            "flex items-center gap-1.5 text-sm transition group",
            reposted ? "text-green-400" : "text-ink-400 hover:text-green-400"
          )}
        >
          <span className="h-8 w-8 rounded-full inline-flex items-center justify-center group-hover:bg-ink-800/60 transition">
            <Repeat2 size={18} />
          </span>
          {count > 0 && <span className="text-xs">{formatNumber(count)}</span>}
        </button>
      )}
      {open && (
        <>
          {/* z-[200]/z-[210]: at z-30/z-40 the mobile bottom nav (z-[100])
              painted over this menu, so on a post near the bottom of the
              viewport the Repost/Quote/React items were covered and
              untappable. Scrim stays one tier below the panel. */}
          <div
            className="fixed inset-0 z-[200]"
            onClick={() => setOpen(false)}
          />
          {/* PORTALED, not `absolute`. As an inline `absolute mt-1` panel this
              opened DOWNWARD inside [data-testid="feed-scroll-region"]
              (lg:overflow-y-auto on both the feed and the profile), so on a
              post near the bottom of the scroller "Quote Post" and "React"
              fell outside the clip box and were never painted — measured at
              1440×790: panel 766→884 against a 790 cut, both items returning
              null from elementFromPoint. An overflow clip ignores z-index, and
              the scrim above means wheeling can't bring them back. Same escape
              hatch the ⋮ menu already uses: PortalDropdown lifts the panel to
              document.body, position:fixed, and flips it ABOVE the trigger when
              there's no room below. `side="below" align="left" w-44` reproduce
              this menu's original geometry exactly. */}
          <PortalDropdown
            anchorRef={anchorRef}
            menuRef={menuRef}
            ariaLabel="Repost options"
            side="below"
            align="left"
            widthClass="w-44"
          >
            <button
              onClick={() => {
                setOpen(false);
                onRepost();
              }}
              className="w-full text-left px-3 py-2 text-sm hover:bg-ink-800 inline-flex items-center gap-2"
            >
              <Repeat2 size={14} />
              {reposted ? "Undo repost" : "Repost"}
            </button>
            {canQuote ? (
              <button
                onClick={() => {
                  setOpen(false);
                  onQuote();
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Quote size={14} />
                Quote Post
              </button>
            ) : (
              <button
                type="button"
                disabled
                aria-disabled="true"
                title="Quotes aren't available on demo posts"
                className="w-full text-left px-3 py-2 text-sm text-ink-600 cursor-not-allowed inline-flex items-center gap-2"
              >
                <Quote size={14} />
                Quote Post
              </button>
            )}
            <button
              onClick={() => {
                setOpen(false);
                onReact();
              }}
              className="w-full text-left px-3 py-2 text-sm hover:bg-ink-800 inline-flex items-center gap-2"
            >
              <PictureInPicture2 size={14} />
              React
            </button>
          </PortalDropdown>
        </>
      )}
    </div>
  );
}

function formatNumber(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

/**
 * Live-space card embedded inside a Post when post.streamId is set.
 *
 * On a phone a live one is phone/LiveRoom and an ended one phone/EndedRoom
 * (`phone`); all of the below is the desktop's.
 *
 * Three states, but only TWO shapes:
 *   • LIVE + ENDED — the SAME big 16:9 graphic-overlay card (founder
 *             reference screenshot, 2026-08-03). Four elements painted
 *             on the art: phase pill top-LEFT (glowing LIVE / quiet
 *             ENDED), listener chip top-RIGHT (live count / "Tuned In"
 *             total), the title CENTERED in the card (both axes), and
 *             the host row (avatar · @handle · HOST) bottom-LEFT.
 *             LIVE still joins the v2 room through LiveRoomController —
 *             the Link href is new-tab semantics only; a plain click is
 *             intercepted into openRoom() exactly like LiveSpaceCard.
 *   • ENDED-only differences vs LIVE:
 *               - "Ended" badge replaces the LIVE pill (top-left)
 *               - Headphones + "Tuned In" + total count pill
 *                 replaces the live-listener pill (top-right)
 *               - No live audience stack (those listeners are gone)
 *               - Whole card opens the in-app ReplayModal when a
 *                 recording is present (the recordingUrl is an HLS
 *                 .m3u8 manifest browsers can't play natively — it
 *                 must never be a navigation target), otherwise
 *                 links to the room page
 *               - the blue Σ Clip button, bottom-RIGHT, on RECORDED
 *                 ended spaces only (never on LIVE — `hasRecording`
 *                 is the load-bearing gate now that LIVE renders
 *                 this same branch)
 *   • SCHEDULED — keeps the tighter 200px layout (no listeners yet,
 *             no Join CTA, just title + reminder button + date).
 */
export function LiveSpaceCardOverlay({
  stream,
  phone = false,
  postedAt = null,
  author,
  onReminderRemoved,
}: {
  stream: LinkedStream;
  /** The phone's timeline: a live room is laid out as phone/LiveRoom, an ended one
   *  as phone/EndedRoom. */
  phone?: boolean;
  /** Whose post it is: the host of a room comes without their badges. */
  author?: PostCardData["author"];
  /** When its post went up, which going live does by itself: how old a sample
   *  room is. */
  postedAt?: string | null;
  /** Fired after the viewer un-sets their reminder, with the id of the
   *  reminder post the server deleted (null when there wasn't one). */
  onReminderRemoved?: (deletedPostId: string | null) => void;
}) {
  const isLive = stream.status === "LIVE";
  const isScheduled = stream.status === "SCHEDULED";
  const isEnded = stream.status === "ENDED";
  const hasRecording = isEnded && !!stream.recordingUrl;
  const primaryHost = stream.hosts[0];
  // ENDED-with-recording cards play the VOD in the in-app ReplayModal
  // (same viewer the /streams ReplayCards use) — recordingUrl is an
  // HLS playlist, which a browser navigation would download as a raw
  // .m3u8 file instead of playing.
  const [replayOpen, setReplayOpen] = useState(false);
  // The v2 room controller — the SAME join path the canonical
  // LiveSpaceCard uses. Every (app) route (and the /preview harness)
  // mounts LiveRoomProvider via AppShell; outside one the hook's own
  // fallback hard-navigates to /streams/[id], which is exactly what
  // this card's href did before.
  const { openRoom } = useLiveRoom();
  const demoOn = useDemoMode();
  // On a phone, in the very room it is the card of, there is nowhere to go.
  const inIt = usePhoneRoom()?.room.id === stream.id;
  const enter = useEnterRoom();
  // After every hook (hook order): a fixture space — the For You seed's
  // `ls_*` embed, the `__fake_*` ended spaces — never renders for a viewer
  // whose demo switch is off. Its post still renders; only the embed goes.
  if (!demoOn && isDemoRoomId(stream.id)) return null;

  if (phone && isLive) {
    const room = roomOf(stream);
    return (
      <LiveRoom
        stream={stream}
        marks={(author?.id === primaryHost?.id && author?.badges) || []}
        href={`/streams/${stream.id}`}
        onOpen={inIt || !room ? undefined : () => enter(room)}
      />
    );
  }

  // 2026-08-03 (founder reference screenshot) — REVERSES round 38 item 2.
  // R38 moved LIVE timeline shares onto the canonical LiveSpaceCard
  // (info printed BELOW the art, no graphic overlay). The founder has now
  // asked for the graphic-overlay card on LIVE **and** ENDED: "apply this
  // exact graphic overlay style to both live and ended spaces". So there
  // is no LIVE early return any more — LIVE falls through to the big card
  // below, which keeps the two things r38 was actually buying:
  //   • the v2 join path — `openRoom` above is called from the card's
  //     onClick instead of letting the Link navigate to legacy /streams;
  //   • the ♥/◆ de-duplication — this overlay card renders NO in-card
  //     metric row at all, so the post engagement bar underneath stays
  //     the only ♥/◆ pair (the d49be19 convention, satisfied by absence
  //     rather than by `hideMetrics`).
  // SCHEDULED keeps its own reminder layout — it is not a space card.

  // Always the room page — never the raw recordingUrl manifest. When a
  // recording exists the plain click is intercepted below to open the
  // ReplayModal; the href keeps sane new-tab/middle-click semantics.
  const targetHref = `/streams/${stream.id}`;

  // (No local clip state needed — the <ClipButton> component
  // owns its own modal open/close so the host card stays
  // presentational. Anyone can clip a recorded space — the
  // button isn't host-gated.)

  // Friendly "Today · 7 PM EDT" / "Tomorrow · 7 PM EDT" label.
  const scheduledLabel = stream.scheduledFor
    ? formatScheduled(stream.scheduledFor)
    : null;

  const listenerCount = stream.listenerCount ?? 0;
  const audience = stream.audience ?? [];

  // Shared wrapper styling — same dimensions/padding/aspect ratio as the
  // /streams Live tab cards so the cards look uniform across surfaces.
  const wrapperClass =
    "group mt-4 block rounded-2xl overflow-hidden border border-ink-600 relative hover:border-white transition";

  if (isLive || isEnded) {
    // Total tuned-in count for ENDED cards. A FIXTURE space gets a
    // number derived from its id (stable across renders); a REAL ended
    // space gets none and the chip is omitted — the seed used to key on
    // the build flag, so every real replay shared as a post wore an
    // invented "N total tuned in" while /streams showed its real peak.
    // No demoOn check needed: the early return above already drops a
    // fixture id when the viewer's switch is off. (The real number is
    // `stream.peakListeners`; only the phone's card shows it so far.)
    const tunedInTotal = isEnded
      ? isDemoRoomId(stream.id)
        ? tunedInFor(stream.id)
        : null
      : listenerCount;

    const clip = hasRecording ? (
      <ClipButton
        variant="blue"
        compact
        space={{
          id: stream.id,
          title: stream.title,
          backgroundUrl: stream.backgroundUrl,
          mode: stream.viewMode ?? "AUDIO",
          host: {
            username: primaryHost?.username ?? "host",
            displayName: primaryHost?.displayName ?? null,
            avatarUrl: primaryHost?.avatarUrl ?? null,
          },
        }}
      />
    ) : null;

    return (
      <>
      <LiveCardWrapper
        href={targetHref}
        // `w-full` defends against `aspect-[16/9] + min-h-[240px]` ever
        // computing an intrinsic width from the height (260*16/9 ≈
        // 462px) on narrow viewports, which would otherwise bleed past
        // the parent column on profiles + timelines.
        className={wrapperClass + " w-full aspect-[16/9] min-h-[240px]"}
        backgroundUrl={stream.backgroundUrl}
        streamId={stream.id}
        roomName={stream.roomName ?? null}
        cameraHostIdentity={stream.cameraHostIdentity ?? null}
        hostCameraOn={!!stream.hostCameraOn}
        // ENDED cards never mount the live camera preview — the room
        // is gone. AUDIO mode keeps the meme/background graphic
        // untouched, which is the visual we want on past spaces too.
        viewMode={isEnded ? "AUDIO" : (stream.viewMode ?? "AUDIO")}
        // Plain clicks never navigate:
        //   • LIVE → joins the v2 room through LiveRoomController (the
        //     canonical LiveSpaceCard's exact behaviour — this is what
        //     the removed r38 early return was buying).
        //   • ENDED + recorded → opens the in-app ReplayModal.
        // Modified clicks (cmd/ctrl/shift/alt) keep native new-tab
        // semantics on the room page for both.
        onClick={
          isLive
            ? (e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                openRoom(stream.id, {
                  // Platform rule (same as Go Live / the drawer): populate the
                  // Docking Station where a dock column exists — the
                  // controller's effectiveHome falls back to the modal when it
                  // doesn't — instead of always modal.
                  surface: "dock",
                  meta: {
                    title: stream.title,
                    hostName:
                      primaryHost?.displayName ?? primaryHost?.username,
                    hostUsername: primaryHost?.username,
                    hostUserId: primaryHost?.id,
                    hostAvatarUrl: primaryHost?.avatarUrl,
                    listenerCount,
                  },
                });
              }
            : hasRecording
              ? (e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  setReplayOpen(true);
                }
              : undefined
        }
      >
        {phone && isEnded ? (
          <EndedRoom
            title={stream.title}
            pictured={!!stream.backgroundUrl}
            host={primaryHost}
            startedAt={stream.startedAt === undefined ? postedAt : stream.startedAt}
            tunedIn={tunedInTotal ?? stream.peakListeners ?? null}
            clip={clip}
          />
        ) : (
        <>
        <div
          className={
            stream.backgroundUrl
              ? "absolute inset-0 bg-gradient-to-b from-black/30 via-black/55 to-black/85 pointer-events-none"
              : "absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900 pointer-events-none"
          }
        />
        <div className="relative h-full flex flex-col justify-between px-7 py-6">
          {/* TITLE — its own centered layer (founder reference), NOT a
              sibling of the pill: absolutely positioned with SYMMETRIC
              insets so its box centre is the CARD's centre on both axes
              while the pills stay pinned top-left/top-right and the host
              row bottom-left. The 76px vertical insets clear the pill
              (~48px from the top) and the 44px host avatar (~68px from
              the bottom), so a long title can never collide with either
              — it clamps to two lines instead. `pointer-events-none`
              keeps the whole layer transparent to the wrapping Link.
              Both phases share the ENDED size treatment now that they
              share the layout: text-xl on mobile, text-4xl at lg. */}
          <div className="pointer-events-none absolute inset-x-7 top-[76px] bottom-[76px] flex items-center justify-center">
            <h3
              className={cn(
                "text-white drop-shadow text-center leading-tight line-clamp-2",
                "text-xl lg:text-4xl font-extrabold lg:leading-[1.1] tracking-tight"
              )}
            >
              {stream.title}
            </h3>
          </div>

          {/* TOP — phase pill left; phase-aware listener chip on the
              right. LIVE shows the glowing green pill + live count +
              audience stack; ENDED shows a quieter "Ended" pill +
              total "Tuned In" count (no audience stack since those
              listeners are no longer present). */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-3 min-w-0 flex-1">
              {isLive ? (
                <span
                  className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-600 text-white text-[10px] font-extrabold tracking-wider"
                  style={{
                    boxShadow:
                      "0 0 8px rgba(74, 222, 128, 0.65), 0 0 14px rgba(74, 222, 128, 0.4)",
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
                    style={{
                      boxShadow:
                        "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
                    }}
                  />
                  LIVE
                </span>
              ) : (
                <span className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-700/90 backdrop-blur border border-ink-500 text-ink-200 text-[10px] font-extrabold tracking-wider">
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-ink-400"
                  />
                  ENDED
                </span>
              )}
            </div>
            <div className="shrink-0 flex items-center gap-2">
              {tunedInTotal !== null && (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 border border-ink-400 text-white text-xs font-bold tabular-nums"
                  title={
                    isLive
                      ? `${listenerCount} ${listenerCount === 1 ? "listener" : "listeners"}`
                      : `${tunedInTotal.toLocaleString()} total tuned in`
                  }
                >
                  <Headphones size={13} />
                  {isLive ? (
                    listenerCount.toLocaleString()
                  ) : (
                    <>
                      <span className="text-[10px] uppercase tracking-wider text-ink-200 font-extrabold mr-0.5">
                        Tuned&nbsp;In
                      </span>
                      {tunedInTotal.toLocaleString()}
                    </>
                  )}
                </span>
              )}
              {/* Audience stack only on LIVE — ENDED rooms don't
                  have current listeners to surface. */}
              {isLive && audience.length > 0 && (
                <div className="flex -space-x-2">
                  {audience.slice(0, 5).map((a) => (
                    <Avatar
                      key={a.id}
                      src={a.avatarUrl}
                      alt={a.username}
                      size={28}
                      className="ring-2 ring-black"
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* BOTTOM — host avatar + @handle + "Host" badge on the
              left; "Clip" button on the right (ENDED + recorded
              only). The wrapping LiveCardWrapper IS the Link, so
              the Clip button stops propagation + preventDefault to
              avoid opening the replay. The button is
              visible to everyone — not gated to the host — so any
              viewer can clip a recorded space and help it spread. */}
          <div className="flex items-center justify-between gap-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              {primaryHost && (
                <>
                  <Avatar
                    src={primaryHost.avatarUrl}
                    alt={primaryHost.username}
                    size={44}
                    className="ring-2 ring-black shrink-0"
                  />
                  {/* NAME then HANDLE — the ask says "host avatar bottom-left
                      with name and handle", and this row used to print the
                      handle alone. Stacked rather than inline so the pair reads
                      as one identity block against the art and stays legible at
                      the card's narrow widths; the name is dropped entirely
                      when the host has no displayName, leaving the original
                      handle-only row rather than an empty line. */}
                  <span className="flex min-w-0 flex-col leading-tight">
                    {primaryHost.displayName && (
                      <span className="truncate text-sm font-semibold text-white">
                        {primaryHost.displayName}
                      </span>
                    )}
                    <span
                      className={cn(
                        "truncate",
                        primaryHost.displayName
                          ? "text-xs text-ink-300"
                          : "text-sm font-semibold text-white"
                      )}
                    >
                      @{primaryHost.username}
                    </span>
                  </span>
                  <span className="text-[10px] uppercase tracking-wider font-extrabold px-2 py-0.5 rounded-md bg-white/10 border border-white/30 text-white shrink-0">
                    Host
                  </span>
                </>
              )}
            </div>

            {/* `hasRecording` is `isEnded && recordingUrl` — LOAD-BEARING
                now that LIVE renders this same branch: it is the ONLY
                thing keeping the Σ clip button off live cards.
                `variant="blue" compact` = the Σ glyph alone in a 32px
                rounded square, no "Create Clip" label — the founder asked
                for the logo symbol only. This is the SAME pair
                /streams ReplayCard already passes (ReplayCard.tsx:129), so
                the two recorded-space surfaces now render an identical
                button. (ClipButton's `green` default is left alone, but
                note it now has no call sites at all.) */}
            {clip}
          </div>
        </div>
        </>
        )}
      </LiveCardWrapper>
      {/* Full-recording playback — mounted only after a click. Same
          in-app viewer the /streams ReplayCards open (HlsVideo plays
          both the finalized .m3u8 playlist and plain .mp4 files). */}
      {hasRecording && replayOpen && (
        <ReplayModal
          title={stream.title}
          recordingUrl={stream.recordingUrl!}
          poster={stream.backgroundUrl}
          onClose={() => setReplayOpen(false)}
        />
      )}
      </>
    );
  }

  // ─── SCHEDULED state — compact layout with Reminder CTA ────
  // (LIVE + ENDED both render the big card above; this branch is
  // SCHEDULED-only.)
  // Locked cue-card grammar (this was the LAST card on the retired
  // pre-r32 overlay): the GRAPHIC is its own clean rounded block — the
  // only bordered element — and the title / host / schedule / CTA sit
  // BELOW it on plain surface, matching every sibling timeline card.
  return (
    <Link href={targetHref} className="group mt-4 block">
      <div
        className="relative h-[132px] overflow-hidden rounded-2xl border border-ink-600 transition group-hover:border-white"
        style={
          stream.backgroundUrl
            ? {
                backgroundImage: `url(${stream.backgroundUrl})`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }
            : undefined
        }
      >
        <div
          className={
            stream.backgroundUrl
              ? "absolute inset-0 bg-gradient-to-b from-black/10 via-black/20 to-black/45"
              : "absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900"
          }
        />
        {/* Canonical CuePill (top-right, pulse dot) — was a bespoke
            top-LEFT chip, the one live-space pill off the V15 grammar. */}
        <CuePill label="Upcoming" />
      </div>

      <div className="mt-3 flex flex-col gap-2">
        <h3 className="text-lg font-bold text-white leading-snug line-clamp-2">
          {stream.title}
        </h3>
        {primaryHost && (
          <div className="flex items-center gap-2">
            <Avatar
              src={primaryHost.avatarUrl}
              alt={primaryHost.username}
              size={24}
              className="ring-2 ring-black"
            />
            <span className="text-sm text-white/90 truncate">
              {primaryHost.displayName ?? `@${primaryHost.username}`}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-sm text-white/90 inline-flex items-center gap-1.5 truncate">
            {scheduledLabel ? (
              <>
                <Calendar size={14} className="shrink-0" />
                <span className="font-semibold">{scheduledLabel}</span>
              </>
            ) : null}
          </span>

          <ReminderToggleButton
            streamId={stream.id}
            initialReminded={!!stream.viewerHasReminder}
            onUnreminded={onReminderRemoved}
            primary
          />
        </div>
      </div>
    </Link>
  );
}

/**
 * Set Reminder / Reminded toggle button. Lives on every live-space card so
 * viewers can subscribe to a SCHEDULED space (or "tune in" to a LIVE one)
 * without leaving the surface they're on. POSTing creates a Post on the
 * viewer's timeline so their followers see the upcoming/live space too.
 *
 * Used by PostCard.LiveSpaceCardOverlay and exported for the /streams page
 * + LiveSpacesGrid card surfaces. The button stops propagation since it's
 * almost always wrapped in a Link to /streams/[id].
 */
export function ReminderToggleButton({
  streamId,
  initialReminded,
  primary,
  size = "md",
  onUnreminded,
}: {
  streamId: string;
  initialReminded: boolean;
  /** When true, render solid white (the SCHEDULED-card primary CTA). */
  primary?: boolean;
  /** "sm" — compact pill for grid cards. "md" — full-height button. */
  size?: "sm" | "md";
  /** Fired after a successful un-set, carrying the id of the reminder post
   *  the server deleted (null when the reminder had none). Hosts that render
   *  that post use it to drop the now-dead bubble. */
  onUnreminded?: (deletedPostId: string | null) => void;
}) {
  const [reminded, setReminded] = useState(initialReminded);
  const [busy, setBusy] = useState(false);

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    const next = !reminded;
    setBusy(true);
    setReminded(next); // optimistic
    try {
      const res = await fetch(`/api/streams/${streamId}/reminder`, {
        method: next ? "POST" : "DELETE",
      });
      if (res.status === 401) {
        // Not signed in — bounce to login (preserve current path).
        setReminded(!next);
        if (typeof window !== "undefined") {
          const back = encodeURIComponent(window.location.pathname);
          window.location.href = `/login?next=${back}`;
        }
        return;
      }
      if (!res.ok) throw new Error();
      // Un-setting also DELETES the auto-created reminder post. Hand its id
      // up so a host rendering that post can drop the bubble — leaving it
      // mounted makes ♥ / bookmark / Reply act on a deleted row.
      if (!next && onUnreminded) {
        const data: { deletedPostId?: string | null } | null = await res
          .json()
          .catch(() => null);
        onUnreminded(data?.deletedPostId ?? null);
      }
    } catch {
      setReminded(!next); // rollback
    } finally {
      setBusy(false);
    }
  }

  // Style — primary fills white (used as the only CTA on SCHEDULED cards),
  // secondary outlines (used alongside Start Listening on LIVE cards).
  const heightCls =
    size === "sm" ? "h-7 px-2.5 text-[11px]" : "h-9 px-3 text-xs";
  const bgCls = reminded
    ? primary
      ? "bg-ink-600 text-white border border-white/30"
      : "bg-white/10 text-white border border-white"
    : primary
      ? "bg-white text-black hover:bg-ink-200"
      : "border border-white/60 text-white hover:bg-white/10";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={reminded}
      aria-label={reminded ? "Remove reminder" : "Set reminder"}
      disabled={busy}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full font-bold transition disabled:opacity-60",
        heightCls,
        bgCls
      )}
    >
      {busy ? (
        <Loader2 size={13} className="animate-spin" />
      ) : reminded ? (
        <Check size={13} />
      ) : (
        <Bell size={13} />
      )}
      {reminded ? "Reminded" : "Set Reminder"}
    </button>
  );
}

/**
 * Wrapper for the LIVE-state card. Picks the background strategy based
 * on the room's current viewMode:
 *
 *   AUDIO          → graphic background only (no overlay).
 *   STAGE/PODCAST  → graphic + live camera feed (HostCameraPreview).
 *                    Lazy-mounted via IntersectionObserver so off-screen
 *                    cards don't open LiveKit connections.
 *   TRADE          → graphic + low-opacity SVG chart overlay (matches
 *                    the Max Feed cards stylistically). No LiveKit
 *                    connection — the chart is the focal point.
 *
 * The graphic background is always painted (when present) so any of the
 * overlays sit on top of it; the gradient veil rendered by the parent
 * keeps the text legible whatever shows underneath.
 */
export function LiveCardWrapper({
  href,
  className,
  backgroundUrl,
  streamId,
  roomName,
  cameraHostIdentity,
  hostCameraOn,
  viewMode,
  onClick,
  children,
}: {
  href: string;
  className: string;
  backgroundUrl: string | null;
  streamId: string;
  roomName: string | null;
  cameraHostIdentity: string | null;
  hostCameraOn: boolean;
  /** Defaults to "AUDIO" upstream so this is always populated. */
  viewMode: "AUDIO" | "STAGE" | "PODCAST" | "TRADE";
  /** Optional click interception on the card's Link — the ENDED-with-
   *  recording card preventDefaults a plain click to open the in-app
   *  ReplayModal instead of navigating. */
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  children: React.ReactNode;
}) {
  const { ref, inView } = useInViewport<HTMLAnchorElement>();
  const demoOn = useDemoMode();

  // Only mount the camera preview for STAGE / PODCAST — those are the
  // modes where the host's video is the canonical content. AUDIO and
  // TRADE keep the graphic surface untouched (TRADE adds a chart).
  const wantsCamera =
    viewMode === "STAGE" || viewMode === "PODCAST";
  const cameraEnabled =
    wantsCamera && inView && !!roomName;

  // TRADE-mode chart overlay seed — keyed off the streamId so the path
  // is stable across re-renders for the same space. It is a procedural,
  // always-up sparkline, not the room's market, so it is demo furniture:
  // with the viewer's switch off a TRADE card keeps its plain graphic.
  const tradeChart = demoOn && viewMode === "TRADE";

  return (
    <Link
      ref={ref as any}
      href={href}
      onClick={onClick}
      className={className}
      style={
        backgroundUrl
          ? {
              backgroundImage: `url(${backgroundUrl})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }
          : undefined
      }
    >
      {/* Live camera feed — stacked under the gradient veil so text
          stays legible on top. Hidden until a track actually attaches. */}
      {cameraEnabled && roomName && (
        <HostCameraPreview
          streamId={streamId}
          roomName={roomName}
          initialHostIdentity={cameraHostIdentity}
          initialHostCameraOn={hostCameraOn}
          enabled={cameraEnabled}
        />
      )}

      {/* TRADE-mode chart overlay — sits on top of the graphic but
          underneath the gradient veil + content. Same procedural
          sparkline used by the Max Feed cards. */}
      {tradeChart && (
        <div className="absolute inset-x-0 inset-y-6 pointer-events-none">
          <ChartPlaceholder seed={streamId} up={true} dim={true} />
        </div>
      )}

      {children}
    </Link>
  );
}

/**
 * "April 13 · 7:00 PM EDT" — viewer-local. Uses friendly labels for today
 * ("Today · 7 PM EDT") and tomorrow ("Tomorrow · 7 PM EDT"). Falls back to
 * the raw ISO if the date can't be parsed.
 */
function formatScheduled(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );
  const startOfTomorrow = new Date(startOfToday);
  startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);
  const startOfDayAfter = new Date(startOfTomorrow);
  startOfDayAfter.setDate(startOfDayAfter.getDate() + 1);

  const time = d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

  if (d >= startOfToday && d < startOfTomorrow) return `Today · ${time}`;
  if (d >= startOfTomorrow && d < startOfDayAfter) return `Tomorrow · ${time}`;

  const date = d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
  return `${date} · ${time}`;
}
