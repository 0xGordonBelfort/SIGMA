// The Pre-launch tab's REAL reader — GrindProjectVM from the campaigns the
// composer's pre-launch marketing step registers (docs/pre-launch-marketing-
// 2026-10-17.md §3.5a).
//
// SERVER-ONLY (Prisma). Two callers: /communities (the tab's grid and rail)
// and /c/[mint] (the dock board of one real mint). Both read through
// loadProjects() below, so the card on the tab and the board in the room are
// the same campaign, the same window and the same counts.
//
// THE CARD IS DISCOVERY'S. /communities hands in the CommunityCardVM list it
// already loaded (getCommunities), and a project renders as that exact
// object — the IDENTICAL community card (founder 2026-10-15), not a second
// mapping of the same row that could drift from it (or re-coerce a withheld
// USD column; verify-usd-surfaces §11). Two fields change, both the founder's
// (2026-10-15): memberCount is the FARMING count on a pre-launch card ("people
// currently grinding for this airdrop" — same glyph, same seat) and rank is
// null (the trending ranks are the Communities grid's).
//
// CONVERGENCE, NOT A RENAME (the founder's handoff, 2026-10-17: "main's
// communities Pre-launch tab already models this exact mechanic under the
// hashtag … The directive is unifying that tab with the composer's bolt-on").
// Until this file the tab was fed by the DEMO_MODE fixture alone; every real
// campaign was invisible on it. What it lists:
//
//   • MarketingCampaign rows with a HASHTAG whose intent is OPEN or WHITELIST
//     — the two modes anyone farms. Founder-curated is not listed: it is a
//     direct allocation with no farming, no points and no threshold, so the
//     tab has nothing to rank (§3.10 #13).
//   • not settled (status ≠ CLOSED) and with the airdrop window still open.
//     The window closes at the allocation's claim_end once the poll has read
//     it, else at the GrindHashtag's activeUntil — the registration writes
//     that row from the same creation clock (TokenLaunch.createdAt + window)
//     and only for a chain-verified launch, so a campaign with neither has
//     no window anyone can state and is not listed.
//   • Solana only — the registration refuses every other chain (§3.5).
//
// ⚠️ "PRE-LAUNCH" HERE MEANS "THE AIRDROP WINDOW IS OPEN", NOT "NOT TRADING".
// `launch_at` is the creation clock (programs/sigma-launchpad marketing
// state), trading opens within a day of creation at the latest, and the
// window runs 24 h to 21 d — so every real campaign trades while it farms.
// The tab's earlier model ("once the token is LIVE it leaves the Pre-launch
// tab") would have excluded every real row; `live` now means the window has
// closed, which is also exactly when a row stops matching here.
//
// THE COUNTS ARE THE CHAIN'S COUNTS.
//   • walletsQualified — the payable wallets the NEXT snapshot would carry
//     (countPayableWalletsFor in src/lib/marketing/leaderboard.ts, which runs
//     the poll's own planModeLeaves): what the next publish would assert as
//     `participant_count`. Never the number of people tagging — and never
//     the met / at-risk signal either: a publish the poll defers
//     (GATE_NOT_ON_CHAIN, GRIND_PULL_INCOMPLETE) asserts nothing, so a would-
//     be count above the threshold can still burn (review fix, 2026-10-17).
//   • thresholdMet — what the chain latched, read WITHOUT RPC: true ⇔ some
//     published MarketingSnapshot asserted participantCount ≥ the campaign's
//     thresholdWallets, which is exactly the publish at which the program
//     sets `threshold_met |= participant_count >= threshold_wallets`. The
//     latch never unsets, and neither can this (a published row is never
//     rewritten), so the two agree for the life of the campaign.
//   • participants / totalPoints / the board — every GrindScore row on the
//     tag, attributed or not: the people farming it and what they have
//     earned. An unlinked author's score is banked against their X id and
//     attaches when they connect X (X_AUTHORIZATION_SPEC §6.6), but it is not
//     payable until then — hence "Connect X to be counted — tagging alone
//     does not register you" on the peek and the board.
//
// WHO IS PAID, AND WHO IS LOOKING (review fix, 2026-10-17). Each project
// carries the campaign's mode (a Whitelist is never shown as open to anyone
// who connects X), whether the signed-in viewer launched it (the founder set
// is never paid from its own allocation, so the creator is never told
// "Counted"), and the claim the board offers a wallet with a leaf.
//
// THE CARD MAY BE OLDER THAN THE DIRECTORY (review fix, 2026-10-17). The
// directory /communities loads is the 200 newest communities; a 21-day window
// can outlive that on a busy launchpad. A campaign whose card the directory
// did not carry is asked for by mint (getCommunityCardsByMint — the
// directory's own select, network filter and mapping), so it stays listed
// while it farms.
//
// DEPLOY-ORDER SAFETY. MarketingCampaign.mode / .hashtag exist only once the
// founder applies prisma/sql/2026-10-17-pre-launch-marketing.sql. Before
// that, preLaunchSchemaReady() says no and this answers [] — honestly empty,
// because before the columns no campaign can be keyed by a hashtag. Any
// failure here (an unreachable database included) is logged and answered
// with [] / null: /communities and /c/[mint] must never 500 because the
// Pre-launch tab could not be read.

import "server-only";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { demoExtrasFor } from "@/lib/communities/demo";
import { getCommunityCardsByMint, type CommunityCardVM } from "@/lib/communities/discovery";
import { preLaunchSchemaReady } from "@/lib/marketing/campaigns";
import { countPayableWalletsFor } from "@/lib/marketing/leaderboard";
import { TOKENS_PER_PERCENT } from "./marketing";
import type { GrindBoardRow, GrindClaimVM, GrindProjectVM } from "./types";

/** Rows a board carries. The board's search answers "where am I" from the
 *  rows it holds, so a board past this size says how many it shows
 *  (GrindLeaderboard's "top N of M") rather than answering "not found" for
 *  someone who is merely further down. */
export const PRE_LAUNCH_BOARD_ROWS = 1_000;

/** The campaign columns the board's counter (countPayableWalletsFor) reads,
 *  plus the window. Kept the same shape as leaderboard.ts's own select so the
 *  row can be handed to it as is. */
const CAMPAIGN_SELECT = {
  id: true,
  ticker: true,
  chain: true,
  mint: true,
  allocationBps: true,
  status: true,
  onchainAddress: true,
  launchAt: true,
  claimEnd: true,
  taxEnd: true,
  thresholdWallets: true,
  walletCapBps: true,
  createdById: true,
  claimWindowSecs: true,
  hashtag: true,
  mode: true,
  // name + imageUrl are the board counter's; the rest is the room's header
  // (its creator's bio and badges) when there is no discovery card to read.
  launch: {
    select: {
      name: true,
      imageUrl: true,
      ticker: true,
      status: true,
      createdById: true,
      createdBy: { select: { bio: true } },
    },
  },
} as const;

/** One real mint's project as the ROOM needs it: everything the tab's VM
 *  carries except the card, plus the art recipe the dock header paints. */
export type PreLaunchRoomVM = Omit<GrindProjectVM, "card"> & { motif: string; hue: number };

/**
 * The /communities list, each project rendered as its card from `cards` (the
 * directory getCommunities() loaded for the same request).
 *
 * A campaign whose mint has no card there is read by mint
 * (getCommunityCardsByMint) — the directory is the 200 newest communities,
 * and a 21-day window can outlive that cap. One that has no card even then
 * (a launch that never recorded its Community, a FAILED launch) is not
 * listed, and logged.
 *
 * A card's board is filled only where the TAB itself shows it — a chat-off
 * card, whose click docks the token's trading view with the board (§3.5a);
 * a chat-on card's board loads in its room, so the list does not ship
 * thousands of rows nobody on the tab can see. totalPoints and participants
 * are always the whole board's.
 */
export async function getPreLaunchProjects(cards: readonly CommunityCardVM[]): Promise<GrindProjectVM[]> {
  try {
    // loadProjects ADDS the cards it reads by mint to this map, so the list
    // below finds every listed campaign's card here.
    const byMint = new Map(cards.map((c) => [c.mint, c]));
    const rows = await loadProjects({ cards: byMint });
    return rows.flatMap((r) => {
      const card = byMint.get(r.mint);
      if (!card) return [];
      const { mint: _mint, motif: _motif, hue: _hue, ...rest } = r;
      return [{ ...rest, card: { ...card, memberCount: r.participants, rank: null } }];
    });
  } catch (e) {
    console.error("[grind/preLaunch] list read failed:", e instanceof Error ? e.message : e);
    return [];
  }
}

/** One real mint's project with its full board, for the /c/[mint] dock.
 *  null when the mint runs no listed campaign (curated, settled, window
 *  closed, schema not applied) — the room then renders as any community. */
export async function getPreLaunchProject(mint: string): Promise<PreLaunchRoomVM | null> {
  try {
    const [p] = await loadProjects({ mint });
    if (!p) return null;
    const { mint: _mint, ...room } = p;
    return room;
  } catch (e) {
    console.error(`[grind/preLaunch] read failed for ${mint}:`, e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * The claim the token's community page offers when no board carries one
 * (review fix, 2026-10-17): the mint's unsettled Solana campaign, whatever
 * its mode — a FOUNDER-CURATED campaign has no board at all (its recipients
 * had no claim anywhere and every slice burned at claim_end + the grace), and
 * a farmed one's board leaves the room when its window closes while claims
 * stay open through the grace. The page shows it only where getPreLaunchProject
 * answered null; ClaimAffordance shows it only to a wallet with a leaf.
 *
 * Unsettled = status ≠ CLOSED (the poll closes a campaign once its settle
 * lands; nothing is claimable after that). null on any failure, and before
 * the 2026-10-17 SQL (no `mode` column to tell curated apart).
 */
export async function getRoomClaim(
  mint: string
): Promise<(GrindClaimVM & { curated: boolean }) | null> {
  try {
    if (!(await preLaunchSchemaReady())) return null;
    const c = await prisma.marketingCampaign.findFirst({
      where: { chain: "solana", mint, status: { not: "CLOSED" } },
      select: { ticker: true, hashtag: true, mode: true },
      orderBy: { registeredAt: "desc" },
    });
    if (!c) return null;
    return {
      ticker: c.ticker,
      mint,
      // The campaign's key: its hashtag (Open / Whitelist), else its ticker
      // (founder-curated, or a legacy ticker row) — the panel's own naming.
      label: c.hashtag ? `#${c.hashtag}` : `$${c.ticker}`,
      curated: c.mode === "CURATED",
    };
  } catch (e) {
    console.error(`[grind/preLaunch] claim read failed for ${mint}:`, e instanceof Error ? e.message : e);
    return null;
  }
}

type LoadedProject = PreLaunchRoomVM & { mint: string };

/**
 * The shared read. With `cards` (the list) a campaign needs its card — read
 * by mint, and added to the map, when the caller's directory did not carry
 * it — the creator's badges are the card's, and only chat-off cards carry
 * their board; with `mint` (the room) the board is always read and the
 * badges are read for the creator directly.
 */
async function loadProjects(opts: {
  cards?: Map<string, CommunityCardVM>;
  mint?: string;
}): Promise<LoadedProject[]> {
  if (!(await preLaunchSchemaReady())) return [];
  const now = new Date();

  const campaigns = await prisma.marketingCampaign.findMany({
    where: {
      chain: "solana",
      hashtag: { not: null },
      mode: { in: ["OPEN", "WHITELIST"] },
      status: { not: "CLOSED" },
      mint: opts.mint ? opts.mint : { not: null },
      // claim_end once the poll has read the allocation; until then the
      // GrindHashtag window decides (below).
      OR: [{ claimEnd: { gt: now } }, { claimEnd: null }],
    },
    select: CAMPAIGN_SELECT,
    orderBy: { registeredAt: "desc" },
  });
  if (campaigns.length === 0) return [];

  const tags = campaigns.map((c) => c.hashtag as string);
  // The cards the caller's directory did not carry (its 200-newest cap).
  const missingMints = opts.cards
    ? campaigns.map((c) => c.mint as string).filter((m) => !opts.cards!.has(m))
    : [];
  const [hashtagRows, totals, latched, extraCards, viewer] = await Promise.all([
    prisma.grindHashtag.findMany({
      where: { tag: { in: tags } },
      select: { tag: true, activeUntil: true },
    }),
    prisma.grindScore.groupBy({
      by: ["tag"],
      where: { tag: { in: tags }, score: { gt: 0 } },
      _sum: { score: true },
      _count: { _all: true },
    }),
    // The chain's latched threshold, from the snapshots it was latched by:
    // the largest participant count any PUBLISHED snapshot asserted.
    prisma.marketingSnapshot.groupBy({
      by: ["campaignId"],
      where: { campaignId: { in: campaigns.map((c) => c.id) }, publishedTx: { not: null } },
      _max: { participantCount: true },
    }),
    missingMints.length > 0 ? getCommunityCardsByMint(missingMints) : Promise.resolve([] as CommunityCardVM[]),
    // Who is looking — cached per request (React cache), so the room's own
    // read of the session costs nothing extra. A failed read is "nobody".
    getCurrentUser().catch(() => null),
  ]);
  for (const card of extraCards) opts.cards?.set(card.mint, card);
  const maxAsserted = new Map(latched.map((l) => [l.campaignId, l._max.participantCount ?? 0]));
  const windowEnd = new Map(hashtagRows.map((h) => [h.tag, h.activeUntil]));
  const totalByTag = new Map(
    totals.map((t) => [t.tag, { points: Number(t._sum.score ?? 0), count: t._count._all }])
  );

  // Listed only with a window we can state, a launch that did not fail, and
  // — for the list — the card it renders as.
  const open = campaigns.flatMap((c) => {
    const closes = c.claimEnd ?? windowEnd.get(c.hashtag as string) ?? null;
    if (!closes || closes.getTime() <= now.getTime()) return [];
    if (!c.launch || c.launch.status === "FAILED") return [];
    const card = opts.cards?.get(c.mint as string);
    if (opts.cards && !card) {
      console.warn(
        `[grind/preLaunch] ${c.mint}: running campaign #${c.hashtag} has no community card, even by mint — not listed`
      );
      return [];
    }
    return [{ c, closes, card }];
  });
  if (open.length === 0) return [];

  // The room has no card to read the creator's badges from.
  const roomCreators = opts.cards
    ? []
    : [...new Set(open.map((o) => o.c.launch?.createdById).filter((id): id is string => id != null))];
  const [roomBadges, counted, boards] = await Promise.all([
    getBadgesForUsers(roomCreators),
    // The chain's count, one campaign at a time (each is a scorer read, a
    // wallet resolve and — for a staged founder list — a cached member read).
    Promise.all(open.map((o) => countPayableWalletsFor(o.c))),
    Promise.all(
      open.map((o) =>
        !opts.cards || o.card?.chatEnabled === false
          ? boardFor(o.c.hashtag as string)
          : Promise.resolve([] as GrindBoardRow[])
      )
    ),
  ]);

  return open.map(({ c, closes, card }, i): LoadedProject => {
    const tag = c.hashtag as string;
    const launch = c.launch!;
    const total = totalByTag.get(tag) ?? { points: 0, count: 0 };
    const allocationPct = c.allocationBps / 100;
    const msLeft = closes.getTime() - now.getTime();
    const extras = demoExtrasFor(launch.ticker);
    const creatorBadges: UserBadge[] = card
      ? card.badges
      : launch.createdById
        ? (roomBadges.get(launch.createdById) ?? [])
        : [];
    return {
      id: c.id,
      mint: c.mint as string,
      name: launch.name,
      ticker: launch.ticker,
      hashtag: tag,
      // The card's art recipe on the list; the same per-ticker recipe
      // discovery paints for the room (demoExtrasFor is its source too).
      motif: card?.motif ?? extras.motif,
      hue: card?.hue ?? extras.hue,
      allocationPct,
      // allocation_bps × supply / 10 000, in whole tokens — pct × 10,000,000.
      tokens: Math.round(allocationPct * TOKENS_PER_PERCENT),
      // The program's own threshold, as registered (bps / 100 × 5).
      walletsRequired: c.thresholdWallets,
      // Would qualify at the NEXT snapshot — a would-be count (see header).
      walletsQualified: counted[i]?.participants ?? 0,
      // What the chain latched, from the published snapshots (see header).
      // A farmed threshold is ≥ 5 on every legal bps, so 0 never reads met.
      thresholdMet: c.thresholdWallets > 0 && (maxAsserted.get(c.id) ?? 0) >= c.thresholdWallets,
      // The query admits only these two; anything else is not a farmed list.
      mode: c.mode === "WHITELIST" ? "WHITELIST" : "OPEN",
      viewerIsCreator:
        viewer != null && (viewer.id === c.createdById || viewer.id === launch.createdById),
      // The proof route is keyed by the campaign's ticker (every row has one,
      // unique); the board names the campaign by its hashtag.
      claim: { ticker: c.ticker, mint: c.mint as string, label: `#${tag}` },
      cut: counted[i]?.cut ?? 0,
      windowHours: Math.round(c.claimWindowSecs / 3600),
      // Floored: the last hour reads "under 1h", never an hour not there.
      hoursLeft: Math.max(0, Math.floor(msLeft / 3_600_000)),
      closesAt: closes.toISOString(),
      participants: total.count,
      // The window is open on every listed row (see the header).
      live: false,
      totalPoints: Math.round(total.points),
      bio: launch.createdBy?.bio ?? null,
      creatorBadges,
      board: boards[i] ?? [],
    };
  });
}

/**
 * One tag's board from GrindScore, ranked by score (ties by X id, so a
 * reload never reshuffles equal scores). An author who connected X on Sigma
 * shows as their Sigma identity — @username, avatar, badges — and an author
 * who has not shows as the X account the score is banked against, marked
 * Unclaimed.
 *
 * ⚠️ AN UNLINKED AUTHOR HAS NO HANDLE HERE. The pull stores X's numeric
 * author id and metrics only (XPostObservation: "METRICS ONLY, NEVER POST
 * CONTENT"), and its search asks for no user expansion — so the row names
 * the account by the tail of that id rather than inventing a handle. Showing
 * the X handle (X_AUTHORIZATION_SPEC §7) needs the pull to request
 * `expansions=author_id` and keep the handle; that is the grind pull's change
 * to make, not this reader's.
 *
 * parts / raw / tagsPerPost stay absent: GrindScore holds the total and the
 * post count, not the per-tier breakdown, and the board renders neither.
 */
async function boardFor(tag: string): Promise<GrindBoardRow[]> {
  const scores = await prisma.grindScore.findMany({
    where: { tag, score: { gt: 0 } },
    orderBy: [{ score: "desc" }, { xAuthorId: "asc" }],
    take: PRE_LAUNCH_BOARD_ROWS,
    select: { xAuthorId: true, userId: true, score: true, postCount: true },
  });
  const userIds = [...new Set(scores.map((s) => s.userId).filter((id): id is string => id != null))];
  const [users, badges] = await Promise.all([
    userIds.length > 0
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
      : Promise.resolve([] as { id: string; username: string; displayName: string | null; avatarUrl: string | null }[]),
    getBadgesForUsers(userIds),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));

  return scores.map((s, i): GrindBoardRow => {
    const u = s.userId ? byId.get(s.userId) : undefined;
    const score = Number(s.score);
    if (u) {
      return {
        rank: i + 1,
        handle: u.username,
        displayName: u.displayName || u.username,
        avatarUrl: u.avatarUrl ?? "",
        badges: badges.get(u.id) ?? [],
        linked: true,
        note: "",
        score,
        postCount: s.postCount,
      };
    }
    return {
      rank: i + 1,
      handle: "",
      displayName: `X account ····${s.xAuthorId.slice(-4)}`,
      avatarUrl: "",
      badges: [],
      linked: false,
      note: "",
      score,
      postCount: s.postCount,
    };
  });
}
