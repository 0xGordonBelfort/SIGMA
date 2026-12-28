// View-model types for the redesigned /streams (Live) page.
//
// PURE TYPES — no runtime deps — so this is safe to import from BOTH the
// server assembler (livePageData.ts, which is `server-only`) and from client
// card/carousel components. The assembler is the single source that fills these.
//
// `UserBadge` is imported type-only (erased at compile) so this stays dep-free.
import type { UserBadge } from "@/components/org/BadgeIcon";

/** The primary token a live stream is surfacing (strongest StreamToken role:
 *  TRADE > OVERLAY > PINNED), joined to its launchpad TokenLaunch metadata. */
export interface LiveStreamToken {
  /** Base58 token mint. */
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  /** A sample coin's own sign, where all it has for a picture is its maker's face
   *  (launchpad/fakeLaunches). */
  emoji?: string;
  /** USD market cap from the launchpad indexer (TokenLaunch.marketCapUsd).
   *  null when unknown / not yet trading (e.g. presale) — such streams are
   *  excluded from the market-cap-ranked carousel. */
  marketCapUsd: number | null;
}

/** One live-stream card on the Live page. */
export interface LiveStreamCardVM {
  id: string;
  title: string;
  /** Cover/background image (the card thumbnail). null → gradient fallback. */
  backgroundUrl: string | null;
  /** "AUDIO" space vs "VIDEO" room — drives the card's medium label. */
  mode: "AUDIO" | "VIDEO";
  host: {
    /** Host/creator user id — used to dedupe one-live-per-account + rank by
     *  follower count ("Trending creators"). */
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    /** Verification/org badges shown next to the @handle (founder gold check /
     *  paid-org badge). From getBadgesForUsers; omitted when the host has none. */
    badges?: UserBadge[];
  };
  /** The stream's CREATOR (Stream.creatorId), set on REAL rows only. `host`
   *  is hosts[0] for display and can be a co-host; opening the room keys
   *  host chrome (End Space, Requests, moderation) on these instead. Demo
   *  cards leave them undefined and the opener falls back to `host`. */
  creatorId?: string;
  creatorUsername?: string;
  creatorDisplayName?: string | null;
  creatorAvatarUrl?: string | null;
  /** Live audience count (LiveKit participants minus hosts). 0 if unknown
   *  (bridge rooms, LiveKit miss). NOTE: runtime-only — not persisted. */
  viewerCount: number;
  /** Up to 5 sampled audience members for the stacked-avatar group. */
  audienceSample: { id: string; username: string; avatarUrl: string | null }[];
  /** ISO timestamp the stream went live, or null. */
  startedAt: string | null;
  /** CREATOR = host is the tagged token's VERIFIED creator; else COMMUNITY. */
  spaceType: "CREATOR" | "COMMUNITY";
  /** Token-live (tied to a token) vs plain content stream — drives the badge. */
  isTokenLive: boolean;
  /** The surfaced token (ticker + market cap), or null for content streams. */
  token: LiveStreamToken | null;
  /** Creator opted into "Show Trading View by default" in Advanced Settings at
   *  create time. Only meaningful when a token is surfaced; drives whether a card
   *  click opens the room in Trading View vs Video/Audio. Defaults false. */
  showTradingViewDefault: boolean;
  /** sigma-live-* bridge rooms have no real LiveKit room behind them. */
  isBridge: boolean;
  /** False when this featured card is actually a RECORDED replay surfaced in the
   *  hero/thumbnail strip (a DEMO preview aid), not a live broadcast — drives the
   *  hero's LIVE vs REPLAY badge. Undefined/true = live. */
  isLive?: boolean;
  /** Engagement totals for the card's reaction row. Optional — there is no
   *  persisted heart/diamond counter yet, so the real assembler leaves these
   *  undefined (the row then shows 0). The /dev preview seeds demo values. */
  heartCount?: number;
  diamondCount?: number;
  /** Playback/preview URL for a VIDEO stream's live feed (HLS / preview loop).
   *  When set AND mode === "VIDEO", the card plays it (poster = backgroundUrl);
   *  otherwise the card shows the cover graphic. No per-card streaming source
   *  exists in prod yet (needs HLS/LiveKit infra) — the /dev preview supplies a
   *  sample clip to demonstrate the behavior. */
  videoUrl?: string;
  /** A still video FRAME (JPEG) for VIDEO streams — the resting card/strip
   *  thumbnail, instead of the uploaded backgroundUrl graphic. Null for AUDIO and
   *  until generated; the UI falls back to backgroundUrl. */
  thumbnailUrl?: string | null;
}

/** Minimal shape needed to SHARE a stream (Repost / Quote Post / Send via DM).
 *  Both LiveStreamCardVM and ReplayCardVM satisfy it structurally, so the share
 *  menu (LiveCardMenu) + quote composer (QuoteStreamModal) work on live cards
 *  AND replay cards without each carrying the other's full VM. */
export interface StreamShareTarget {
  id: string;
  title: string;
  backgroundUrl: string | null;
  host: { username: string; avatarUrl: string | null };
  /** Surfaced token, when the stream has one (live token rooms). */
  token?: { ticker: string; imageUrl: string | null } | null;
}

/** A past, recorded stream (the Replays row). */
export interface ReplayCardVM {
  id: string;
  title: string;
  backgroundUrl: string | null;
  host: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
  /** Direct recording URL when available; else null (still processing). */
  recordingUrl: string | null;
  /** A still video FRAME (JPEG) for VIDEO replays — the resting card thumbnail,
   *  instead of the uploaded backgroundUrl graphic. Null for AUDIO / until
   *  generated; the card falls back to backgroundUrl. */
  thumbnailUrl?: string | null;
  /** Stream medium — seeds the clip editor's mode-aware visuals. Optional;
   *  defaults to AUDIO in the clip space when absent. */
  mode?: "AUDIO" | "VIDEO";
  /** Recording length in seconds (endedAt − startedAt) — drives the clip
   *  editor's scrub bar + the card's duration badge. Undefined when unknown. */
  durationSec?: number;
  /** ISO timestamp the stream ended — drives the "streamed Nh ago" label.
   *  null/undefined when unknown. */
  endedAt?: string | null;
  /** DEMO-only deterministic "tuned in" total; null in prod (no peak field). */
  tunedInTotal: number | null;
  /** Engagement totals for the reaction row (DEMO-seeded; undefined → 0). */
  heartCount?: number;
  diamondCount?: number;
}

/** A short clip in the "Trending clips" row. Neutral VM — decoupled from the
 *  demo MockClip fixtures: the preview maps mock data into this shape, and a real
 *  assembler would fill it from a future Clip source. */
export interface ClipCardVM {
  id: string;
  title: string;
  /** Poster image; null → gradient fallback. */
  thumbnailUrl: string | null;
  /** Clip playback URL — when set, the card plays it on hover (muted, with a
   *  sound toggle). No Clip source exists in prod yet, so the assembler only
   *  fills this in DEMO mode; otherwise the card just shows the poster. */
  videoUrl?: string;
  /** Play / view count. */
  views: number;
  author: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
}

/** A horizontal carousel: a titled, ordered list of live cards. */
export interface LiveSection {
  /** Stable key for React; will also key the future full-category routes
   *  (the "Show all" affordance was removed until those pages exist). */
  key: string;
  title: string;
  items: LiveStreamCardVM[];
}

/** What the Live tab of the phone's home page is drawn from
 *  (GET /api/streams/live/grid): the rooms that are on, each of them once. */
export interface LiveGridData {
  /** True if a DB query failed. */
  failed: boolean;
  /** The most listened to first. */
  rooms: LiveStreamCardVM[];
  /** Of those, the ones about a token, by its market cap: their ids. */
  tokens: string[];
  /** And the rest, by how many follow whoever hosts them. */
  creators: string[];
  clips: ClipCardVM[];
  /** The rooms that are over, newest first. */
  past: ReplayCardVM[];
}

/** Everything the redesigned Live page needs, assembled server-side. */
export interface LivePageData {
  /** True if a DB query failed — page shows the existing degraded banner. */
  failed: boolean;
  /** Featured lives for the cycling hero + thumbnail strip (top by viewers).
   *  Empty when nothing is live. */
  featured: LiveStreamCardVM[];
  /** Carousels in render order. Empty sections are omitted by the assembler.
   *  (The featured stream may also appear in a section; the page dedupes if it
   *  wants — kept here so each carousel is a complete list.) */
  sections: LiveSection[];
  /** "Trending creators" — live content streams ranked by host follower count
   *  (KOLs). DEMO-seeded today; real follower aggregate is a follow-up. */
  following: LiveStreamCardVM[];
  /** "Trending clips". No Clip model exists yet — DEMO-seeded, [] in prod. */
  clips: ClipCardVM[];
  /** Ended + recorded streams. */
  replays: ReplayCardVM[];
}
