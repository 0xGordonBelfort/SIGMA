import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { demoExtrasFor, demoGatedFor } from "@/lib/communities/demo";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID } from "@/lib/streams/demoRoomIds";
// DEMO-ONLY (see demoCommunityCards at the foot of this file):
// `demoFairLaunches(demo)` is the canonical demo market cohort — the six fair
// FAKE_SIGMA_LAUNCHES rows plus the shared registry the Terminal board and
// the DEX screener resolve through — and it returns [] with the switch off.
// `getPersonaByHandle` is the canonical eight-persona cast.
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import { getPersonaByHandle } from "@/lib/mock-content";

// Creator-is-live reads only REAL spaces. The `sigma-live-*` bridge rows
// the old room upserted under DEMO_MODE (LIVE, never ended, the VISITING
// viewer as creator) and the admin harness's `test-audio-space` are LIVE
// Stream rows but never real spaces (isListableStreamId in demoRoomIds.ts).
// Counted, they lit a card's LIVE pill that the c/[mint] page — which leaves
// them out with this same NOT clause — then refused to pin. Read-side only.
const REAL_SPACE_ONLY = {
  NOT: [
    ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
    { id: TEST_AUDIO_SPACE_ID },
  ],
} satisfies Prisma.StreamWhereInput;

// One discovery card on /communities. PLAIN serializable types only (no
// Prisma Decimal / BigInt) so the view-model can cross into the client
// CommunitiesView without a serialization error.
//
// REAL fields: mint/name/ticker/imageUrl (launch metadata), memberCount
// (cached join count), holderCount + marketCapUsd + change24hPct (indexer),
// ageDays (Community.createdAt), gated + chatEnabled (the creator's two
// Community choices), chain (TokenLaunch.chain), creator identity when
// the launch resolves to a Sigma user, live (creator hosts a LIVE stream),
// badges (getBadgesForUsers — founder gold check / org / Δ, data-driven).
// DEMO fields (deterministic per ticker, see lib/communities/demo.ts): art
// motif/hue on every card; hearts/diamonds baselines, creator and badges
// on the demo directory's cards only (a real card never wears them).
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
  /** Community.gated — true for BOTH gated states ("any holder", which is
   *  still at least one base unit, and a minimum hold); false only for the
   *  creator's explicit "No gate". It used to be `minHoldRaw > 0`, which
   *  labelled every any-holder community "Open" while the server refused a
   *  non-holder — the card promised a door the gate kept shut. */
  gated: boolean;
  /** Community.chatEnabled — the creator's backend-chat toggle (founder
   *  2026-10-17). false → the card opens the token's trading view instead of
   *  a room (/communities branches on it). Absent → chat on: only the
   *  pre-launch demo cohort and the dev /preview fixture build cards without
   *  it, and both have their rooms. */
  chatEnabled?: boolean;
  /** The launch's chain (TokenLaunch.chain). Absent → Solana, for the same
   *  two fixture builders. */
  chain?: "solana" | "robinhood";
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
  /** Demo baselines (the demo directory only — 0 on every real card). Hearts on top of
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
  /** An ExternalCommunity — a room for a token that did NOT launch on Sigma
   *  (created from the DEX trading view). No launch row backs it: no holder
   *  gate, no indexer figures, no launch profile. Absent on Sigma cards. */
  external?: true;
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

/** What one card is built from — getCommunities and getCommunityCardsByMint
 *  read exactly this, so a card is the same object whichever reader made it. */
const CARD_SELECT = {
  memberCount: true,
  createdAt: true,
  chatEnabled: true,
  gated: true,
  launch: {
    select: {
      mint: true,
      chain: true,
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
} as const satisfies Prisma.CommunitySelect;
type CardRow = Prisma.CommunityGetPayload<{ select: typeof CARD_SELECT }>;

// Every token community (1:1 with a launch), newest first. Excludes FAILED
// launches. Capped — the client view does search / filter / sort over this
// set. holderCount + marketCapUsd + change24hPct are indexer-driven (real);
// memberCount is the cached join count (0 until members actually join).
//
// EVERY community is listed, chat or no chat, gated or not (founder
// 2026-10-17: "Every token gets a communities-page entry by default") — the
// two flags change what a click OPENS, never whether the entry exists.
export async function getCommunities(demo: boolean): Promise<CommunityCardVM[]> {
  const [rows, liveStreams, externalRows] = await Promise.all([
    prisma.community.findMany({
      // ⚠️ THE ROBINHOOD NETWORK FILTER, THROUGH THE LAUNCH RELATION. One
      // database serves both Robinhood networks (src/lib/launchpad/
      // evmNetwork.ts), and this reader listed every community whatever its
      // launch's network — so a community created on the testnet-pointed
      // beta would surface on production as a mainnet token whose contract
      // has no code there. Community has no chain column of its own; the
      // launch does. scripts/verify-robinhood-network.ts §4 scans
      // community.findMany for this since 2026-10-17 (it scanned only
      // tokenLaunch.findMany, which is how this one was missed).
      where: {
        launch: {
          status: { not: "FAILED" },
          OR: [...ROBINHOOD_NETWORK_FILTER.OR],
        },
      },
      select: CARD_SELECT,
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    // Creator-is-live: one cheap scan of LIVE streams → set of creator ids.
    prisma.stream.findMany({
      where: { status: "LIVE", ...REAL_SPACE_ONLY },
      select: { creatorId: true },
    }),
    // Rooms for tokens that did not launch on Sigma (POST
    // /api/communities/[mint]/create from the trading view). They were only
    // reachable by direct link — nothing listed them here.
    //
    // Solana rows only. The card VM's chain is "solana" | "robinhood" and an
    // absent chain reads as Solana downstream (CommunityMenu quotes it with
    // Solana's graduation figures), so a Base / BSC / Ethereum / Hyperliquid
    // room would be listed and quoted as a Solana token. Robinhood rows are
    // excluded too: ExternalCommunity has no evmChainId, so the active-network
    // rule (ROBINHOOD_NETWORK_FILTER) cannot be applied to them, and a
    // testnet-made row would surface on production as a mainnet token. Those
    // rooms stay reachable by direct link.
    prisma.externalCommunity
      .findMany({
        where: { chain: "solana" },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { mint: true, chain: true, name: true, ticker: true, imageUrl: true, createdAt: true },
      })
      .catch(() => []),
  ]);

  const cards = await toCards(rows, new Set(liveStreams.map((s) => s.creatorId)));
  cards.push(...externalCards(externalRows));

  // REAL ROWS ALWAYS WIN. Only when the query came back completely empty
  // AND the viewer's demo switch is on does the demo directory stand in —
  // one real community in the database means the page shows that one
  // community and nothing else. With the switch off this is `cards`
  // verbatim, so /communities keeps rendering its honest "No communities
  // yet" state.
  const list = cards.length > 0 || !demo ? cards : demoCommunityCards(demo);

  // Assign trending ranks (top 8 by the deterministic heuristic).
  [...list]
    .sort((a, b) => trendingScore(b) - trendingScore(a))
    .slice(0, 8)
    .forEach((c, i) => {
      c.rank = i + 1;
    });

  return list;
}

/**
 * The largest first, for a board (GET /api/leaderboard/communities). Only what
 * has a market cap: there is nothing else to rank it by, and a coin nobody has
 * bought yet is no number four. The demo cards stand in on the directory's own
 * terms, where nothing real can be ranked and the viewer's switch is on.
 */
export async function getRankedCommunities(demo: boolean, most: number): Promise<CommunityCardVM[]> {
  const ranked = (cards: readonly CommunityCardVM[]) =>
    cards
      .filter((c) => (c.marketCapUsd ?? 0) > 0)
      .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0) || b.memberCount - a.memberCount || a.ticker.localeCompare(b.ticker))
      .slice(0, most);
  const real = ranked(await getCommunities(demo));
  return real.length > 0 || !demo ? real : ranked(demoCommunityCards(demo));
}

/**
 * The cards for exactly these mints — getCommunities' select, network filter
 * and mapping, without its 200-newest cap, its demo stand-in or its trending
 * ranks (rank stays null: the trending rail ranks the directory, not this).
 *
 * WHY IT EXISTS (2026-10-17, review fix): the Pre-launch tab renders each
 * campaign as its directory card, and a 21-day airdrop window can outlive the
 * directory's 200-newest cap on a busy launchpad — the campaign then had no
 * card and vanished from the tab while it was still farming. The tab's reader
 * (src/lib/grind/preLaunch.ts) asks here for the cards the directory did not
 * carry, so a running campaign is listed however old its community is. A
 * FAILED launch, or a Robinhood row of the other network, has no card here
 * either — the same rule the directory keeps.
 */
export async function getCommunityCardsByMint(mints: readonly string[]): Promise<CommunityCardVM[]> {
  const wanted = [...new Set(mints)];
  if (wanted.length === 0) return [];
  const rows = await prisma.community.findMany({
    // The directory's own where, narrowed to the asked mints (§4 of
    // verify-robinhood-network scans this call like the one above).
    where: {
      launch: {
        mint: { in: wanted },
        status: { not: "FAILED" },
        OR: [...ROBINHOOD_NETWORK_FILTER.OR],
      },
    },
    select: CARD_SELECT,
  });
  const creatorIds = [
    ...new Set(rows.map((r) => r.launch.createdById).filter((id): id is string => id != null)),
  ];
  const liveStreams =
    creatorIds.length > 0
      ? await prisma.stream.findMany({
          where: { status: "LIVE", creatorId: { in: creatorIds }, ...REAL_SPACE_ONLY },
          select: { creatorId: true },
        })
      : [];
  return toCards(rows, new Set(liveStreams.map((s) => s.creatorId)));
}

/** Cards for external-token rooms: honest zeros where no launch row exists
 *  (no indexer figures, no Sigma creator), always open, chat on. */
function externalCards(
  rows: { mint: string; chain: string; name: string; ticker: string; imageUrl: string | null; createdAt: Date }[]
): CommunityCardVM[] {
  const now = Date.now();
  return rows.map((r) => {
    const extras = demoExtrasFor(r.ticker);
    return {
      mint: r.mint,
      name: r.name,
      ticker: r.ticker,
      imageUrl: r.imageUrl,
      memberCount: 0,
      holderCount: 0,
      marketCapUsd: null,
      change24hPct: 0,
      ageDays: Math.max(0, Math.floor((now - r.createdAt.getTime()) / 86_400_000)),
      gated: false,
      chatEnabled: true,
      // Only Solana rows reach here (see the query in getCommunities).
      chain: "solana" as const,
      creator: { handle: "", avatarUrl: null, isReal: false },
      live: false,
      badges: [],
      hearts: 0,
      diamonds: 0,
      motif: extras.motif,
      hue: extras.hue,
      rank: null,
      external: true,
    };
  });
}

/** The one mapping from a Community row to its card (both readers above). */
async function toCards(rows: CardRow[], liveCreatorIds: ReadonlySet<string>): Promise<CommunityCardVM[]> {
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
  const now = Date.now();

  return rows.map((r): CommunityCardVM => {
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
      gated: r.gated,
      chatEnabled: r.chatEnabled,
      chain: r.launch.chain === "robinhood" ? "robinhood" : "solana",
      // Creator identity, in descending order of truth:
      //   1. the Sigma user who owns the launch (links to their profile);
      //   2. the REAL on-chain creator wallet, truncated (no profile to
      //      link to — isReal:false keeps it from routing to a 404);
      //   3. nothing. A real community never wears an invented @handle
      //      (the same rule the market cue cards follow); the demo
      //      directory below carries its cohort's own handles.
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
          // No Sigma owner and no on-chain address: there is no identity
          // to show. Empty handle → the card renders "Creator unknown" as
          // plain text instead of a fake @mention.
          : { handle: "", avatarUrl: null, isReal: false },
      // Only a creator who hosts a REAL space is live. A launch with no
      // Sigma creator never is — a real ticker that collides with a demo
      // one (GRIND/CANDL/FROG/PIT) must never be badged LIVE.
      live:
        r.launch.createdById != null && liveCreatorIds.has(r.launch.createdById),
      badges: realCreator ? (badgeMap.get(r.launch.createdById!) ?? []) : [],
      // Seeded engagement baselines belong to the demo directory alone
      // (matching the token cards' convention) — real communities start at
      // their true 0, and the live ♥ totals then come from the CueHeart
      // ledger (/api/cue-hearts, hydrated by useCardEngagement). Diamonds
      // have no API yet.
      hearts: 0,
      diamonds: 0,
      motif: extras.motif,
      hue: extras.hue,
      rank: null, // getCommunities fills the trending ranks; by-mint cards keep null
    };
  });
}

/* ── Demo fallback directory ────────────────────────────────────────── */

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
 * Demo contract — belt and braces: this returns [] unless the caller's
 * `demo` is true, `demoFairLaunches(demo)` returns [] on its own without it,
 * AND both call sites are guarded on `demo`. Nothing here can leak into
 * a switch-off render.
 *
 * Pre-sales are deliberately excluded: a pre-sale has no market yet
 * (marketCapUsd 0 by contract), and a wall of "$0 MC" cards would read as
 * broken data rather than as a directory.
 */
function demoCommunityCards(demo: boolean): CommunityCardVM[] {
  if (!demo) return [];
  const now = Date.now();

  return demoFairLaunches(demo).map((l): CommunityCardVM => {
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
      // and "Open" filter chips return results. The /c/[mint] demo fallback
      // reads the SAME helper, so the card's lock and the room's agree.
      gated: demoGatedFor(l.ticker),
      // Every demo community keeps its chat: the cohort carries no creator
      // choice to honour, and a sample opt-out would be an invented one.
      chatEnabled: true,
      chain: l.chain === "robinhood" ? "robinhood" : "solana",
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
