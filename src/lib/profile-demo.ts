// Demo profile fixtures — everything the profile surfaces need to
// stop rendering as an empty shell on a frozen database.
//
// WHY THIS FILE EXISTS
// --------------------
// This database has exactly two User rows and neither has a single Post,
// Follow, Callout or CreatorSubscription. So /profile/<anyone> renders a
// bare header over "No posts yet.", the five stat tiles all read 0, and the
// followers / following lists are empty. Meanwhile the leaderboard, the
// callout board, the feed, the clips and the live rail are all populated
// with the SAME eight personas from src/lib/mock-content.ts — who have no
// User row at all, so clicking one of them 404s.
//
// This module supplies the profile half of that cohort, and nothing else.
//
// THE RULES IT FOLLOWS (do not relax any of them)
// -----------------------------------------------
//  1. GATED. Every APP-FACING export is a FUNCTION named `demo*` that takes
//     the viewer's demo switch as a REQUIRED trailing `demo: boolean`, and
//     every one of them returns null / [] unless `demo`. Same rule
//     mock-content.ts adopted after an ungated const array leaked invented
//     callers into a real surface. With the switch off this file can only
//     ever contribute nothing to a real route, whether or not the call site
//     remembers its own gate — and every call site gates again on its side.
//     The single exception is DEV_PREVIEW_PROFILE at the foot of the file:
//     the raw builders, for the /preview route that hard-404s outside
//     `next dev`. Same split phase2DemoQCards.ts uses. Never import it from
//     a route a user can reach.
//  2. ONE CAST. Every person named here is a PERSONA or an EXTRA_AUDIENCE
//     member from mock-content.ts, and every token named here is a row of
//     FAKE_SIGMA_LAUNCHES. Nothing invents a ninth persona or an eleventh
//     ticker. Same handle = same person, same ticker = same market cap.
//  3. NO CLOCK, NO RANDOM. Timestamps are static ISO literals and every
//     derived number goes through mock-content's FNV helper `tunedInFor`.
//     These fixtures are rendered by a server component and hydrated by a
//     client one, so a Date.now() here would produce a hydration mismatch
//     (the same reason phase2DemoQCards.ts pins its timestamps). All
//     timestamps sit inside formatRelative's stable "Nd" bucket (< 30 days
//     from the demo window) so server and client always print the same
//     string.
//  4. NO FABRICATED WALLETS OR MONEY. Persona profiles carry NULL for
//     every wallet address, so the header's WalletMenu simply doesn't
//     render rather than showing an invented Solana address next to a copy
//     button. Nothing here quotes a subscription price either — that comes
//     from the server (GET /api/creator-subs/[username]) or not at all.
//  5. COUNTS AGREE. Stat tiles, list lengths and post engagement are all
//     derived from the persona's own published follower / points totals, so
//     the header and the lists underneath it can't contradict each other.
//
// Remove this file (and the `demo*` call sites in
// src/app/(app)/profile/**, src/app/api/users/[username]/followers and
// .../following) when the database has real accounts. Search "profile-demo".

import type { PostCardData } from "@/components/post/PostCard";
import type { ProfileCalloutRow } from "@/components/profile/ProfileCalloutsList";
import type { ProfileCommunity } from "@/components/profile/ProfileCommunities";
import type { UserBadge } from "@/components/org/BadgeIcon";
import {
  PERSONAS,
  EXTRA_AUDIENCE,
  getPersonaByHandle,
  tunedInFor,
  demoCalloutsForMint,
  demoCalloutLeaders,
  type MockPersona,
} from "@/lib/mock-content";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";

/* ─── Static clock ────────────────────────────────────────────────────
 * Anchor date for the demo window. Every timestamp below is expressed as
 * "N days before the anchor" and materialised at module load from these
 * literals — never from Date.now(). See rule 3 above. */
const ANCHOR = Date.parse("2026-08-01T09:00:00.000Z");

/** ISO string `days` (fractional allowed) before the anchor. */
function daysBack(days: number): string {
  return new Date(ANCHOR - days * 86_400_000).toISOString();
}

/* ─── The cast, as profile rows ──────────────────────────────────────── */

/** Everyone the demo can put on a follower / following list: the eight
 *  heroes plus the twenty-two audience extras. Heroes first so a list's
 *  visible top is always the people the rest of the demo talks about. */
interface CastMember {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
  bio: string | null;
}

/**
 * Audience extras carry no bio in mock-content — they are background
 * characters for live-room PFP grids. But they DO appear as rows in the
 * follower lists here, and (since the leaderboard pads with them) as
 * clickable profiles, and a bio-less profile reads as a broken account
 * rather than a quiet one.
 *
 * So each extra gets ONE line, picked deterministically from a small pool.
 * Deliberately generic — an extra must never accumulate enough character
 * to read as a ninth persona, and the pool never names a token or a person
 * so it cannot contradict any other surface. Resolved through this single
 * function so the follower-list row and the profile page always print the
 * same line.
 */
const AUDIENCE_BIOS = [
  "Here for the rooms. Mostly listening.",
  "Trading small, learning fast.",
  "Lurker with a wallet.",
  "In it since the last cycle. Still here.",
  "Charts in the morning, rooms at night.",
  "Collector. Long attention span.",
  "Building quietly.",
  "Always in someone's space.",
] as const;

function audienceBio(handle: string): string {
  return AUDIENCE_BIOS[tunedInFor(`bio_${handle}`, 0, AUDIENCE_BIOS.length)];
}

const CAST: CastMember[] = [
  ...PERSONAS.map((p) => ({
    id: p.id,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    badges: p.badges,
    bio: p.bio,
  })),
  ...EXTRA_AUDIENCE.map((a) => ({
    id: a.id,
    username: a.username,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl,
    badges: a.badges,
    bio: audienceBio(a.username),
  })),
];

const audienceByHandle = new Map(
  EXTRA_AUDIENCE.map((a) => [a.username.toLowerCase(), a])
);

/* ─── Derived stat block ─────────────────────────────────────────────── */

export interface DemoProfileStats {
  followersCount: number;
  followingCount: number;
  postCount: number;
  subscriberCount: number;
  heartsCount: number;
  streamCount: number;
  referralCount: number;
  points: number;
}

/**
 * The five stat tiles + the two lifetime totals on the meta row, derived
 * deterministically from a handle.
 *
 * For one of the eight PERSONAS the follower / following / points figures
 * are their OWN published numbers (the same ones the points leaderboard
 * prints), so a persona cannot have 32,140 followers on the board and a
 * different total on their profile. Everything mock-content doesn't publish
 * is hashed off the handle through `tunedInFor` — stable across renders and
 * across the server/client boundary.
 *
 * An AUDIENCE EXTRA (one of the twelve the points leaderboard pads with)
 * takes its points from the EXACT expression demoPointsLeaderboard() uses —
 * `tunedInFor("pts_" + handle, 900, 7_800)` — so the number on the board is
 * the number on the profile you reach by clicking that row. Its follower
 * band is deliberately an order of magnitude below the heroes': the pad
 * exists precisely because these are smaller accounts.
 *
 * Relationships that must hold, and do:
 *   • hearts  ≫ posts          (a lifetime reaction total, 2–6× followers)
 *   • subs    ≪ followers      (2–8% of the audience pays)
 *   • streams, referrals       small three-digit ceilings
 */
function statsFor(
  handle: string,
  persona: MockPersona | null,
  kind: "hero" | "audience" | "account" = persona ? "hero" : "account"
): DemoProfileStats {
  const h = handle.toLowerCase();
  const followersCount =
    persona?.followers ??
    (kind === "audience"
      ? tunedInFor(`fol_${h}`, 120, 2_600)
      : tunedInFor(`fol_${h}`, 1_400, 26_000));
  const followingCount =
    persona?.following ??
    (kind === "audience"
      ? tunedInFor(`fng_${h}`, 60, 480)
      : tunedInFor(`fng_${h}`, 180, 940));
  const points =
    persona?.points ??
    (kind === "audience"
      ? // MUST match demoPointsLeaderboard()'s pad expression exactly.
        tunedInFor(`pts_${h}`, 900, 7_800)
      : tunedInFor(`pts_prof_${h}`, 6_200, 44_000));
  return {
    followersCount,
    followingCount,
    points,
    postCount:
      kind === "audience"
        ? tunedInFor(`post_${h}`, 12, 180)
        : tunedInFor(`post_${h}`, 140, 960),
    // 2.00× – 5.99× followers.
    heartsCount: Math.round(
      followersCount * (2 + tunedInFor(`hrt_${h}`, 0, 400) / 100)
    ),
    // 2% – 8% of followers.
    subscriberCount:
      kind === "audience"
        ? 0
        : Math.round(followersCount * (tunedInFor(`sub_${h}`, 20, 80) / 1_000)),
    streamCount:
      kind === "audience"
        ? tunedInFor(`str_${h}`, 0, 9)
        : tunedInFor(`str_${h}`, 6, 140),
    referralCount:
      kind === "audience"
        ? tunedInFor(`ref_${h}`, 0, 22)
        : tunedInFor(`ref_${h}`, 5, 280),
  };
}

/* ─── Promoted communities ───────────────────────────────────────────── */

/** Which fixture launches a handle features under their bio. Indices into
 *  FAKE_SIGMA_LAUNCHES; the member count is that token's REAL fixture
 *  holder count and the creator is that token's REAL fixture creator, so
 *  the bubble can't disagree with the token's own cue card. */
const COMMUNITY_PICKS: Record<string, number[]> = {
  tobimakes: [1, 0, 3],      // WIF · GOAT · FWOG
  shippingdaily: [0, 5, 4],  // GOAT · MICHI · MOODENG
  kirawave: [2, 3, 1],       // BONK · FWOG · WIF
  junodelta: [1, 2, 4],      // WIF · BONK · MOODENG
  ariascout: [3, 5, 0],      // FWOG · MICHI · GOAT
  ashbuilds: [2, 4, 3],      // BONK · MOODENG · FWOG
  ronanmint: [1, 5, 2],      // WIF · MICHI · BONK
  leofounder: [2, 0, 1],     // BONK · GOAT · WIF
};

/** Default trio for anyone who isn't one of the eight — the three biggest
 *  fixture markets. */
const DEFAULT_COMMUNITY_PICKS = [1, 2, 0]; // WIF · BONK · GOAT

/**
 * Token-gated communities featured under the bio. EMPTY unless `demo`.
 *
 * The real source (which communities a user promotes) needs the communities
 * workstream wired server-side — there is no user→community pin table — so
 * this stays a fixture. Every row is a REAL FAKE_SIGMA_LAUNCHES token with
 * that token's own creator handle and holder count, which is what makes it
 * safe: the /c/[mint] hub it links to is the same mint the cue cards use.
 */
export function demoProfileCommunities(
  handle: string,
  demo: boolean
): ProfileCommunity[] {
  return demo ? buildProfileCommunities(handle) : [];
}

function buildProfileCommunities(handle: string): ProfileCommunity[] {
  const picks =
    COMMUNITY_PICKS[handle.toLowerCase()] ?? DEFAULT_COMMUNITY_PICKS;
  return picks.flatMap((i) => {
    const l = FAKE_SIGMA_LAUNCHES[i];
    if (!l) return [];
    const creator = getPersonaByHandle(l.creator);
    return [
      {
        mint: l.mint,
        name: l.name,
        imageUrl: l.logoUrl ?? l.imageUrl ?? null,
        ticker: l.ticker,
        // The token's own holder count IS the community's member count —
        // these communities are token-gated by definition.
        memberCount: l.holders,
        creatorHandle: l.creator,
        creatorBadges: creator?.badges ?? [],
      },
    ];
  });
}

/* ─── Identity ───────────────────────────────────────────────────────── */

export interface DemoProfileIdentity {
  id: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  /** Always null — see rule 4. A persona has no wallet on file, so the
   *  header's WalletMenu correctly renders nothing. */
  walletAddress: null;
  bitcoinAddress: null;
  ethereumAddress: null;
  dogecoinAddress: null;
  createdAt: string;
  badges: UserBadge[];
  communities: ProfileCommunity[];
  stats: DemoProfileStats;
}

/** How long each persona has been on Sigma, in days before the anchor.
 *  Ordered roughly by follower size — the biggest accounts joined first. */
const JOINED_DAYS_AGO: Record<string, number> = {
  tobimakes: 640,
  kirawave: 590,
  shippingdaily: 560,
  leofounder: 470,
  junodelta: 420,
  ariascout: 330,
  ashbuilds: 260,
  ronanmint: 190,
};

const PERSONA_SITE: Record<string, string> = {
  tobimakes: "https://tobi.design",
  shippingdaily: "https://shippingdaily.build",
  kirawave: "https://pumpcollective.xyz",
  junodelta: "https://deltalabs.fund",
  ariascout: "https://ariascout.vc",
  ashbuilds: "https://ashbuilds.dev",
  leofounder: "https://leo.build",
};

/**
 * A full profile identity for a member of the DEMO cohort — one of the
 * eight canonical personas, or one of the twenty-two audience extras the
 * points leaderboard pads with.
 *
 * `null` unless `demo` **and** the handle belongs to that cohort, which
 * is exactly what lets /profile/[username] fall through to notFound() with
 * the switch off, unchanged, and what keeps a genuinely nonexistent handle
 * ("/profile/asdfgh") 404ing even with the switch on.
 *
 * The audience extras are included on purpose: they occupy the bottom
 * twelve rows of the demo points leaderboard, and a board where the top
 * eight rows navigate and the rest don't is worse than one where they all
 * do. See isDemoCohortHandle in mock-content.ts — the exact same set.
 */
export function demoPersonaProfile(
  handle: string,
  demo: boolean
): DemoProfileIdentity | null {
  return demo ? buildPersonaProfile(handle) : null;
}

function buildPersonaProfile(handle: string): DemoProfileIdentity | null {
  const h = handle.toLowerCase();

  const p = getPersonaByHandle(h);
  if (p) {
    return {
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      bio: p.bio,
      websiteUrl: PERSONA_SITE[p.username] ?? null,
      avatarUrl: p.avatarUrl,
      // Banner art keyed off the handle so each persona gets its own plate.
      bannerUrl: `https://picsum.photos/seed/sigma-banner-${p.username}/1200/400`,
      walletAddress: null,
      bitcoinAddress: null,
      ethereumAddress: null,
      dogecoinAddress: null,
      createdAt: daysBack(JOINED_DAYS_AGO[p.username] ?? 300),
      badges: p.badges,
      communities: buildProfileCommunities(p.username),
      stats: statsFor(p.username, p, "hero"),
    };
  }

  const a = audienceByHandle.get(h);
  if (a) {
    return {
      id: a.id,
      username: a.username,
      displayName: a.displayName,
      bio: audienceBio(a.username),
      // Extras are small accounts — no personal site. Thin on purpose:
      // they should read as ordinary members, not a second tier of heroes.
      websiteUrl: null,
      avatarUrl: a.avatarUrl,
      bannerUrl: `https://picsum.photos/seed/sigma-banner-${a.username}/1200/400`,
      walletAddress: null,
      bitcoinAddress: null,
      ethereumAddress: null,
      dogecoinAddress: null,
      createdAt: daysBack(tunedInFor(`join_${h}`, 30, 300)),
      badges: a.badges,
      communities: buildProfileCommunities(a.username),
      stats: statsFor(a.username, null, "audience"),
    };
  }

  return null;
}

/**
 * Stat overlay for a REAL account whose columns are all zero. Returns null
 * unless `demo`. The caller must apply each field ONLY where the real
 * value is 0, so a real number always wins — see the call site in
 * src/app/(app)/profile/[username]/page.tsx.
 */
export function demoStatsForRealUser(
  username: string,
  demo: boolean
): DemoProfileStats | null {
  if (!demo) return null;
  return statsFor(username, getPersonaByHandle(username.toLowerCase()));
}

/* ─── DEV-ONLY twins ─────────────────────────────────────────────────
 *
 * /preview hard-404s outside `next dev` (see src/app/preview/page.tsx), and
 * it is the ONE surface that must render fixture content regardless of the
 * app-wide flag — its whole job is reviewing components on canned data.
 *
 * So it gets an UNGATED handle on the same builders, under a name that is
 * itself the warning. Exactly the phase2DemoQCards.ts precedent
 * (PHASE2_DEMO_QCARDS gated / DEV_PREVIEW_QCARDS raw): if you are importing
 * DEV_PREVIEW_PROFILE from a route a user can reach, you are doing it wrong.
 * Every app-facing call site above stays on the gated `demo*` exports.
 */
export const DEV_PREVIEW_PROFILE = {
  identity: buildPersonaProfile,
  posts: buildProfilePosts,
  callouts: buildProfileCallouts,
  followRows: buildFollowRows,
  mutuals: buildMutualFollowers,
  communities: buildProfileCommunities,
  holdings: buildProfileHoldings,
  portfolio: buildProfilePortfolio,
  trading: buildProfileTrading,
  closedPositions: buildProfileClosedPositions,
  launches: buildProfileLaunches,
};

/* ─── Follower / following lists ─────────────────────────────────────── */

export interface DemoFollowRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  badges: UserBadge[];
  viewerFollows: boolean;
}

/**
 * One page of a follow list for `handle`.
 *
 * The cohort is 30 people, so a list can never be longer than 29 rows even
 * though the header above it says 18,420 followers. That is the honest shape
 * of a paginated list — a real profile shows page one, not the whole
 * audience — and it is why the follower COUNT is derived from the persona's
 * published total rather than from `rows.length`.
 *
 * Ordering is a stable FNV hash of (subject, member) so followers and
 * following are different orders of the same cast, and both are identical on
 * every render. EMPTY unless `demo`.
 */
export function demoFollowRows(
  handle: string,
  kind: "followers" | "following",
  demo: boolean
): DemoFollowRow[] {
  return demo ? buildFollowRows(handle, kind) : [];
}

function buildFollowRows(
  handle: string,
  kind: "followers" | "following"
): DemoFollowRow[] {
  const subject = handle.toLowerCase();
  return CAST.filter((c) => c.username !== subject)
    .map((c) => ({
      c,
      rank: tunedInFor(`${kind}_${subject}_${c.username}`, 0, 100_000),
    }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ c }) => ({
      id: c.id,
      username: c.username,
      displayName: c.displayName,
      avatarUrl: c.avatarUrl,
      bio: c.bio,
      badges: c.badges,
      // Roughly a third of the list is already followed back by the viewer,
      // so the list shows both button states instead of a wall of one.
      viewerFollows: tunedInFor(`vf_${subject}_${c.username}`, 0, 3) === 0,
    }));
}

/**
 * Mutual followers for the header's "Followed by …" row — the first three
 * of the follower list plus a plausible total. EMPTY unless `demo`.
 */
export function demoMutualFollowers(
  handle: string,
  demo: boolean
): {
  mutualFollowers: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }[];
  mutualCount: number;
} {
  return demo
    ? buildMutualFollowers(handle)
    : { mutualFollowers: [], mutualCount: 0 };
}

function buildMutualFollowers(handle: string): {
  mutualFollowers: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }[];
  mutualCount: number;
} {
  const rows = buildFollowRows(handle, "followers").slice(0, 3);
  return {
    mutualFollowers: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.displayName,
      avatarUrl: r.avatarUrl,
    })),
    mutualCount: tunedInFor(`mut_${handle.toLowerCase()}`, 8, 180),
  };
}

/* ─── Call Outs tab ──────────────────────────────────────────────────── */

/**
 * A handle's callout record, read (never written) from THE CALL LEDGER in
 * mock-content.ts.
 *
 * Two sources, both derived:
 *   • Token calls — every seeded mint is asked for its callers via
 *     `demoCalloutsForMint`, then filtered to this handle. The called-at
 *     market cap and the date are that ledger row's own, and the multiple
 *     is floor(now ÷ called-at) computed from the SAME FAKE_SIGMA_LAUNCHES
 *     cap the token's cue card prints. So the profile row, the token's
 *     callout header and the callout leaderboard all publish one number.
 *   • The market call — `demoCalloutLeaders()` is the only place a MARKET
 *     subject is published (there is no per-market callout surface to
 *     contradict), so it is lifted from there verbatim rather than restated.
 *   • Older calls — THE CALL LEDGER only seeds the two mints that can
 *     actually resolve a callout header, so it yields exactly one row per
 *     persona while the callout board credits them with 7–38 career calls.
 *     The rest come from QUIET_CALLS below, whose multiples are computed
 *     the same way (live cap ÷ called-at cap) and whose tokens deliberately
 *     have mints no callout header can ever resolve — see the note there.
 *
 * Nothing here hand-writes a multiple. EMPTY unless `demo`.
 */
export function demoProfileCallouts(
  handle: string,
  demo: boolean
): ProfileCalloutRow[] {
  return demo ? buildProfileCallouts(handle) : [];
}

/**
 * THE QUIET CALLS — older entries in a caller's record.
 *
 * WHY THESE TICKERS. /api/callouts/by-mint rejects anything that is not
 * base58 (32–44 chars, no 0 O I l) and the client skips the request for the
 * same reason, so of the ten fixture launches ONLY $WIF and $BONK can ever
 * render a callout header on a token card. Every ticker below is one of the
 * eight that CANNOT — which means a row here can never be contradicted by
 * opening the token, because that token has no caller list to disagree with.
 * $WIF and $BONK are deliberately absent: their callers are THE CALL LEDGER's
 * business and nobody else's.
 *
 * `calledAtMcap` is the only figure written down. The multiple is computed
 * against that token's live FAKE_SIGMA_LAUNCHES cap, exactly as the ledger
 * rows are, so tuning drama means moving a cap — never typing a multiple.
 */
const QUIET_CALLS: Array<{
  ticker: string;
  calledAtMcap: number;
  daysAgo: number;
  resolved: boolean;
}> = [
  // Every daysAgo stays UNDER 30 on purpose: past that, formatRelative drops
  // out of its stable "Nd" bucket into d.toLocaleDateString(), whose output
  // depends on the runtime's default locale — which is a hydration mismatch
  // waiting to happen the moment this list renders inside a client tree (it
  // does, in /preview). Same constraint as the post timestamps above.
  // GOAT live cap $740M
  { ticker: "GOAT", calledAtMcap: 96_000_000, daysAgo: 27, resolved: true },
  { ticker: "GOAT", calledAtMcap: 240_000_000, daysAgo: 14, resolved: false },
  // MOODENG live cap $210M
  { ticker: "MOODENG", calledAtMcap: 24_000_000, daysAgo: 24, resolved: true },
  { ticker: "MOODENG", calledAtMcap: 96_000_000, daysAgo: 11, resolved: false },
  // MICHI live cap $310M
  { ticker: "MICHI", calledAtMcap: 41_000_000, daysAgo: 21, resolved: true },
  { ticker: "MICHI", calledAtMcap: 155_000_000, daysAgo: 8, resolved: false },
  // FWOG live cap $83M
  { ticker: "FWOG", calledAtMcap: 11_400_000, daysAgo: 18, resolved: true },
  { ticker: "FWOG", calledAtMcap: 38_000_000, daysAgo: 4, resolved: false },
];

/** Two quiet calls per handle, chosen by a stable hash so a given profile
 *  always shows the same pair. */
function quietCallsFor(handle: string): ProfileCalloutRow[] {
  const start = tunedInFor(`quiet_${handle}`, 0, QUIET_CALLS.length);
  return [0, 1].flatMap((k) => {
    const c = QUIET_CALLS[(start + k) % QUIET_CALLS.length];
    const live = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === c.ticker);
    // No live cap → the multiple is unknown, not 1. Drop rather than invent
    // (the same rule bestMintCallByHandle applies in mock-content.ts).
    if (!live || live.marketCapUsd <= 0) return [];
    return [
      {
        id: `demo-quiet-callout-${handle}-${c.ticker}-${c.daysAgo}`,
        subjectName: `$${c.ticker}`,
        subjectKind: "TOKEN" as const,
        calledAtMarketCapUsd: c.calledAtMcap,
        lastMultipleAwarded: Math.max(
          1,
          Math.floor(live.marketCapUsd / c.calledAtMcap)
        ),
        status: c.resolved ? "RESOLVED" : "OPEN",
        createdAt: daysBack(c.daysAgo),
        href: `/trade-view-v2/${encodeURIComponent(live.mint)}`,
      },
    ];
  });
}

// The raw builder: reached only past demoProfileCallouts' `demo` gate or from
// DEV_PREVIEW_PROFILE, so it asks the ledger for the demo-on rows.
function buildProfileCallouts(handle: string): ProfileCalloutRow[] {
  const h = handle.toLowerCase();

  const tokenRows: ProfileCalloutRow[] = FAKE_SIGMA_LAUNCHES.flatMap((l) =>
    demoCalloutsForMint(l.mint, true)
      .filter((c) => c.handle.toLowerCase() === h)
      .map((c) => ({
        id: c.id,
        subjectName: `$${l.ticker}`,
        subjectKind: "TOKEN" as const,
        calledAtMarketCapUsd: c.calledAtMarketCapUsd ?? 0,
        lastMultipleAwarded: Math.max(1, Math.floor(c.multiple ?? 1)),
        status: c.status,
        createdAt: c.calledAt,
        // Fixture launches render in /trade-view-v2 (search deep-links
        // prove the route), so the row can link like a real callout.
        href: `/trade-view-v2/${encodeURIComponent(l.mint)}`,
      }))
  );

  const board = demoCalloutLeaders(true).find(
    (r) => r.username.toLowerCase() === h
  );
  const marketRows: ProfileCalloutRow[] =
    board && board.bestSubjectKind === "MARKET" && board.bestSubjectName
      ? [
          {
            id: `demo-callout-market-${h}`,
            subjectName: board.bestSubjectName,
            subjectKind: "MARKET" as const,
            // A prediction market has no market cap — the list prints "—".
            calledAtMarketCapUsd: 0,
            lastMultipleAwarded: board.bestMultiple,
            status: "OPEN",
            createdAt: board.bestCalloutAt ?? daysBack(3),
          },
        ]
      : [];

  return [...tokenRows, ...marketRows, ...quietCallsFor(h)].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
}

/* ─── Holdings tab ───────────────────────────────────────────────────── */

/**
 * The Holdings tab's rows.
 *
 * ProfileHoldings ships its own default list ($GRIND / $WOJAK / $CANDL) —
 * three tickers that exist nowhere else in the app. These rows replace them
 * with canonical FAKE_SIGMA_LAUNCHES tokens, and — this is the point — the
 * dollar value is NOT typed in: it is `amount × that token's own priceUsd`,
 * and the 24h move is that token's own `change24h`. So the position value
 * lines up with the price the cue card prints for the same ticker.
 *
 * The component keeps its amber "Demo data" chip either way; nothing here
 * claims to be a real balance. EMPTY unless `demo` — and an empty result
 * must reach ProfileHoldings as [] (its honest empty state), never as
 * undefined, which falls through to the component's own DEMO_HOLDINGS.
 */
export interface DemoHoldingRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  amount: number;
  valueUsd: number;
  change24h: number;
}

/** Tokens a demo wallet holds, biggest position first. */
const HOLDING_TICKERS = ["WIF", "BONK", "GOAT", "MOODENG", "MICHI", "FWOG"];

export function demoProfileHoldings(
  handle: string,
  demo: boolean
): DemoHoldingRow[] {
  return demo ? buildProfileHoldings(handle) : [];
}

function buildProfileHoldings(handle: string): DemoHoldingRow[] {
  const h = handle.toLowerCase();
  return HOLDING_TICKERS.flatMap((t, i) => {
    const l = FAKE_SIGMA_LAUNCHES.find((x) => x.ticker === t);
    if (!l || !(l.priceUsd > 0)) return [];
    // Target position size shrinks down the list ($1.8K → $120), converted
    // to a token amount at the fixture's own price so value === amount × price.
    const targetUsd = tunedInFor(`hold_${h}_${t}`, 120, 1_800) / (1 + i * 0.35);
    const amount = targetUsd / l.priceUsd;
    return [
      {
        mint: l.mint,
        ticker: l.ticker,
        name: l.name,
        emoji: l.emoji,
        amount: Math.round(amount),
        valueUsd: Math.round(amount) * l.priceUsd,
        change24h: l.change24h,
        // Fixture launches render in /trade-view-v2 — the row deep-links
        // like a real holding (audit 2026-08-10: rows were inert).
        href: `/trade-view-v2/${encodeURIComponent(l.mint)}`,
      },
    ];
  });
}

/* ─── Portfolio + trading metrics ─────────────────────────────────────
 *
 * The header's portfolio box (above the pinned communities) and the two
 * trading figures on the join line. Both are DERIVED FROM
 * buildProfileHoldings — rule 5, counts agree: the box cannot say $4.1K
 * while the Holdings tab directly under it adds up to $3.2K. Nothing here
 * reads a wallet or a fill; the box carries the same amber "Demo data" chip
 * ProfileHoldings does, and BOTH return null with the switch off, in which
 * case the header renders neither (no zeros, no empty box).
 *
 * Swap point when the trade-history read layer lands: build these from the
 * same feed that replaces DEMO_HOLDINGS and drop the two `demo*` call sites
 * in src/app/(app)/profile/[username]/page.tsx.
 */

/** The three windows the widget's 24H / 7D / 30D tabs switch between. */
export type PortfolioRange = "24h" | "7d" | "30d";

export interface DemoPortfolioSeries {
  /** Oldest → newest samples, ending at valueUsd. */
  points: number[];
  /** The window's dollar move — points[last] − points[0], exactly. */
  changeUsd: number;
}

export interface DemoProfilePortfolio {
  /** Liquid cash plus the value of every open position. */
  valueUsd: number;
  /** Stable balance: money that is not in a position ("Total cash"). */
  cashUsd: number;
  /** Everything that is. Not drawn in the widget (FOMO's doesn't show it);
   *  kept because the Positions tab's own total is the same number. */
  investedUsd: number;
  ranges: Record<PortfolioRange, DemoPortfolioSeries>;
}

/** Sample counts per window — one point an hour, six-hourly, then daily. */
const RANGE_SAMPLES: Record<PortfolioRange, number> = {
  "24h": 24,
  "7d": 28,
  "30d": 30,
};

/** Build one window: a walk that ENDS on today's value, having started
 *  `changeUsd` below it. Deterministic (tunedInFor, never Math.random) —
 *  this is rendered by a server component and hydrated by a client one. */
function buildSeries(
  handle: string,
  range: PortfolioRange,
  valueUsd: number,
  changeUsd: number
): DemoPortfolioSeries {
  const n = RANGE_SAMPLES[range];
  const opened = valueUsd - changeUsd;
  const points = Array.from({ length: n }, (_, i) => {
    if (i === 0) return opened;
    if (i === n - 1) return valueUsd;
    // The straight line from open to close, plus a wobble that grows with
    // the window (a month's chart has bigger swings than an afternoon's).
    const t = i / (n - 1);
    const amp = range === "24h" ? 0.018 : range === "7d" ? 0.045 : 0.085;
    const wobble =
      (tunedInFor(`pv_${handle}_${range}_${i}`, 0, 2_000) / 1_000 - 1) * amp;
    return Math.max(0, opened + (valueUsd - opened) * t + valueUsd * wobble);
  });
  return { points, changeUsd };
}

function buildProfilePortfolio(handle: string): DemoProfilePortfolio {
  const h = handle.toLowerCase();
  const rows = buildProfileHoldings(h);
  const investedUsd = rows.reduce((s, r) => s + r.valueUsd, 0);
  // The day's move is each row's OWN 24h percentage converted back into the
  // dollars it moved: value − value ÷ (1 + pct). Summing the moves (rather
  // than applying one blended percentage) is what keeps this honest against
  // the rows the Positions tab lists.
  const change24hUsd = rows.reduce(
    (s, r) => s + (r.valueUsd - r.valueUsd / (1 + r.change24h / 100)),
    0
  );
  // Cash is deliberately small — these are trading wallets and the money is
  // supposed to read as deployed. $18–$940, to the cent.
  const cashUsd = tunedInFor(`cash_${h}`, 1_800, 94_000) / 100;
  const valueUsd = investedUsd + cashUsd;
  // The longer windows are their own figures, not the day's extrapolated:
  // a RETURN on where the book opened (−18%…+52% over a week, −34%…+140% over
  // a month, off the handle hash), converted back into dollars. Stated as a
  // return rather than as a fraction of TODAY's value on purpose: "+140% of
  // today" would put the opening balance below zero, and a portfolio that was
  // never worth less than nothing must never draw a chart that says it was.
  const r7 = tunedInFor(`p7_${h}`, 0, 700) / 1_000 - 0.18;
  const r30 = tunedInFor(`p30_${h}`, 0, 1_740) / 1_000 - 0.34;
  const change7dUsd = valueUsd - valueUsd / (1 + r7);
  const change30dUsd = valueUsd - valueUsd / (1 + r30);
  return {
    valueUsd,
    cashUsd,
    investedUsd,
    ranges: {
      "24h": buildSeries(h, "24h", valueUsd, change24hUsd),
      "7d": buildSeries(h, "7d", valueUsd, change7dUsd),
      "30d": buildSeries(h, "30d", valueUsd, change30dUsd),
    },
  };
}

export function demoProfilePortfolio(
  handle: string,
  demo: boolean
): DemoProfilePortfolio | null {
  return demo ? buildProfilePortfolio(handle) : null;
}

/* ─── Closed positions (the Holdings archive) + launches ──────────────
 *
 * The Holdings tab is the ARCHIVE — open positions AND closed ones (founder
 * 2026-10-06) — while the Positions tab is the live book alone. The open
 * rows are buildProfileHoldings above; these are the closed half.
 *
 * Rule 2 still holds: the closed rows are drawn from the SAME
 * FAKE_SIGMA_LAUNCHES cast, and deliberately from the tickers the open book
 * does NOT hold, so no token is listed as open and closed at once.
 */
export interface DemoClosedPositionRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  /** Realized dollars — what the position actually returned. */
  pnlUsd: number;
  /** The same, as a percent of what it cost. */
  pnlPct: number;
  /** "6d ago" — a static bucket, never Date.now() (rule 3). */
  closedAgo: string;
  href: string;
}

export function demoProfileClosedPositions(
  handle: string,
  demo: boolean
): DemoClosedPositionRow[] {
  return demo ? buildProfileClosedPositions(handle) : [];
}

function buildProfileClosedPositions(handle: string): DemoClosedPositionRow[] {
  const h = handle.toLowerCase();
  const open = new Set(HOLDING_TICKERS);
  return FAKE_SIGMA_LAUNCHES.filter((l) => !open.has(l.ticker))
    .slice(0, 4)
    .map((l, i) => {
      // A closed book is mostly winners with a loser in it. The MIX is
      // positional, not hashed: one band wide enough to span both signs
      // leaves the mix to the hash, and for any given handle the four draws
      // happily land all red or all green. Every third row is the loser, so
      // every handle's archive reads like a history.
      const key = `cl_${h}_${l.ticker}`;
      const pct =
        i % 3 === 1
          ? -(tunedInFor(key, 120, 680) / 10)
          : tunedInFor(key, 180, 2_600) / 10;
      const cost = tunedInFor(`cost_${h}_${l.ticker}`, 180, 4_200);
      return {
        mint: l.mint,
        ticker: l.ticker,
        name: l.name,
        emoji: l.emoji,
        pnlUsd: Math.round(cost * (pct / 100) * 100) / 100,
        pnlPct: Math.round(pct * 10) / 10,
        closedAgo: `${2 + i * 5}d ago`,
        href: `/trade-view-v2/${encodeURIComponent(l.mint)}`,
      };
    });
}

/* ─── Launches ────────────────────────────────────────────────────────
 *
 * What this account has put through the launchpad. NOT hashed from the
 * handle: FAKE_SIGMA_LAUNCHES already records a `creator` per token, so a
 * launch appears on exactly the profile that launched it and on no other.
 * Most handles therefore have NONE, which is correct — the tab says so
 * rather than inventing a launch for everybody.
 */
export interface DemoLaunchRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  phase: "presale" | "live" | "graduated";
  priceUsd: number;
  marketCapUsd: number;
  change24h: number;
  holders: number;
  href: string;
}

export function demoProfileLaunches(
  handle: string,
  demo: boolean
): DemoLaunchRow[] {
  return demo ? buildProfileLaunches(handle) : [];
}

function buildProfileLaunches(handle: string): DemoLaunchRow[] {
  const h = handle.toLowerCase();
  return FAKE_SIGMA_LAUNCHES.filter(
    (l) => l.creator.toLowerCase() === h
  ).map((l) => ({
    mint: l.mint,
    ticker: l.ticker,
    name: l.name,
    emoji: l.emoji,
    phase: l.phase as "presale" | "live" | "graduated",
    priceUsd: l.priceUsd,
    marketCapUsd: l.marketCapUsd,
    change24h: l.change24h,
    holders: l.holders,
    href: `/trade-view-v2/${encodeURIComponent(l.mint)}`,
  }));
}

export interface DemoProfileTrading {
  /** Average holding period in SECONDS — the header formats it ("3d 23h"). */
  avgHoldSeconds: number;
  /** Lifetime fills, both sides. */
  tradeCount: number;
}

function buildProfileTrading(handle: string): DemoProfileTrading {
  const h = handle.toLowerCase();
  // 4 hours → 11 days: a scalper's average hold and a swing trader's both
  // have to be expressible, and the header's formatter prints days+hours or
  // hours+minutes depending on where in that band the number lands.
  const avgHoldSeconds = tunedInFor(`hold_secs_${h}`, 4 * 3_600, 11 * 86_400);
  const tradeCount = tunedInFor(`trades_${h}`, 36, 2_400);
  return { avgHoldSeconds, tradeCount };
}

export function demoProfileTrading(
  handle: string,
  demo: boolean
): DemoProfileTrading | null {
  return demo ? buildProfileTrading(handle) : null;
}

/* ─── The swap tape (the profile dock) ────────────────────────────────
 *
 * What the dock shows beside a profile: that account's swaps, newest first.
 * The real source answers for the SESSION only, so with the viewer's demo
 * switch on every profile that is not the viewer's own falls back here.
 *
 * GATED like every other export in this file (founder 2026-10-19: with the
 * switch off no fabricated content renders anywhere): EMPTY unless `demo`,
 * so the panel shows its real empty state instead of an unlabelled sample
 * tape. Rule 2 still holds — the tickers are FAKE_SIGMA_LAUNCHES rows, never
 * an invented eleventh token.
 */
export interface DemoSwapRow {
  id: string;
  ticker: string;
  emoji: string;
  side: "buy" | "sell";
  amountUsd: number;
  /** "4h" / "1d" — a static bucket, never computed from the clock (rule 3). */
  ago: string;
}

/** The handle the dev replica renders. Exported so the dock can answer for
 *  the same profile the replica is showing without importing the replica. */
export const DEV_PREVIEW_HANDLE = "tobimakes";

const SWAP_AGES = [
  "1h", "4h", "4h", "9h", "10h", "10h", "10h", "14h",
  "1d", "1d", "1d", "2d", "2d", "3d", "3d", "4d", "5d", "6d",
];

export function demoSwapTape(handle: string, demo: boolean): DemoSwapRow[] {
  if (!demo) return [];
  const h = handle.toLowerCase();
  const pool = FAKE_SIGMA_LAUNCHES;
  return SWAP_AGES.map((ago, i) => {
    const l = pool[(tunedInFor(`swt_${h}_${i}`, 0, 997) + i) % pool.length];
    // Sells are the minority on a tape that is mostly accumulation, and the
    // side comes off the same hash as the size so a row is stable.
    const seed = tunedInFor(`swd_${h}_${i}`, 0, 1_000);
    return {
      id: `${h}-swap-${i}`,
      ticker: l.ticker,
      emoji: l.emoji,
      side: seed % 10 < 4 ? ("sell" as const) : ("buy" as const),
      // $49 → $92,900, the spread a real tape has between a top-up and a
      // position being opened.
      amountUsd: Math.round(tunedInFor(`swa_${h}_${i}`, 4_900, 9_290_000)) / 100,
      ago,
    };
  });
}

/* ─── Posts / Replies / Media ────────────────────────────────────────── */

/** The author shape PostCard renders a byline from. */
export interface DemoPostAuthor {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

/**
 * The written material, per handle.
 *
 * `qcardTicker` names the FAKE_SIGMA_LAUNCHES row this persona quotes as a
 * token Q-card. It is deliberately a token they have a row for in THE CALL
 * LEDGER (or GOAT, whose mint is 45 chars and so can never resolve a callout
 * header at all) — PostCard's callout header joins the post author's handle
 * to the caller's handle, so a Q-card quoting a token the author never
 * called silently renders a plain byline instead.
 */
interface DemoScript {
  posts: string[];
  replies: string[];
  qcardTicker: string;
  qcardBody: string;
}

const SCRIPTS: Record<string, DemoScript> = {
  tobimakes: {
    posts: [
      "Design lesson from three launches: the token card is the product. If someone can't read the market cap, the ticker and who's behind it in under a second, they scroll past. Everything else is decoration.",
      "$WIF at $1.84B and people still argue about whether memecoins are \"real\". They're the only assets on this chain with actual distribution. Argue with the chart.",
      "Spent the morning redrawing the cue card grid. Five across, borderless art, LCD readout on the right. Shipping it to the trenches view tonight.",
      "Unpopular: most of you don't need another chart tool. You need to be in one room, twice a week, with people who actually trade. That's the whole edge.",
      "Every founder I know who made it here did the same three things — shipped in public, showed up live, and never deleted a bad take.",
    ],
    replies: [
      "@kirawave the mint's going to eat. Just don't do it at 2am UTC again, half the room was asleep for the last one.",
      "@shippingdaily the OBS notes thing is genuinely the best builder tool posted here this quarter. Ship it before someone clones it.",
      "@ariascout office hours were packed last night. 40 minutes of pitches and not one deck with a token model that made sense. Standards rising.",
    ],
    qcardTicker: "WIF",
    qcardBody:
      "Called this one at $43.5M and I'm still not selling. Pink hat, no leash.",
  },
  shippingdaily: {
    posts: [
      "Day 214 of building in public. Shipped the AI notes pipeline for OBS — it now transcribes a whole Sigma space and spits out timestamped clips. Demo in Thursday's room.",
      "The honest version of \"building in public\": you post the wins, nobody sees the four days you spent on a webhook that fired twice.",
      "$GOAT holders in my Tuesday space have been the most patient group I've ever hosted. Nine months of nothing, then a 12× leg. Conviction is a skill.",
      "If you're solo and stuck: cut the roadmap in half, ship the half, and go live and talk about it. The feedback loop is the product.",
      "Spaces every Tue + Thu at 10am PT. Same link, same room, no gatekeeping. Bring something you're stuck on.",
    ],
    replies: [
      "@tobimakes agreed on the cue card. We rebuilt ours three times before the market cap read cleanly at 120px wide.",
      "@ashbuilds three weeks per product is brutal but it works. What's the current one?",
      "@leofounder the tooling gap for live builders is the biggest unclaimed thing on this platform. Happy to compare notes.",
    ],
    qcardTicker: "GOAT",
    qcardBody:
      "Still early relative to the float. Adding on every flush under the 30-day.",
  },
  kirawave: {
    posts: [
      "Mint is next week. No allowlist games, no stealth snipes for friends. Pump Collective has done six of these and the rule hasn't changed.",
      "$BONK from $94M to $1.82B. I called it in a room with 40 people listening. Half of them told me it was dead money. Micro-cap era of this one is over.",
      "Liquidity is the only moat a memecoin has. Everything else — the art, the lore, the founder — is a story you tell while the book fills.",
      "Watching three of the top hosts here coordinate drops next week. If you're not in the Live tab you're going to read about it after.",
      "The Collective's rule: if you can't explain the float in one sentence, you don't get the room.",
    ],
    replies: [
      "@tobimakes 2am UTC was a mistake and I've heard about it every day since. This one's 4pm ET.",
      "@ronanmint you were the only person adding on that WIF flush and you did it quietly. Respect.",
      "@ashbuilds adding on strength is the correct read here, just size it like you're wrong.",
    ],
    qcardTicker: "BONK",
    qcardBody:
      "Micro-cap era of this one is over. Called it here and I'm not moving.",
  },
  junodelta: {
    posts: [
      "Delta Labs thesis for the back half of the year: distribution beats tech. The teams winning here have a room, not a whitepaper.",
      "Spent four hours in live rooms yesterday instead of reading decks. Learned more about $WIF flow than any dashboard would have told me.",
      "The alpha in live audio is not the alpha. It's watching who asks the good question and then DMing them.",
      "Three portfolio founders went live this week for the first time. All three said the same thing afterwards: \"why didn't I do this a year ago\".",
      "DMs are open for builders. Not for decks — for the thing you're stuck on.",
    ],
    replies: [
      "@shippingdaily this is the clearest build log on the platform. We reference it internally.",
      "@ariascout your office hours and my inbox are converging on the same conclusion about token models.",
      "@kirawave 4pm ET is the right call. The 2am rooms only ever served one timezone.",
    ],
    qcardTicker: "WIF",
    qcardBody:
      "Late to this relative to Tobi but the structure held every retest. Sized in at $148M.",
  },
  ariascout: {
    posts: [
      "Tuesday night office hours, live in a Σ space. Pitch me. Ten minutes each, no deck required, and I'll tell you honestly if I'd write the check.",
      "The best pitch I heard this month was 90 seconds long and had no slides. She just opened the product and used it.",
      "Scout note: a founder who can hold a live room for an hour will not have a distribution problem. That's most of the job.",
      "Thesis markets are quietly the most interesting thing on this platform. You can price a narrative before the token exists.",
      "If you pitched me in the last three weeks and I haven't replied, ping me again. That's not a rejection, that's my inbox.",
    ],
    replies: [
      "@junodelta same conclusion from the other side of the table. Token model or go home.",
      "@tobimakes standards rising is the nicest thing anyone's said about my Tuesdays.",
      "@leofounder would take that call. Thursday works.",
    ],
    qcardTicker: "FWOG",
    qcardBody:
      "Small position, big thesis. The community here reminds me of $BONK in month two.",
  },
  ashbuilds: {
    posts: [
      "Product #11 ships Friday. Three weeks, one person, no funding. If it doesn't get 100 real users in a week it goes in the drawer and I start #12.",
      "The three-week constraint is the whole method. It's short enough that sunk cost never gets a vote.",
      "Added to $BONK on strength this week rather than waiting for a dip that the book clearly wasn't going to give me.",
      "Shipping notes from #10: the thing everyone asked for in the feedback form was not the thing anyone actually used.",
      "Delta Labs seat has been worth it purely for the room access. Nine of my last twenty users came out of one live space.",
    ],
    replies: [
      "@shippingdaily current one is a clip scheduler for live rooms. Ugly, works, 40 users.",
      "@kirawave sized it like I'm wrong, which is the only way I know how to size.",
      "@tobimakes the borderless card is a big improvement, the old border ate 6px of art on every tile.",
    ],
    qcardTicker: "BONK",
    qcardBody: "Adding on strength. Not a trade, a position.",
  },
  ronanmint: {
    posts: [
      "Cold plunge, sauna, then the trenches. In that order. The order matters more than any of the three.",
      "Been collecting since 2021 and the only thing that's held value is the stuff with an actual community attached. Everything else was a JPEG with a roadmap.",
      "Came into $WIF late at $780M and got told I'd missed it. Chart said continue. Chart was right.",
      "The 5am block is non-negotiable. Everything before the market opens is mine.",
      "Room's open most mornings — wallet review and cold-plunge takes, which is a stranger combination than it sounds.",
    ],
    replies: [
      "@kirawave quietly is the only way I do anything.",
      "@ashbuilds the drawer rule is the healthiest thing anyone has posted here this month.",
      "@junodelta four hours in live rooms is a full research day and nobody bills for it yet.",
    ],
    qcardTicker: "WIF",
    qcardBody: "Late but the chart says continue. Still holding.",
  },
  leofounder: {
    posts: [
      "Two companies, one exit, and the single most useful thing I ever did was start showing up in the same room every week.",
      "Building Sigma-native tooling now. The gap: everything assumes you're broadcasting to an audience. Nobody's built for a room of 40 people who all trade.",
      "$BONK at $215M felt expensive at the time. Everything good feels expensive at the time.",
      "The exit didn't change my day. The room did. Make of that what you will.",
      "Hiring one person — someone who has actually hosted a live room and hated the tools. That's the whole job description.",
    ],
    replies: [
      "@ariascout Thursday works. Bringing the room-tooling deck, which is three slides.",
      "@shippingdaily comparing notes would save us both a month. DM open.",
      "@junodelta the ones who went live this week already sound different in their updates.",
    ],
    qcardTicker: "BONK",
    qcardBody: "Bought the part everyone thought was expensive.",
  },
};

/** Anyone who isn't one of the eight (i.e. a real signed-in account looking
 *  at their own empty profile) gets the founder-voice script. Same tokens,
 *  same people referenced — it reads as one more member of the same
 *  community rather than a second cast. */
const DEFAULT_SCRIPT: DemoScript = {
  posts: [
    "Shipped three things this week and the only one anyone noticed was the one that took an hour. Standard.",
    "The Live tab is the most underrated surface on this platform. Ten minutes in the right room beats an afternoon of charts.",
    "$WIF, $BONK, $GOAT — three completely different communities, one identical lesson: the room came before the chart.",
    "Reminder that the whole point of building here is that the people who use it are in the same room as you while you build it.",
    "New cue cards are live across the trenches view. Borderless art, LCD readout, ticker on the right. Tell me what's broken.",
  ],
  replies: [
    "@tobimakes this is the right read on the card grammar.",
    "@kirawave in for the mint. 4pm ET is a much better slot.",
    "@shippingdaily the build log is required reading at this point.",
  ],
  qcardTicker: "WIF",
  qcardBody: "Still the cleanest structure on the chain.",
};

/** Photo + video art, keyed so each persona gets its own stills. */
function photoMedia(seed: string): PostCardData["media"] {
  return [
    {
      id: `dm_photo_${seed}`,
      url: `https://picsum.photos/seed/sigma-profile-photo-${seed}/1200/800`,
      thumbnailUrl: null,
      kind: "image",
      width: 1200,
      height: 800,
    },
  ];
}

function videoMedia(seed: string): PostCardData["media"] {
  const url = `https://picsum.photos/seed/sigma-profile-clip-${seed}/900/1600`;
  return [
    {
      id: `dm_video_${seed}`,
      url,
      thumbnailUrl: url,
      kind: "video",
      width: 900,
      height: 1600,
      durationSec: tunedInFor(`dur_${seed}`, 14, 92),
    },
  ];
}

/** Deterministic engagement for a fixture post, scaled to the author's
 *  audience so a 32K-follower account doesn't post to 12 likes. */
function countsFor(
  id: string,
  followers: number
): NonNullable<PostCardData["counts"]> {
  const base = Math.max(60, Math.round(followers / 40));
  const likes = base + tunedInFor(`lk_${id}`, 0, base * 3);
  return {
    likes,
    comments: Math.max(3, Math.round(likes / tunedInFor(`cm_${id}`, 9, 26))),
    bookmarks: Math.max(2, Math.round(likes / tunedInFor(`bk_${id}`, 5, 18))),
    reposts: Math.max(1, Math.round(likes / tunedInFor(`rp_${id}`, 6, 22))),
  };
}

const REACTION_EMOJI = ["🔥", "💯", "🚀", "💎", "❤️", "🙌"];

function reactionsFor(
  id: string,
  likes: number
): NonNullable<PostCardData["reactions"]> {
  const first = tunedInFor(`re_${id}`, 0, REACTION_EMOJI.length);
  return [0, 1, 2].map((k) => ({
    emoji: REACTION_EMOJI[(first + k) % REACTION_EMOJI.length],
    // Descending, and always a fraction of the like total so the chip row
    // can never claim more reactions than the post has.
    count: Math.max(1, Math.round(likes / (2 + k * 1.6))),
  }));
}

/**
 * The Posts / Replies / Media tab bodies for a profile.
 *
 * `tab` selects which slice is built:
 *   • posts   — 5 text posts + 1 photo + 1 video + 1 token Q-card
 *   • replies — 3 reply-shaped posts (the profile's Replies tab renders
 *               replies as ordinary cards; the bodies open with the handle
 *               being replied to, which is how a reply reads there)
 *   • media   — the photo + the video only, which is exactly what the real
 *               page's `type IN (VIDEO, PHOTO, MIXED)` filter would return
 *
 * `author` is whoever the profile belongs to, so the cards always read as
 * that person's own posts. EMPTY unless `demo`.
 */
export function demoProfilePosts(
  author: DemoPostAuthor,
  tab: "posts" | "replies" | "media",
  demo: boolean
): PostCardData[] {
  return demo ? buildProfilePosts(author, tab) : [];
}

function buildProfilePosts(
  author: DemoPostAuthor,
  tab: "posts" | "replies" | "media"
): PostCardData[] {
  const handle = author.username.toLowerCase();
  const script = SCRIPTS[handle] ?? DEFAULT_SCRIPT;
  const persona = getPersonaByHandle(handle);
  const followers = persona?.followers ?? statsFor(handle, null).followersCount;
  const launch =
    FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === script.qcardTicker) ?? null;

  const make = (
    slug: string,
    body: string | null,
    createdAt: string,
    extra: Partial<PostCardData> = {}
  ): PostCardData => {
    const id = `demo-profile-${handle}-${slug}`;
    const counts = countsFor(id, followers);
    return {
      id,
      body,
      type: "TEXT",
      createdAt,
      author,
      media: [],
      counts,
      reactions: reactionsFor(id, counts.likes),
      viewer: { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
      ...extra,
    };
  };

  if (tab === "replies") {
    return script.replies.map((body, i) =>
      make(`reply-${i}`, body, daysBack(0.7 + i * 1.9))
    );
  }

  const photo = make("photo", null, daysBack(2.4), {
    type: "PHOTO",
    body:
      handle === "ronanmint"
        ? "5:40am. Water was 3°C. The chart can wait twenty minutes."
        : "Last night's room. ~80 people still in at 1am, three of them shipped before they logged off.",
    media: photoMedia(handle),
  });

  const video = make("video", null, daysBack(5.2), {
    type: "VIDEO",
    body:
      "Clipped the best 40 seconds out of yesterday's space. Sound on for this one.",
    media: videoMedia(handle),
  });

  if (tab === "media") return [photo, video];

  const texts = script.posts.map((body, i) =>
    make(`post-${i}`, body, daysBack(0.4 + i * 3.1))
  );

  const qcard = launch
    ? make("qcard", script.qcardBody, daysBack(1.6), {
        quotedLaunch: launch,
      })
    : null;

  // Newest first — the order the real query (`orderBy createdAt desc`) uses.
  return [...texts, photo, video, ...(qcard ? [qcard] : [])].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
}
