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

/** 22 audience-only personas. Mix of plain handles, founder-style
 *  handles, and crypto-flavoured ones so the grid reads like a real
 *  cross-section of Sigma. A handful carry org / founder badges so
 *  the BadgeRow inside tiles isn't always empty. */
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
    body: "Going live in 5 minutes — wallet review + cold-plunge takes.",
    type: "TEXT",
    createdAt: isoMinutesAgo(58),
    author: authorOf(PERSONAS[5]),
    media: [],
    counts: { likes: 196, comments: 14, bookmarks: 28, reposts: 28 },
    stream: {
      id: "st_ronan_1",
      title: "Cold-plunge Tuesdays · Wallets and willpower",
      backgroundUrl: "https://picsum.photos/seed/sigma-stream-ronan/900/500",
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
