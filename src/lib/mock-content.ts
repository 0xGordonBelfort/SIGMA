// Shared mock content fixtures for design-review surfaces.
//
// Goals:
//   • Same eight personas reused across every surface so the app feels
//     like a coherent community (Maya, Juno, Tobi, Aria, Ash, Ronan,
//     Kira, Leo). Avatars, display names, and @handles match
//     MockHomeTimeline in the test live-room exactly.
//   • Numbers stay realistic: clip view counts in 4-6 digits, listener
//     counts in the low thousands for hot rooms, follower counts in the
//     5-figure range for power users.
//   • Pure data — no React. Every surface that pulls from this file
//     just maps over the array into its own card component.
//
// To swap in real data later, these fixtures all conform to the same
// types the real APIs return (PostCardData, LiveSpaceCardData, etc.),
// so a `.length === 0 ? MOCK : real` guard is the only swap needed.

import type { PostCardData } from "@/components/post/PostCard";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import type { UserBadge } from "@/components/org/BadgeIcon";
// Value import (NOT type-only) — used by the demo leaderboard / callout
// cohorts at the foot of this file.
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";

/* ─── Personas ────────────────────────────────────────────────────── */

export interface MockPersona {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
  bio: string;
  followers: number;
  following: number;
  points: number;
}

const FOUNDER_BADGE: UserBadge = {
  kind: "FOUNDER",
  orgSlug: "founder",
  orgName: "Sigma Founder",
  badgeUrl: null,
  goldCheck: true,
};

const DELTA_BADGE: UserBadge = {
  kind: "ORG",
  orgSlug: "delta-labs",
  orgName: "Delta Labs",
  badgeUrl: null,
  goldCheck: false,
};

const PUMP_BADGE: UserBadge = {
  kind: "ORG",
  orgSlug: "pump-collective",
  orgName: "Pump Collective",
  badgeUrl: null,
  goldCheck: false,
};

const MATRIX_BADGE: UserBadge = {
  kind: "GREEN_MATRIX",
  orgSlug: "matrix",
  orgName: "Matrix subscriber",
  badgeUrl: null,
};

export const PERSONAS: MockPersona[] = [
  {
    id: "u_maya",
    username: "shippingdaily",
    displayName: "Maya",
    avatarUrl: "https://picsum.photos/seed/test-maya/240/240",
    badges: [FOUNDER_BADGE],
    bio: "Building in public. Solo founder. Spaces every Tue + Thu @ 10am PT. Currently shipping ai notes for OBS.",
    followers: 18_420,
    following: 312,
    points: 41_800,
  },
  {
    id: "u_juno",
    username: "junodelta",
    displayName: "Juno",
    avatarUrl: "https://picsum.photos/seed/test-juno/240/240",
    badges: [DELTA_BADGE],
    bio: "Delta Labs ⟁ partner. Hunting alpha in the live audio space. DMs open for builders.",
    followers: 12_080,
    following: 489,
    points: 27_650,
  },
  {
    id: "u_tobi",
    username: "tobimakes",
    displayName: "Tobi",
    avatarUrl: "https://picsum.photos/seed/test-tobi/240/240",
    badges: [FOUNDER_BADGE, PUMP_BADGE],
    bio: "Designer turned founder. I post my hot takes here so I don't post them on X.",
    followers: 32_140,
    following: 198,
    points: 58_300,
  },
  {
    id: "u_aria",
    username: "ariascout",
    displayName: "Aria",
    avatarUrl: "https://picsum.photos/seed/test-aria/240/240",
    badges: [],
    bio: "Crypto VC scout. I run a Tuesday night office-hours space. Pitch me below 🎤",
    followers: 9_360,
    following: 720,
    points: 14_220,
  },
  {
    id: "u_ash",
    username: "ashbuilds",
    displayName: "Ash",
    avatarUrl: "https://picsum.photos/seed/test-ash/240/240",
    badges: [DELTA_BADGE],
    bio: "Builder. Shipping a new product every 3 weeks until something hits.",
    followers: 6_480,
    following: 540,
    points: 11_080,
  },
  {
    id: "u_ronan",
    username: "ronanmint",
    displayName: "Ronan",
    avatarUrl: "https://picsum.photos/seed/test-ronan/240/240",
    badges: [],
    bio: "Longevity nerd · cold plunges · 5am club · NFT collector since 2021.",
    followers: 4_120,
    following: 380,
    points: 7_960,
  },
  {
    id: "u_kira",
    username: "kirawave",
    displayName: "Kira",
    avatarUrl: "https://picsum.photos/seed/test-kira/240/240",
    badges: [PUMP_BADGE],
    bio: "Pump Collective lead. Talking memes, micro-caps, and liquidity. New mint dropping next week.",
    followers: 22_950,
    following: 412,
    points: 33_510,
  },
  {
    id: "u_leo",
    username: "leofounder",
    displayName: "Leo",
    avatarUrl: "https://picsum.photos/seed/test-leo/240/240",
    badges: [FOUNDER_BADGE],
    bio: "Two-time founder. One exit. Now working on Sigma-native tooling for live builders.",
    followers: 14_780,
    following: 290,
    points: 24_440,
  },
];

const personaByHandle = new Map(PERSONAS.map((p) => [p.username, p]));
export function getPersonaByHandle(username: string): MockPersona | null {
  return personaByHandle.get(username) ?? null;
}

/* ─── Extra audience pool — fills out live-room PFP grids ────────── */

/** Lighter persona shape used only as audience fill in live spaces.
 *  No bio / follower / points data — just enough for an audience
 *  tile (avatar + handle + optional badge). The 8 hero PERSONAS
 *  remain the only consistent characters across posts / clips /
 *  profiles; these are background-extras for the live grid. */
export interface MockAudiencePersona {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
}

function audience(
  username: string,
  displayName: string,
  badges: UserBadge[] = []
): MockAudiencePersona {
  return {
    id: `aud_${username}`,
    username,
    displayName,
    avatarUrl: `https://picsum.photos/seed/sigma-aud-${username}/120/120`,
    badges,
  };
}

/** 31 audience-only personas. Mix of plain handles, founder-style
 *  handles, and crypto-flavoured ones so the grid reads like a real
 *  cross-section of Sigma. A handful carry org / founder badges so
 *  the BadgeRow inside tiles isn't always empty; the trailing nine
 *  verified traders exist for the Syndicates member pool. */
export const EXTRA_AUDIENCE: MockAudiencePersona[] = [
  audience("nightcap", "Sam"),
  audience("miradev", "Mira", [DELTA_BADGE]),
  audience("inescode", "Ines"),
  audience("jasperj", "Jasper"),
  audience("wrenwrites", "Wren"),
  audience("echofm", "Echo", [PUMP_BADGE]),
  audience("liorx", "Lior"),
  audience("remyhandles", "Remy"),
  audience("sorashapes", "Sora"),
  audience("kyokineticx", "Kyo", [FOUNDER_BADGE]),
  audience("veeverse", "Vee"),
  audience("hexnext", "Hex"),
  audience("daltonbuilds", "Dalton"),
  audience("nikoreaper", "Niko", [PUMP_BADGE]),
  audience("piperlabs", "Piper"),
  audience("oakglyph", "Oak"),
  audience("rivvr", "Riv"),
  audience("flynnotes", "Flynn"),
  audience("zaramints", "Zara", [DELTA_BADGE]),
  audience("amaribuilds", "Amari"),
  audience("orinwrites", "Orin"),
  audience("kestrelco", "Kestrel", [FOUNDER_BADGE]),
  // Verified-trader block (gold check) — added for the Syndicates member
  // pool: a Syndicate can only be formed from Verified Badge holders, and
  // the pre-existing cast carried just five gold checks. Same audience()
  // shape, so every other EXTRA_AUDIENCE surface picks them up too.
  audience("satsdealer", "Sats Dealer", [FOUNDER_BADGE, MATRIX_BADGE]),
  audience("candlemath", "Candle Math", [FOUNDER_BADGE]),
  audience("perpqueen", "Perp Queen", [FOUNDER_BADGE, MATRIX_BADGE]),
  audience("basisbaron", "Basis Baron", [FOUNDER_BADGE]),
  audience("chartsurgeon", "Chart Surgeon", [FOUNDER_BADGE, MATRIX_BADGE]),
  audience("orderflow_ori", "Ori Flow", [FOUNDER_BADGE]),
  audience("greeksgreta", "Greta Greeks", [FOUNDER_BADGE]),
  audience("fundingphil", "Funding Phil", [FOUNDER_BADGE, MATRIX_BADGE]),
  audience("wickhunterx", "Wick Hunter", [FOUNDER_BADGE]),
];

/* ─── Helpers ─────────────────────────────────────────────────────── */

function isoMinutesAgo(min: number): string {
  return new Date(Date.now() - min * 60_000).toISOString();
}

function authorOf(p: MockPersona): PostCardData["author"] {
  return {
    id: p.id,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    badges: p.badges,
  };
}

/* ─── For You — text + media + space + quote-post mix ─────────────── */

export const MOCK_FOR_YOU_POSTS: PostCardData[] = [
  {
    id: "p_fy_1",
    body:
      "Sigma feels like the only place builders + collectors actually hang out 24/7. Spaces all day, hackathons all night.",
    type: "TEXT",
    createdAt: isoMinutesAgo(2),
    author: authorOf(PERSONAS[0]),
    media: [],
    counts: { likes: 412, comments: 18, bookmarks: 64, reposts: 64 },
    reactions: [
      { emoji: "🔥", count: 184 },
      { emoji: "💯", count: 96 },
      { emoji: "❤️", count: 132 },
    ],
  },
  {
    id: "p_fy_2",
    body:
      "Just dropped my deck inside a Σ Space and got 6 inbound calls in 20 minutes. Distribution > everything.",
    type: "PHOTO",
    createdAt: isoMinutesAgo(11),
    author: authorOf(PERSONAS[3]),
    media: [
      {
        id: "m_fy_2_1",
        url: "https://picsum.photos/seed/sigma-deck/900/600",
        thumbnailUrl: null,
        kind: "image",
        width: 900,
        height: 600,
      },
    ],
    counts: { likes: 287, comments: 41, bookmarks: 52, reposts: 41 },
    reactions: [
      { emoji: "🚀", count: 98 },
      { emoji: "🔥", count: 76 },
    ],
  },
  {
    id: "p_fy_3",
    body:
      "Hot take: live audio + token-gated rooms is going to do for crypto what Discord did for gaming. The next 100 founders here are all early.",
    type: "TEXT",
    createdAt: isoMinutesAgo(34),
    author: authorOf(PERSONAS[2]),
    media: [],
    counts: { likes: 1_204, comments: 73, bookmarks: 218, reposts: 312 },
    reactions: [
      { emoji: "💯", count: 412 },
      { emoji: "🔥", count: 286 },
      { emoji: "🚀", count: 194 },
    ],
  },
  {
    id: "p_fy_4",
    // Ronan is LIVE in exactly one room, and it is the same room the Live
    // rail card below points at (ls_ronan_longevity). The embedded stream
    // therefore reuses that room's id / title / art rather than declaring a
    // second one: a host with two simultaneous rooms — previously with the
    // identical 487 listeners on both — contradicts itself in a single
    // scroll of For You, and the id being a real MOCK_LIVE_SPACES id is
    // also what lets findLiveSpace() resolve this card.
    body: "Room's open — wallet review + cold-plunge takes. Come through.",
    type: "TEXT",
    createdAt: isoMinutesAgo(58),
    author: authorOf(PERSONAS[5]),
    media: [],
    counts: { likes: 196, comments: 14, bookmarks: 28, reposts: 28 },
    stream: {
      id: "ls_ronan_longevity",
      title: "Cold plunges, sauna stacks, and 5am routines",
      backgroundUrl: "https://picsum.photos/seed/sigma-live-ronan/960/600",
      status: "LIVE",
      recordingUrl: null,
      recordingEnabled: true,
      hosts: [
        {
          id: PERSONAS[5].id,
          username: PERSONAS[5].username,
          displayName: PERSONAS[5].displayName,
          avatarUrl: PERSONAS[5].avatarUrl,
        },
        {
          id: PERSONAS[7].id,
          username: PERSONAS[7].username,
          displayName: PERSONAS[7].displayName,
          avatarUrl: PERSONAS[7].avatarUrl,
        },
      ],
      listenerCount: 487,
      audience: PERSONAS.slice(1, 4).map((p) => ({
        id: p.id,
        username: p.username,
        avatarUrl: p.avatarUrl,
      })),
    },
  },
  {
    id: "p_fy_5",
    body:
      "Kira just super-chatted $50 into the room. Whole space went quiet. Then she said: \"Mint's tonight.\" Goosebumps.",
    type: "TEXT",
    createdAt: isoMinutesAgo(96),
    author: authorOf(PERSONAS[7]),
    media: [],
    counts: { likes: 540, comments: 38, bookmarks: 71, reposts: 73 },
    reactions: [
      { emoji: "💎", count: 312 },
      { emoji: "🔥", count: 142 },
    ],
  },
  {
    id: "p_fy_6",
    body:
      "Snapshot from last night's hackathon hosted inside a Σ Space. ~80 builders shipped a working POC by 2am.",
    type: "PHOTO",
    createdAt: isoMinutesAgo(180),
    author: authorOf(PERSONAS[4]),
    media: [
      {
        id: "m_fy_6_1",
        url: "https://picsum.photos/seed/sigma-hackathon/900/700",
        thumbnailUrl: null,
        kind: "image",
        width: 900,
        height: 700,
      },
    ],
    counts: { likes: 873, comments: 92, bookmarks: 184, reposts: 121 },
    reactions: [
      { emoji: "🔥", count: 314 },
      { emoji: "🚀", count: 218 },
      { emoji: "🙌", count: 142 },
    ],
  },
  {
    id: "p_fy_7",
    body:
      "Reminder: every founder I respect is on a Σ space at least once a week. The signal-to-noise here is unreal.",
    type: "TEXT",
    createdAt: isoMinutesAgo(240),
    author: authorOf(PERSONAS[1]),
    media: [],
    counts: { likes: 632, comments: 27, bookmarks: 91, reposts: 89 },
  },
  {
    id: "p_fy_8",
    body:
      "Just minted the first 'Sigma OG' badge to my wall. Unlocked a private room for top-100 supporters. The line keeps moving.",
    type: "TEXT",
    createdAt: isoMinutesAgo(360),
    author: authorOf(PERSONAS[6]),
    media: [],
    counts: { likes: 1_482, comments: 64, bookmarks: 296, reposts: 248 },
    reactions: [
      { emoji: "💎", count: 612 },
      { emoji: "🚀", count: 284 },
    ],
  },
];

/* ─── Trending — different mix, higher engagement ─────────────────── */

export const MOCK_TRENDING_POSTS: PostCardData[] = [
  {
    id: "p_tr_1",
    body:
      "🚨 Liquidity wave incoming. Three of the top hosts on Sigma are running coordinated drops next week. Watch the Live tab.",
    type: "TEXT",
    createdAt: isoMinutesAgo(48),
    author: authorOf(PERSONAS[6]),
    media: [],
    counts: { likes: 4_812, comments: 184, bookmarks: 632, reposts: 1_204 },
    reactions: [
      { emoji: "🔥", count: 1_482 },
      { emoji: "🚀", count: 912 },
      { emoji: "💎", count: 612 },
    ],
  },
  {
    id: "p_tr_2",
    body:
      "Best Spaces I've heard this month, ranked: 1) Aria's Tuesday office hours 2) Tobi's design crit 3) Maya's post-mortems. Share your top three below.",
    type: "TEXT",
    createdAt: isoMinutesAgo(120),
    author: authorOf(PERSONAS[7]),
    media: [],
    counts: { likes: 2_140, comments: 312, bookmarks: 412, reposts: 487 },
  },
  {
    id: "p_tr_3",
    body:
      "Posting this clip publicly — Tobi shut down a bear with 17 words. Best 9 seconds on the platform this week.",
    type: "VIDEO",
    createdAt: isoMinutesAgo(180),
    author: authorOf(PERSONAS[1]),
    media: [
      {
        id: "m_tr_3_1",
        url: "https://picsum.photos/seed/sigma-clip-trending/900/1600",
        thumbnailUrl: "https://picsum.photos/seed/sigma-clip-trending/900/1600",
        kind: "video",
        width: 900,
        height: 1600,
      },
    ],
    counts: { likes: 3_204, comments: 218, bookmarks: 540, reposts: 612 },
    reactions: [
      { emoji: "🔥", count: 1_120 },
      { emoji: "💯", count: 612 },
    ],
  },
  {
    id: "p_tr_4",
    body:
      "Sigma points payout went out this morning — top 100 took home a real chunk. The leaderboard race is heating up.",
    type: "TEXT",
    createdAt: isoMinutesAgo(300),
    author: authorOf(PERSONAS[0]),
    media: [],
    counts: { likes: 1_908, comments: 124, bookmarks: 287, reposts: 196 },
    reactions: [
      { emoji: "💎", count: 814 },
      { emoji: "🙌", count: 312 },
    ],
  },
  {
    id: "p_tr_5",
    body:
      "If you're new here: hit Live, find a host you respect, listen for 30 minutes, drop a thoughtful question. The doors are open.",
    type: "TEXT",
    createdAt: isoMinutesAgo(420),
    author: authorOf(PERSONAS[2]),
    media: [],
    counts: { likes: 2_840, comments: 91, bookmarks: 612, reposts: 312 },
  },
];

/* ─── Live Spaces — mix of audio + video, varied listener counts ──── */

export const MOCK_LIVE_SPACES: LiveSpaceCardData[] = [
  {
    id: "ls_aria_office_hours",
    title: "Tuesday office hours · pitch your seed round",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/sigma-live-aria/960/600",
    startedAt: isoMinutesAgo(72),
    creator: {
      id: PERSONAS[3].id,
      username: PERSONAS[3].username,
      displayName: PERSONAS[3].displayName,
      avatarUrl: PERSONAS[3].avatarUrl,
    },
    hosts: [
      // Aria (creator) — VC scout running the room
      {
        id: PERSONAS[3].id,
        username: PERSONAS[3].username,
        displayName: PERSONAS[3].displayName,
        avatarUrl: PERSONAS[3].avatarUrl,
      },
      // Juno — Delta Labs partner sitting in to ask questions
      {
        id: PERSONAS[1].id,
        username: PERSONAS[1].username,
        displayName: PERSONAS[1].displayName,
        avatarUrl: PERSONAS[1].avatarUrl,
      },
      // Tobi — designer / founder giving rapid feedback on pitches
      {
        id: PERSONAS[2].id,
        username: PERSONAS[2].username,
        displayName: PERSONAS[2].displayName,
        avatarUrl: PERSONAS[2].avatarUrl,
      },
    ],
    listenerEstimate: 2_412,
  },
  {
    id: "ls_tobi_design",
    title: "Design crit Friday — bring your worst shot",
    mode: "VIDEO",
    backgroundUrl: "https://picsum.photos/seed/sigma-live-tobi/960/600",
    startedAt: isoMinutesAgo(28),
    creator: {
      id: PERSONAS[2].id,
      username: PERSONAS[2].username,
      displayName: PERSONAS[2].displayName,
      avatarUrl: PERSONAS[2].avatarUrl,
    },
    hosts: [
      {
        id: PERSONAS[2].id,
        username: PERSONAS[2].username,
        displayName: PERSONAS[2].displayName,
        avatarUrl: PERSONAS[2].avatarUrl,
      },
      {
        id: PERSONAS[7].id,
        username: PERSONAS[7].username,
        displayName: PERSONAS[7].displayName,
        avatarUrl: PERSONAS[7].avatarUrl,
      },
      {
        id: PERSONAS[4].id,
        username: PERSONAS[4].username,
        displayName: PERSONAS[4].displayName,
        avatarUrl: PERSONAS[4].avatarUrl,
      },
    ],
    listenerEstimate: 4_872,
  },
  {
    id: "ls_kira_meme",
    title: "Memecoin morning · live trades + chart talk",
    mode: "VIDEO",
    backgroundUrl: "https://picsum.photos/seed/sigma-live-kira/960/600",
    startedAt: isoMinutesAgo(120),
    creator: {
      id: PERSONAS[6].id,
      username: PERSONAS[6].username,
      displayName: PERSONAS[6].displayName,
      avatarUrl: PERSONAS[6].avatarUrl,
    },
    hosts: [
      {
        id: PERSONAS[6].id,
        username: PERSONAS[6].username,
        displayName: PERSONAS[6].displayName,
        avatarUrl: PERSONAS[6].avatarUrl,
      },
    ],
    listenerEstimate: 1_840,
  },
  {
    id: "ls_maya_postmortem",
    title: "Post-mortem: why my last launch flopped",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/sigma-live-maya/960/600",
    startedAt: isoMinutesAgo(45),
    creator: {
      id: PERSONAS[0].id,
      username: PERSONAS[0].username,
      displayName: PERSONAS[0].displayName,
      avatarUrl: PERSONAS[0].avatarUrl,
    },
    hosts: [
      {
        id: PERSONAS[0].id,
        username: PERSONAS[0].username,
        displayName: PERSONAS[0].displayName,
        avatarUrl: PERSONAS[0].avatarUrl,
      },
    ],
    listenerEstimate: 938,
  },
  {
    id: "ls_ash_focus",
    title: "Builder focus block · ship-along · 2hr",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/sigma-live-ash/960/600",
    startedAt: isoMinutesAgo(15),
    creator: {
      id: PERSONAS[4].id,
      username: PERSONAS[4].username,
      displayName: PERSONAS[4].displayName,
      avatarUrl: PERSONAS[4].avatarUrl,
    },
    hosts: [
      {
        id: PERSONAS[4].id,
        username: PERSONAS[4].username,
        displayName: PERSONAS[4].displayName,
        avatarUrl: PERSONAS[4].avatarUrl,
      },
    ],
    listenerEstimate: 312,
  },
  {
    id: "ls_ronan_longevity",
    title: "Cold plunges, sauna stacks, and 5am routines",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/sigma-live-ronan/960/600",
    startedAt: isoMinutesAgo(95),
    creator: {
      id: PERSONAS[5].id,
      username: PERSONAS[5].username,
      displayName: PERSONAS[5].displayName,
      avatarUrl: PERSONAS[5].avatarUrl,
    },
    hosts: [
      {
        id: PERSONAS[5].id,
        username: PERSONAS[5].username,
        displayName: PERSONAS[5].displayName,
        avatarUrl: PERSONAS[5].avatarUrl,
      },
      // Leo co-hosts. Same pair the p_fy_4 timeline card lists for this
      // room — one room, one cast, whichever surface you open it from.
      {
        id: PERSONAS[7].id,
        username: PERSONAS[7].username,
        displayName: PERSONAS[7].displayName,
        avatarUrl: PERSONAS[7].avatarUrl,
      },
    ],
    listenerEstimate: 487,
  },
];

/* ─── Clips — short-form video previews ───────────────────────────── */

export interface MockClip {
  id: string;
  /** Timeline Post backing this clip, when the reel was built from
   *  real video posts (the feed's Clips tab). Quote/repost actions
   *  target this id; absent on mock fixtures + Clip-table rows,
   *  which have no Post row to reference. */
  postId?: string;
  title: string;
  /** null when a real clip has no stored poster — consumers fall back to the
   *  <video> element's own first frame rather than substituting unrelated
   *  stock imagery. */
  thumbnailUrl: string | null;
  /** Public sample MP4 used by the sidebar Clips reel. The
   *  `<video poster>` attribute falls back to thumbnailUrl if the
   *  network can't reach the sample bucket. */
  videoUrl: string;
  durationSec: number;
  views: number;
  likes: number;
  /** Real engagement counts threaded from the backing Post's
   *  `post.counts` when the reel is built from real video posts
   *  (the feed's Clips tab). Absent on mock fixtures + Clip-table
   *  rows, which keep the local-only demo numbers. */
  comments?: number;
  reposts?: number;
  bookmarks?: number;
  /** Viewer's persisted engagement state on the backing Post — seeds
   *  the rail toggles so they survive close/reopen instead of
   *  resetting. Absent on mock fixtures + Clip-table rows. */
  viewer?: { liked: boolean; reposted: boolean; bookmarked: boolean };
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl: string;
  authorBadges?: UserBadge[];
  postedRel: string;
  /** Clip Studio render lifecycle (PENDING → RENDERING → READY |
   *  FAILED). While PENDING/RENDERING the videoUrl is still the
   *  un-encoded master — none of the studio's edits are baked in — so
   *  the reel badges the clip as "Rendering…". Absent/null = plain
   *  upload (nothing to render) or mock fixture. */
  renderStatus?: string | null;
}

// Public Google "GTV" sample bucket — six small MP4s licensed for
// demo use. They round-robin across MOCK_CLIPS so every clip in the
// reel has its own motion instead of looping the same video.
const SAMPLE_VIDEOS = [
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
];

let __clipVideoCursor = 0;

function clipFor(
  id: string,
  title: string,
  durationSec: number,
  views: number,
  likes: number,
  postedRel: string,
  persona: MockPersona,
  thumbSeed: string
): MockClip {
  const videoUrl =
    SAMPLE_VIDEOS[__clipVideoCursor++ % SAMPLE_VIDEOS.length];
  return {
    id,
    title,
    thumbnailUrl: `https://picsum.photos/seed/${thumbSeed}/600/900`,
    videoUrl,
    durationSec,
    views,
    likes,
    authorUsername: persona.username,
    authorDisplayName: persona.displayName,
    authorAvatarUrl: persona.avatarUrl,
    authorBadges: persona.badges,
    postedRel,
  };
}

export const MOCK_CLIPS: MockClip[] = [
  clipFor(
    "c_1",
    "How to lose the bear in 17 words.",
    9,
    142_300,
    8_412,
    "2h",
    PERSONAS[2],
    "sigma-clip-1"
  ),
  clipFor(
    "c_2",
    "Aria roasts a bad pitch (politely).",
    11,
    96_140,
    4_812,
    "5h",
    PERSONAS[3],
    "sigma-clip-2"
  ),
  clipFor(
    "c_3",
    "Maya's post-mortem hits different at 3am.",
    14,
    78_290,
    3_640,
    "8h",
    PERSONAS[0],
    "sigma-clip-3"
  ),
  clipFor(
    "c_4",
    "Mint's tonight. — Kira",
    7,
    214_800,
    11_204,
    "12h",
    PERSONAS[6],
    "sigma-clip-4"
  ),
  clipFor(
    "c_5",
    "Cold plunge ROI explained in 12 sec.",
    12,
    52_140,
    2_184,
    "1d",
    PERSONAS[5],
    "sigma-clip-5"
  ),
  clipFor(
    "c_6",
    "Building 1 product / 3 weeks: month 4 update.",
    13,
    61_320,
    2_812,
    "1d",
    PERSONAS[4],
    "sigma-clip-6"
  ),
  clipFor(
    "c_7",
    "Why distribution beats product. Hot take.",
    10,
    198_400,
    9_120,
    "2d",
    PERSONAS[7],
    "sigma-clip-7"
  ),
  clipFor(
    "c_8",
    "Delta Labs portfolio Q3 highlights.",
    15,
    44_280,
    1_980,
    "2d",
    PERSONAS[1],
    "sigma-clip-8"
  ),
  clipFor(
    "c_9",
    "Live Super Chat moment that broke the room.",
    8,
    312_400,
    18_640,
    "3d",
    PERSONAS[2],
    "sigma-clip-9"
  ),
];

/* ─── Helpers for compact display ─────────────────────────────────── */

export function formatViewCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

export function formatClipDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Single-line title cap used across every live-space surface. Caps
 *  the visible string at MAX chars and appends `…` for anything
 *  longer. Pair with `whitespace-nowrap overflow-hidden` (or the
 *  Tailwind `truncate` shorthand) on the rendering element to
 *  guarantee no wrap. The callable display still passes the FULL
 *  title to `aria-label` / tooltips so accessibility stays intact. */
export function truncateLiveTitle(title: string, max = 25): string {
  if (title.length <= max) return title;
  return `${title.slice(0, max).trimEnd()}…`;
}

/**
 * Deterministic plausible "Tuned In" total for an ENDED space card.
 *
 * The schema doesn't track peak listeners yet, so wherever we need
 * to render the headphones + count chip on an ended/replay card we
 * derive a stable count from the stream id via FNV-1a hash. Same id
 * always produces the same number, so the card never "shifts" its
 * stat between renders.
 *
 * Default range is 80–4,500, which roughly matches the listener
 * spread we already mock for live spaces — keeps ENDED cards
 * believable next to the LIVE ones in mixed feeds.
 */
export function tunedInFor(
  streamId: string,
  min = 80,
  max = 4_500
): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < streamId.length; i++) {
    h ^= streamId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const span = Math.max(1, max - min);
  return min + (h % span);
}

/* ─── Demo cohorts: leaderboards + callouts ───────────────────────────
 *
 * WHY THESE LIVE HERE. Three API routes (/api/points/leaderboard,
 * /api/callouts/leaderboard, /api/callouts/by-mint) read tables that are
 * empty on this database, so with the demo flag ON those surfaces still
 * rendered nothing. Rather than give each route its own invented cohort —
 * three parallel casts that would disagree about who @tobimakes is and what
 * BONK is worth — all three read the SAME eight PERSONAS defined at the top
 * of this file. The handle on the leaderboard is the handle on the feed post
 * is the handle on the callout header.
 *
 * GATING. Every export below is a FUNCTION that takes the viewer's demo
 * switch as a REQUIRED `demo: boolean`, and every one of them returns an
 * EMPTY result unless `demo`. That is deliberate: an exported const array
 * is one careless import away from putting invented callers into a real
 * surface (this repo has been bitten by exactly that). With the switch off
 * these can only ever contribute nothing, whether or not the call site
 * remembers its own gate — and the three routes gate again on their side.
 *
 * COHERENCE RULES, so the demo cannot contradict itself:
 *   • Points on the board are the persona's OWN `points` field — the same
 *     number their profile prints. Not a second invented total.
 *   • pointsFromCallouts is a SLICE of that total (always < points), which
 *     is what the callouts route documents it to be (SUM of CalloutReward,
 *     one term inside the PTS balance) — never a parallel currency.
 *   • Market caps come from FAKE_SIGMA_LAUNCHES, the same rows the cue cards
 *     render, so "CALLED AT" and "NOW" can never drift from the bubble
 *     directly underneath the callout header.
 *   • ONE LEDGER FEEDS BOTH CALLOUT SURFACES. Every multiple on the callout
 *     board is derived from MINT_CALLOUTS — the same rows the per-token
 *     callout header renders. Nothing below hand-writes a multiple or a
 *     subject ticker for a token call. (It used to, and the two sets
 *     disagreed on screen: the board credited @tobimakes with 42x on BONK
 *     while the BONK card listed a different cast entirely.)
 *   • Every handle named below is one of the eight PERSONAS, so the same
 *     @handle is the same person on the feed, the board and the token card.
 */

/** Live market cap for a fixture ticker, straight off the cue-card row. */
function fixtureMcap(ticker: string): number | null {
  const row = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === ticker);
  return row && row.marketCapUsd > 0 ? row.marketCapUsd : null;
}

/* The called token's display NAME, from the SAME canonical row fixtureMcap
 * reads. The callout card leads with the name and sets the ticker beside it
 * muted; without this the demo cohort would render ticker-only and the two
 * surfaces would disagree about what a callout looks like.
 *
 * ⚠️ LOOKUP, NOT INVENTION. Returns null for a ticker with no canonical row,
 * and the card falls back to leading with the ticker. Never synthesize a name
 * here — a fabricated token name on a card is indistinguishable from a real
 * one to whoever is reading it. */
function fixtureTokenName(ticker: string): string | null {
  return FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === ticker)?.name ?? null;
}

/* ── THE CALL LEDGER — one source for every multiple in the demo ───────
 *
 * This table is the ONLY place a demo call is written down. Both callout
 * surfaces read it:
 *
 *   • GET /api/callouts/by-mint  → demoCalloutsForMint() — the callout
 *     header on a token's Q-card / trade view, which prints
 *     NOW ÷ CALLED AT to one decimal ("42.3×").
 *   • GET /api/callouts/leaderboard → demoCalloutLeaders() — the CALLOUT
 *     RETURNS board, whose bestMultiple / bestSubjectName / bestCalloutAt
 *     are DERIVED from the rows below by bestMintCallByHandle().
 *
 * They previously disagreed: the board hand-wrote a multiple and a ticker
 * while this table independently derived multiples from FAKE_SIGMA_LAUNCHES,
 * so the board credited @tobimakes with 42x on BONK — a token he had never
 * called — and printed 27x for a WIF call whose own header read 2.1x. Never
 * hand-write a bestMultiple again: put the call here and let the board read
 * it. Changing a calledAtMcap below moves BOTH surfaces together.
 *
 * WHICH MINTS, AND WHY ONLY TWO. /api/callouts/by-mint rejects anything that
 * is not base58 (32–44 chars, no 0 O I l) with a 400, and the client skips
 * the request for the same reason. Of the ten FAKE_SIGMA_LAUNCHES rows only
 * WIF and BONK carry mints that satisfy that — the others are 44–45 chars or
 * contain excluded glyphs. So those two are the only tokens whose cue cards
 * can EVER show a callout header, and seeding calls against any other
 * fixture mint would be dead data. It is also why the board's top rows all
 * point at WIF or BONK: those are the only calls the demo can actually open
 * and show the receipts for.
 *
 * The first handle under each mint is the author of the matching demo
 * Q-card in phase2DemoQCards, because useTimelineCallout joins the post
 * author's handle to the caller's handle — if those two disagree the header
 * silently does not render.
 *
 * CALLED-AT CAPS rise as the call gets more recent and all sit under the
 * cue card's live cap, so the callout header stack reads like one climbing
 * chart instead of a scatter. The whole multiple each call floors to is
 * noted per row — that number is what the board publishes, so it is the
 * figure to read when tuning drama.
 */
const MINT_CALLOUTS: Record<
  string,
  {
    ticker: string;
    callers: Array<{
      handle: string;
      calledAtMcap: number;
      daysAgo: number;
      quote: string | null;
    }>;
  }
> = {
  // WIF — cue card MC $1.84B. tobimakes authors the WIF demo Q-card.
  wif3kJgKvqLU7yQ6Vj1VgABHaXYwhfDqNkjUq8sigma: {
    ticker: "WIF",
    callers: [
      // 1.84B / 43.5M  = 42.30× → board 42x
      /* ⚠️ DELIBERATELY LONGER THAN THE 50-CHARACTER CARD PREVIEW. The callouts
       panel cuts a thesis at THESIS_PREVIEW_CHARS and parks the rest behind
       the green magnifier (founder 2026-08-16); with every demo take under
       that limit the truncation and its hover bubble were unreachable in a
       demo room, so the behaviour could not be seen or tested. Demo copy, in
       the demo-copy file — no real caller is being quoted. */
    { handle: "tobimakes",     calledAtMcap: 43_500_000,  daysAgo: 9,  quote: "Pink hat, no leash. Calling it here — the float is tiny, the holder count has doubled in a week, and nobody outside this room is watching it yet. Size accordingly." },
      // 1.84B / 67M    = 27.46× → board 27x
      { handle: "shippingdaily", calledAtMcap: 67_000_000,  daysAgo: 6,  quote: "Still early relative to the float." },
      // 1.84B / 148M   = 12.43× → board 12x
      { handle: "junodelta",     calledAtMcap: 148_000_000, daysAgo: 3,  quote: null },
      // 1.84B / 780M   =  2.36× → board 2x
      { handle: "ronanmint",     calledAtMcap: 780_000_000, daysAgo: 1,  quote: "Late but the chart says continue." },
    ],
  },
  // BONK — cue card MC $1.82B. kirawave authors the BONK demo Q-card.
  BoNk9D8XPnRJZ3rWXBoRGiXC6xjnB7YaB1qpAPsigma: {
    ticker: "BONK",
    callers: [
      // 1.82B / 94M    = 19.36× → board 19x
      { handle: "kirawave",   calledAtMcap: 94_000_000,  daysAgo: 14, quote: "Micro-cap era of this one is over. Called." },
      // 1.82B / 215M   =  8.47× → board 8x
      { handle: "leofounder", calledAtMcap: 215_000_000, daysAgo: 8,  quote: null },
      // 1.82B / 420M   =  4.33× → board 4x
      { handle: "ashbuilds",  calledAtMcap: 420_000_000, daysAgo: 2,  quote: "Adding on strength." },
    ],
  },
};

/** A caller's single best call across every seeded mint. */
interface BestMintCall {
  ticker: string;
  /** Exact ratio — what the callout header prints, to one decimal. */
  multiple: number;
  /** Floored whole multiple — what the BOARD publishes. The real route
   *  documents bestMultiple as `floor(currentMarketCap / calledAt)`
   *  (Callout.lastMultipleAwarded, Int NOT NULL @default(1)), so it is
   *  clamped at 1: that column can never hold 0, and "0x" on a board whose
   *  whole point is returns would read as a bug. */
  whole: number;
  calledAtIso: string;
}

/**
 * Best call per handle, derived from THE CALL LEDGER above. `nowMs` is
 * threaded in (rather than read here) so one board build stamps every row
 * off a single clock — the board's bestCalloutAt then matches the same
 * call's calledAt in the per-mint response exactly.
 */
function bestMintCallByHandle(nowMs: number): Map<string, BestMintCall> {
  const best = new Map<string, BestMintCall>();
  for (const entry of Object.values(MINT_CALLOUTS)) {
    const current = fixtureMcap(entry.ticker);
    // No live cap → the multiple is unknown, not 1. Such a call simply
    // cannot back a board row (same rule demoCalloutsForMint applies).
    if (current == null) continue;
    for (const c of entry.callers) {
      if (!(c.calledAtMcap > 0)) continue;
      const multiple = current / c.calledAtMcap;
      const prev = best.get(c.handle);
      if (prev && prev.multiple >= multiple) continue;
      best.set(c.handle, {
        ticker: entry.ticker,
        multiple,
        whole: Math.max(1, Math.floor(multiple)),
        calledAtIso: new Date(nowMs - c.daysAgo * 86_400_000).toISOString(),
      });
    }
  }
  return best;
}

/* ── Diamond Points leaderboard ───────────────────────────────────── */

/** Row shape of GET /api/points/leaderboard's `top[]`. Redeclared rather
 *  than imported (house pattern) so no client bundle reaches into a server
 *  route module. */
export interface MockLeaderboardRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
}

/**
 * The demo Diamond-Points cohort: the eight hero personas at their own
 * published point totals, padded with twelve audience extras.
 *
 * The pad is capped BELOW Ronan's 7,960 (the lowest hero) so the eight
 * characters the rest of the demo actually talks about always hold the top
 * of the board — a leaderboard whose top row is a name that appears nowhere
 * else is worse than a short leaderboard. Pad points are FNV-derived from
 * the handle via the existing `tunedInFor`, so they are stable across
 * renders and across server/client (no Math.random, no clock).
 *
 * EMPTY unless `demo`.
 */
export function demoPointsLeaderboard(demo: boolean): MockLeaderboardRow[] {
  if (!demo) return [];
  const heroes: MockLeaderboardRow[] = PERSONAS.map((p) => ({
    id: p.id,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    points: p.points,
  }));
  const pad: MockLeaderboardRow[] = EXTRA_AUDIENCE.slice(0, 12).map((a) => ({
    id: a.id,
    username: a.username,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl,
    // 900–7,800: strictly under the lowest hero total (Ronan, 7,960).
    points: tunedInFor(`pts_${a.username}`, 900, 7_800),
  }));
  return [...heroes, ...pad];
}

/** Every handle the demo cohort can put on screen — the eight heroes plus
 *  the audience extras used as leaderboard padding. */
const DEMO_COHORT_HANDLES: ReadonlySet<string> = new Set([
  ...PERSONAS.map((p) => p.username.toLowerCase()),
  ...EXTRA_AUDIENCE.map((a) => a.username.toLowerCase()),
]);

/**
 * True when this handle belongs to the demo cohort rather than a real
 * account. ALWAYS false with the viewer's switch off (`demo` false), so a
 * real user named after a persona is never mistaken for one.
 *
 * WHY IT EXISTS — DEAD LINKS. These handles have no User row (the demo cast
 * is data, not accounts, and this database is frozen), so
 * /profile/<username> hits `notFound()` for every one of them. Any surface
 * that wraps a leaderboard row in `<Link href={`/profile/${row.username}`}>`
 * must check this first and render a plain non-interactive row instead —
 * a 404 clicked in front of an audience is worse than a row that doesn't
 * navigate. Known call sites: src/app/(app)/leaderboard/page.tsx,
 * DiamondLeaderboardPanel.tsx, CalloutLeaderboardModal.tsx.
 */
export function isDemoCohortHandle(
  username: string | null | undefined,
  demo: boolean
): boolean {
  if (!demo || !username) return false;
  return DEMO_COHORT_HANDLES.has(username.toLowerCase());
}

/** Handles the demo viewer FOLLOWS — a deliberate SUBSET of the canonical
 *  eight. Following is therefore a narrower, chronological cut of the same
 *  world (≈half the posts, drawn from four of the eight personas) rather than
 *  a byte-identical copy of For You, which would read as a bug. */
export const DEMO_FOLLOWED_HANDLES: ReadonlySet<string> = new Set([
  "tobimakes",
  "kirawave",
  "ariascout",
  "ashbuilds",
]);

/* ── Callout leaderboard ──────────────────────────────────────────── */

/** Row shape of GET /api/callouts/leaderboard's `rows[]`. */
export interface MockCalloutLeaderRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
  bestMultiple: number;
  calloutCount: number;
  pointsFromCallouts: number;
  bestSubjectName: string | null;
  bestSubjectKind: "TOKEN" | "MARKET" | null;
  bestCalloutAt: string | null;
}

/**
 * Per-persona board record — the columns THE CALL LEDGER cannot supply.
 *
 * DELIBERATELY ABSENT: bestMultiple, bestSubjectName, bestSubjectKind and
 * bestCalloutAt. Those are DERIVED from MINT_CALLOUTS by
 * bestMintCallByHandle(), because a hand-written multiple here is exactly
 * what let the board claim 42x on a token the caller never called. If a
 * persona should top the board, move their call's `calledAtMcap` in the
 * ledger — do not add a number here.
 *
 * `calloutCount` is a career total (OPEN + RESOLVED, all subject kinds), so
 * it is legitimately larger than the handful of calls seeded per mint;
 * `pointsFromCallouts` is always a fraction of that persona's total PTS
 * (see COHERENCE RULES above).
 */
const CALLOUT_RECORD: Array<{
  handle: string;
  calloutCount: number;
  pointsFromCallouts: number;
  /** Board-only best call, for a caller whose best subject is a prediction
   *  MARKET. There is no per-mint surface to contradict — /api/callouts/
   *  by-mint answers for TOKEN subjects only — so this is the one kind of
   *  call that can be stated here without a ledger row behind it. The
   *  subject string must match a market that actually exists in the demo
   *  (phase2DemoQCards' DEMO_MARKET), and the multiple must stay under
   *  CALLOUT_MAX_MULTIPLE (50), the cap the resolver enforces. */
  marketCall?: { subject: string; bestMultiple: number; daysAgo: number };
}> = [
  // Listed in the board order these currently produce; the builder sorts
  // by the route's own comparator regardless, so this order is cosmetic.
  { handle: "tobimakes",     calloutCount: 31, pointsFromCallouts: 18_600 }, // WIF  42x
  { handle: "shippingdaily", calloutCount: 24, pointsFromCallouts: 12_400 }, // WIF  27x
  { handle: "kirawave",      calloutCount: 38, pointsFromCallouts: 9_850 },  // BONK 19x
  { handle: "junodelta",     calloutCount: 19, pointsFromCallouts: 7_200 },  // WIF  12x
  { handle: "leofounder",    calloutCount: 15, pointsFromCallouts: 5_100 },  // BONK  8x
  {
    handle: "ariascout",
    calloutCount: 22,
    pointsFromCallouts: 3_400,
    marketCall: {
      subject: "Will BTC hit $150K before 2026?",
      bestMultiple: 6,
      daysAgo: 3,
    },
  },
  { handle: "ashbuilds",     calloutCount: 11, pointsFromCallouts: 2_050 },  // BONK  4x
  { handle: "ronanmint",     calloutCount: 7,  pointsFromCallouts: 880 },    // WIF   2x
];

/**
 * The demo callout board, pre-sorted by the SAME key the real route ranks
 * on (bestMultiple desc → pointsFromCallouts desc → username asc), so the
 * demo rows and any real rows interleave under one comparator.
 *
 * Every headline number here is READ, never written: bestMultiple is the
 * floored multiple of that caller's best row in THE CALL LEDGER, and
 * bestSubjectName is that row's ticker. Open the token card for the ticker
 * the board names and the header shows the same call, the same date and the
 * same multiple to one decimal.
 *
 * EMPTY unless `demo`.
 */
export function demoCalloutLeaders(demo: boolean): MockCalloutLeaderRow[] {
  if (!demo) return [];
  const now = Date.now();
  const bestByHandle = bestMintCallByHandle(now);

  const rows = CALLOUT_RECORD.flatMap((r) => {
    const p = getPersonaByHandle(r.handle);
    if (!p) return [];

    const mint = bestByHandle.get(r.handle);
    const market = r.marketCall;
    // Whichever call actually landed higher wins, which is what the real
    // route's MAX(lastMultipleAwarded) does across all of a user's calls
    // regardless of subject kind.
    const useMarket =
      market != null && (mint == null || market.bestMultiple > mint.whole);

    // A caller with neither a ledger row nor a market call has no best call
    // to publish. Dropped rather than shown with an invented multiple.
    if (!useMarket && mint == null) return [];

    return [
      {
        userId: p.id,
        username: p.username,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
        badges: p.badges,
        bestMultiple: useMarket ? market!.bestMultiple : mint!.whole,
        calloutCount: r.calloutCount,
        pointsFromCallouts: r.pointsFromCallouts,
        bestSubjectName: useMarket ? market!.subject : mint!.ticker,
        bestSubjectKind: (useMarket ? "MARKET" : "TOKEN") as "TOKEN" | "MARKET",
        bestCalloutAt: useMarket
          ? new Date(now - market!.daysAgo * 86_400_000).toISOString()
          : mint!.calledAtIso,
      },
    ];
  });

  return rows.sort(
    (a, b) =>
      b.bestMultiple - a.bestMultiple ||
      b.pointsFromCallouts - a.pointsFromCallouts ||
      a.username.localeCompare(b.username)
  );
}

/* ── Per-token callouts (the timeline callout header) ─────────────── */

/** Row shape of GET /api/callouts/by-mint's `callouts[]`. */
export interface MockMintCallout {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  calledAt: string;
  calledAtMarketCapUsd: number | null;
  currentMarketCapUsd: number | null;
  multiple: number | null;
  status: string;
  quote: string | null;
  /** Display label for the token that was called — the demo cohort's ticker,
   *  mirroring Callout.subjectName on the real rows so one card renders both. */
  subjectName: string | null;
  mint: string;
  tokenImageUrl: string | null;
  tokenName: string | null;
  tokenTicker: string | null;
  /** Baseline hearts on the call — deterministic demo fiction, same species
   *  as the cue cards' seeded heartsFor(); the panel lays the reader's own
   *  tap on top. */
  heartCount: number;
  hasPosition: null;
  positionUsd: null;
  pnlUsd: null;
  pnlPct: null;
}

/**
 * Demo callers for one mint, newest-first (the ordering the real route
 * returns and the timeline hook assumes). Reads THE CALL LEDGER
 * (MINT_CALLOUTS, defined above with the rest of the callout data) —
 * the same rows the callout board derives its multiples from, so the two
 * surfaces cannot drift. `multiple` is computed against the cue card's own
 * market cap, so the header's NOW ÷ CALLED AT arithmetic lands on the same
 * figure the bubble underneath it prints.
 *
 * EMPTY unless `demo`, and empty for any mint with no seeded callers.
 */
/** Recent demo callouts across EVERY seeded mint, newest first.
 *
 *  The all-tokens sibling of demoCalloutsForMint, for the DEX drawer's
 *  Callouts panel when no chart is open. Built by flattening the SAME
 *  MINT_CALLOUTS table rather than a second cast, so the browsing feed and the
 *  per-token list can never show a different story about the same call.
 *  Returns [] with the switch off, exactly like its sibling. */
export function demoRecentCallouts(
  demo: boolean,
  limit = 24
): MockMintCallout[] {
  if (!demo) return [];
  return Object.keys(MINT_CALLOUTS)
    .flatMap((mint) => demoCalloutsForMint(mint, demo))
    .sort(
      (a, b) => new Date(b.calledAt).getTime() - new Date(a.calledAt).getTime()
    )
    .slice(0, limit);
}

export function demoCalloutsForMint(
  mint: string,
  demo: boolean
): MockMintCallout[] {
  if (!demo) return [];
  const entry = MINT_CALLOUTS[mint];
  if (!entry) return [];
  const current = fixtureMcap(entry.ticker);
  const now = Date.now();
  return entry.callers
    .flatMap((c) => {
      const p = getPersonaByHandle(c.handle);
      if (!p) return [];
      return [
        {
          id: `demo-callout-${entry.ticker}-${c.handle}`,
          handle: p.username,
          name: p.displayName,
          avatarUrl: p.avatarUrl,
          calledAt: new Date(now - c.daysAgo * 86_400_000).toISOString(),
          calledAtMarketCapUsd: c.calledAtMcap,
          currentMarketCapUsd: current,
          multiple: current != null ? current / c.calledAtMcap : null,
          status: "OPEN",
          quote: c.quote,
          // The demo cohort's label is its ticker — same field the real rows
          // carry, so the card renders one way for both.
          subjectName: `$${entry.ticker}`,
          mint,
          // The demo cohort has no launch row; the card falls back to a
          // lettered tile, exactly as it does for a real token with no art.
          tokenImageUrl: null,
          // Display name off the canonical launch table — the same row the
          // market cap above comes from. Null for a ticker with no row, and
          // the card then leads with the ticker instead.
          tokenName: fixtureTokenName(entry.ticker),
          tokenTicker: `$${entry.ticker}`,
          // Seeded off the caller handle so it is stable across renders and
          // differs per row — never random, never a live counter.
          heartCount:
            3 +
            (Array.from(c.handle).reduce((a, ch) => a + ch.charCodeAt(0), 0) %
              46),
          hasPosition: null,
          positionUsd: null,
          pnlUsd: null,
          pnlPct: null,
        } satisfies MockMintCallout,
      ];
    })
    .sort((a, b) => Date.parse(b.calledAt) - Date.parse(a.calledAt));
}
