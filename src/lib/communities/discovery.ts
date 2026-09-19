import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { demoExtrasFor, seedFrom } from "@/lib/communities/demo";
import { DEMO_MODE } from "@/lib/demoMode";
// DEMO_MODE-ONLY (see demoCommunityCards at the foot of this file):
// `demoFairLaunches()` is the canonical demo market cohort — the six fair
// FAKE_SIGMA_LAUNCHES rows plus the shared registry the Terminal board and
// the DEX screener resolve through — and it returns [] with the flag off.
// `getPersonaByHandle` is the canonical eight-persona cast.
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import { getPersonaByHandle } from "@/lib/mock-content";

// One discovery card on /communities. PLAIN serializable types only (no
// Prisma Decimal / BigInt) so the view-model can cross into the client
// CommunitiesView without a serialization error.
//
// REAL fields: mint/name/ticker/imageUrl (launch metadata), memberCount
// (cached join count), holderCount + marketCapUsd + change24hPct (indexer),
// ageDays (Community.createdAt), gated (minHoldRaw), creator identity when
// the launch resolves to a Sigma user, live (creator hosts a LIVE stream),
// badges (getBadgesForUsers — founder gold check / org / Δ, data-driven).
// DEMO fields (deterministic per ticker, see lib/communities/demo.ts):
// hearts/diamonds baselines, demo creator + demo badges for launches with
// no resolvable Sigma creator, art motif/hue.
export interface CommunityCardVM {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  memberCount: number;
  holderCount: number;
  marketCapUsd: number | null;
  /** 24h price change %, 0 when the indexer has no value yet. */
  change24hPct: number;
  /** Whole days since the community was created (0 = today). */
  ageDays: number;
  /** minHoldRaw > 0 → requires a threshold; false → open to any holder. */
  gated: boolean;
  /** Creator identity — real Sigma user when resolvable, demo otherwise. */
  creator: {
    handle: string;
    avatarUrl: string | null;
    /** true → @handle routes to a real profile. */
    isReal: boolean;
  };
  /** Creator currently hosts a LIVE stream (real signal; demo rows keep
   *  the mockup's LIVE states so the review shows the treatment). */
  live: boolean;
  /** Badge list for BadgeRow — real (getBadgesForUsers) for resolvable
   *  creators, mockup-deterministic for demo rows. */
  badges: UserBadge[];
  /** Demo baselines (DEMO_MODE only — 0 on the real path). Hearts on top of
   *  this baseline are REAL: useCardEngagement hydrates and POSTs the
   *  CueHeart ledger at /api/cue-hearts. TODO: a real launch-DIAMOND API —
   *  that half is still unbuilt. */
  hearts: number;
  diamonds: number;
  /** Procedural-art recipe (used when imageUrl is null). */
  motif: string;
  hue: number;
  /** Trending rank 1..N for the top tiles, null otherwise. */
  rank: number | null;
}

// Deterministic trending heuristic over REAL fields: mcap weighted by
// recency and 24h momentum. Top 8 get rank 1..8 for the trending rail.
function trendingScore(c: {
  marketCapUsd: number | null;
  ageDays: number;
  change24hPct: number;
}): number {
  const mc = Math.max(1, c.marketCapUsd ?? 0);
  const recency = 1 / Math.sqrt(1 + c.ageDays / 30);
  const momentum = 1 + Math.min(2, Math.abs(c.change24hPct) / 50);
  return mc * recency * momentum;
}

// Demo-only badges for launches without a resolvable creator (BadgeIcon
// shapes: bare gold check / canonical Δ glyph). Real creators always go
// through getBadgesForUsers instead.
function demoBadges(extras: { verified: boolean; delta: boolean }): UserBadge[] {
  const out: UserBadge[] = [];
  if (extras.verified)
    out.push({
      kind: "FOUNDER",
      orgSlug: "_demo_verified",
      orgName: "Verified",
      badgeUrl: null,
      goldCheck: true,
    });
  if (extras.delta)
    out.push({
      kind: "DELTA",
      orgSlug: "_demo_delta",
      orgName: "Delta affiliate",
      badgeUrl: null,
    });
  return out;
}

// Every token community (1:1 with a launch), newest first. Excludes FAILED
// launches. Capped — the client view does search / filter / sort over this
// set. holderCount + marketCapUsd + change24hPct are indexer-driven (real);
// memberCount is the cached join count (0 until members actually join).
export async function getCommunities(): Promise<CommunityCardVM[]> {
  const [rows, liveStreams] = await Promise.all([
    prisma.community.findMany({
      where: { launch: { status: { not: "FAILED" } } },
      select: {
        minHoldRaw: true,
        memberCount: true,
        createdAt: true,
        launch: {
          select: {
            mint: true,
            name: true,
            ticker: true,
            imageUrl: true,
            holderCount: true,
            marketCapUsd: true,
            change24hPct: true,
            createdById: true,
            // Real on-chain creator — the honest fallback when no Sigma
            // user owns the launch (see the creator mapping below).
            creatorAddress: true,
            createdBy: {
              select: { username: true, avatarUrl: true },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    // Creator-is-live: one cheap scan of LIVE streams → set of creator ids.
    prisma.stream.findMany({
      where: { status: "LIVE" },
      select: { creatorId: true },
    }),
  ]);

  // Real, batched badge source (founder gold check / org / Δ) for every
  // resolvable creator — same pipeline the streams cards use.
  const creatorIds = [
    ...new Set(
      rows
        .map((r) => r.launch.createdById)
        .filter((id): id is string => id != null)
    ),
  ];
  const badgeMap = await getBadgesForUsers(creatorIds);

  const liveCreatorIds = new Set(liveStreams.map((s) => s.creatorId));
  const now = Date.now();

  const cards = rows.map((r): CommunityCardVM => {
    const extras = demoExtrasFor(r.launch.ticker);
    const realCreator = r.launch.createdBy;
    return {
      mint: r.launch.mint,
      name: r.launch.name,
      ticker: r.launch.ticker,
      imageUrl: r.launch.imageUrl,
      memberCount: r.memberCount,
      holderCount: r.launch.holderCount,
      marketCapUsd:
        r.launch.marketCapUsd != null ? Number(r.launch.marketCapUsd) : null,
      change24hPct:
        r.launch.change24hPct != null ? Number(r.launch.change24hPct) : 0,
      ageDays: Math.max(
        0,
        Math.floor((now - r.createdAt.getTime()) / 86_400_000)
      ),
      gated: r.minHoldRaw > 0n,
      // Creator identity, in descending order of truth:
      //   1. the Sigma user who owns the launch (links to their profile);
      //   2. the REAL on-chain creator wallet, truncated (no profile to
      //      link to — isReal:false keeps it from routing to a 404);
      //   3. the seeded demo handle — DEMO_MODE ONLY. Outside demo a real
      //      community must never wear an invented @handle (the same rule
      //      the market cue cards follow).
      creator: realCreator
        ? {
            handle: realCreator.username,
            avatarUrl: realCreator.avatarUrl,
            isReal: true,
          }
        : r.launch.creatorAddress
          ? {
              handle: `${r.launch.creatorAddress.slice(0, 4)}…${r.launch.creatorAddress.slice(-4)}`,
              avatarUrl: null,
              isReal: false,
            }
          : DEMO_MODE
            ? { handle: extras.demoHandle, avatarUrl: null, isReal: false }
            // No Sigma owner and no on-chain address: there is no identity
            // to show. Empty handle → the card renders "Creator unknown" as
            // plain text instead of a fake @mention.
            : { handle: "", avatarUrl: null, isReal: false },
      live:
        r.launch.createdById != null
          ? liveCreatorIds.has(r.launch.createdById)
          : // Demo rows have no creator who could be live; keep the mockup's
            // LIVE states for the known demo tickers so the review shows them.
            // DEMO_MODE-only: a real launch whose ticker happens to collide
            // (GRIND/CANDL/FROG/PIT) must never be badged LIVE.
            DEMO_MODE &&
            ["GRIND", "CANDL", "FROG", "PIT"].includes(r.launch.ticker),
      badges: realCreator
        ? (badgeMap.get(r.launch.createdById!) ?? [])
        : DEMO_MODE
          ? demoBadges(extras)
          : [],
      // Seeded engagement baselines are DEMO-ONLY (matching the token
      // cards' convention) — real communities start at their true 0, and the
      // live ♥ totals then come from the CueHeart ledger (/api/cue-hearts,
      // hydrated by useCardEngagement). Diamonds have no API yet.
      hearts: DEMO_MODE ? extras.hearts : 0,
      diamonds: DEMO_MODE ? extras.diamonds : 0,
      motif: extras.motif,
      hue: extras.hue,
      rank: null, // filled below
    };
  });

  // REAL ROWS ALWAYS WIN. Only when the query came back completely empty
  // AND DEMO_MODE is on does the demo directory stand in — one real
  // community in the database means the page shows that one community and
  // nothing else. With the flag off this is `cards` verbatim, so
  // /communities keeps rendering its honest "No communities yet" state.
  const list = cards.length > 0 || !DEMO_MODE ? cards : demoCommunityCards();

  // Assign trending ranks (top 8 by the deterministic heuristic).
  [...list]
    .sort((a, b) => trendingScore(b) - trendingScore(a))
    .slice(0, 8)
    .forEach((c, i) => {
      c.rank = i + 1;
    });

  return list;
}

/* ── DEMO_MODE fallback directory ───────────────────────────────────── */

/**
 * The demo database is frozen and the `community` table has ZERO rows, so
 * `prisma.community.findMany()` above returns [] and /communities — a
 * left-nav destination — renders its empty state. This builds the directory
 * from the SAME canonical launch cohort every other market surface reads
 * (`demoFairLaunches()` = the six fair FAKE_SIGMA_LAUNCHES rows + the
 * shared demoLaunches registry), which is the whole point: a token's
 * ticker, market cap, 24h change and holder count on this page are the
 * identical numbers its cue card, the Terminal board and the DEX screener
 * already show. No parallel cast, no second set of prices.
 *
 * DEMO_MODE contract — belt and braces: `demoFairLaunches()` returns [] on
 * its own with the flag off, AND the single call site is guarded on
 * DEMO_MODE. Nothing here can leak into a flag-off render.
 *
 * Pre-sales are deliberately excluded: a pre-sale has no market yet
 * (marketCapUsd 0 by contract), and a wall of "$0 MC" cards would read as
 * broken data rather than as a directory.
 */
function demoCommunityCards(): CommunityCardVM[] {
  const now = Date.now();

  return demoFairLaunches().map((l): CommunityCardVM => {
    const extras = demoExtrasFor(l.ticker);
    const persona = getPersonaByHandle(l.creator);
    return {
      mint: l.mint,
      name: l.name,
      ticker: l.ticker,
      // The token's OWN logo — never `l.imageUrl`, which on a launch is the
      // CREATOR's face (streamer photo). null → CommunityArt paints the
      // locked v9 procedural canvas from motif + hue.
      imageUrl: l.logoUrl ?? null,
      // A token-gated community's membership IS its holder base — the same
      // equivalence the profile page's promoted-community bubbles already
      // publish (buildProfileCommunities in lib/profile-demo.ts uses
      // `memberCount: l.holders`), so the two surfaces cannot disagree.
      memberCount: l.holders,
      holderCount: l.holders,
      marketCapUsd: l.marketCapUsd,
      change24hPct: l.change24h,
      ageDays: Math.max(
        0,
        Math.floor((now - Date.parse(l.launchedAt)) / 86_400_000)
      ),
      // Deterministic per ticker (~3 in 4 gated) so BOTH the "Token-gated"
      // and "Open" filter chips return results. Nothing else in the app
      // publishes a gate threshold for these mints, so nothing contradicts.
      gated: seedFrom(`gate-${l.ticker}`) % 4 !== 0,
      creator: {
        // The launch's own creator handle — the exact @handle the cue card,
        // the DEX rail and the detail modal print for this token.
        handle: l.creator,
        avatarUrl: l.mockHost?.avatarUrl ?? persona?.avatarUrl ?? null,
        // isReal drives the click target. The eight canonical personas DO
        // resolve at /profile/<handle> in demo mode (demoPersonaProfile),
        // so those route to a real page; every other launch handle has no
        // profile and stays a toast instead of walking into a 404.
        isReal: persona != null,
      },
      // Broadcast state comes from the cohort itself, so a token badged
      // LIVE here is badged LIVE on the board and in the Terminal too.
      live: l.isLive === true,
      // Badges, in descending order of truth: the launch's declared host
      // badges (what the Live Studio host panel shows), then the persona's
      // canonical badges, then none. Never invented per card.
      badges: l.mockHost?.badges ?? persona?.badges ?? [],
      hearts: extras.hearts,
      diamonds: extras.diamonds,
      motif: extras.motif,
      hue: extras.hue,
      rank: null, // filled by the caller's trending pass
    };
  });
}
