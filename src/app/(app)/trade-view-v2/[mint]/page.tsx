// /trade-view-v2/[mint] — the expanded trading view, resolved from a REAL mint.
//
// Lives in the (app) route group so it inherits the real signed-in viewer and
// the shared <AppShell> from (app)/layout.tsx. It previously sat outside the
// group and mounted its own AppShell with a hardcoded "degen" preview viewer —
// fine for a design sandbox, wrong for the official trading view, and it forced
// a full shell remount on every navigation into it from an (app) page.
//
// Server component: one Prisma read (the same TokenLaunch row + serializeForCard
// shape every launch surface consumes) plus the `createdBy` join so the creator
// renders as a real @handle/avatar rather than a raw wallet — serializeForCard
// only carries `creator: creatorAddress`, which downstream UI wrongly treats as a
// handle (see lib/cuecards/data.ts for the same join).
//
// Honesty contract, amended (founder 2026-08-10 — "creator token clicks must
// never hit page-not-found"): a mint the DB doesn't know is resolved against
// the demo fixture pools when the viewer's demo switch is on (getDemoMode —
// the exact exception /c/[mint] already ships; LAUNCHPAD_FALLBACK_FAKE is
// ANDed with that switch, so it opens nothing the switch does not), and
// anything STILL unknown redirects to the Terminal's ?v2= in-page resolver,
// which fetches /api/launchpad/[mint] and degrades to an honest in-page
// "Token not found" panel with a way back — never a bare 404 page. notFound()
// remains only for malformed input. Fields the indexer doesn't aggregate
// (ATH, per-launch diamond/heart totals) stay null and the UI hides them.

import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { serializeForCard, type LaunchCardData } from "@/lib/launchpad/serialize";
import { getDemoMode } from "@/lib/demoModeServer";
import { normalizeMintParam } from "@/lib/launchpad/mintParam";
import {
  FAKE_SIGMA_LAUNCHES,
  liveFairLaunches,
  activePresales,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { demoFairLaunches, demoPresales } from "@/lib/launchpad/demoLaunches";
import { TradeViewV2Preview } from "@/components/launchpad/tradeViewV2/TradeViewV2Preview";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { TokenLink } from "@/components/token/phone/TokenLink";
import { likelyPhone } from "@/lib/likelyPhone";
import type {
  Tv2Creator,
  Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";

export const dynamic = "force-dynamic";

// Cheap sanity guard only — NOT a base58 check. A strict base58 mint pattern
// rejects 13 of the 22 real TokenLaunch rows currently seeded (every `Demo…`
// mint contains an `l`, which base58 excludes), so it would 404 real tokens.
// Existence is the database's call: findUnique on a junk string is an indexed
// miss. This just bounds the input so we don't hand Postgres an essay.
const MINT_RE = /^[A-Za-z0-9]{6,64}$/;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ mint: string }>;
}) {
  // A checksummed 0x address (what explorers and the creator's success pane
  // show) is lowercased — Robinhood rows are stored that way.
  const mint = normalizeMintParam((await params).mint);
  if (!MINT_RE.test(mint)) return { title: "Token — Sigma" };
  const row = await prisma.tokenLaunch
    .findUnique({ where: { mint }, select: { name: true, ticker: true } })
    .catch(() => null);
  if (row) return { title: `${row.name} (${row.ticker}) — Sigma` };
  const fixture = resolveFixtureLaunch(mint, await getDemoMode());
  return {
    title: fixture
      ? `${fixture.name} (${fixture.ticker}) — Sigma`
      : "Token — Sigma",
  };
}

/** Demo-seam fixture resolver — the same exception /c/[mint] ships. Raw
 *  fixture arrays ONLY: terminalData is off-limits here (its module scope
 *  calls seedDiamonds(), which lives in a client-marked module and throws
 *  in an RSC — learned the hard way), and so is entryToTv2Token (reads a
 *  const from the client-marked TradeViewV2). Terminal-board POOL mints
 *  that aren't in these arrays fall through to the ?v2= redirect below,
 *  whose client-side resolver covers them. With the viewer's switch off this
 *  resolves nothing and production behavior is byte-identical. (The seam was
 *  `DEMO_MODE || LAUNCHPAD_FALLBACK_FAKE`; the env flag is now ANDed with the
 *  switch, and the switch already implies DEMO_MODE, so `demo` is the whole
 *  seam.) */
function resolveFixtureLaunch(mint: string, demo: boolean) {
  if (!demo) return null;
  return (
    [
      ...FAKE_SIGMA_LAUNCHES,
      ...liveFairLaunches(demo),
      ...activePresales(demo),
      ...demoFairLaunches(demo),
      ...demoPresales(demo),
    ].find((l) => l.mint === mint) ?? null
  );
}

export default async function TradeViewV2MintPage({
  params,
}: {
  params: Promise<{ mint: string }>;
}) {
  // A checksummed 0x address (what explorers and the creator's success pane
  // show) is lowercased for the TokenLaunch lookup — Robinhood rows are stored
  // that way. The ?v2= hand-off below keeps the caller's ORIGINAL form: the
  // external resolver matches MarketToken.tokenAddress exactly (checksummed).
  const rawMint = (await params).mint;
  const mint = normalizeMintParam(rawMint);
  // Malformed input is a 404 without touching the DB; anything plausible goes
  // to findUnique and lets the row's existence decide.
  if (!MINT_RE.test(mint)) notFound();

  const row = await prisma.tokenLaunch
    .findUnique({
      where: { mint },
      include: {
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
            bannerUrl: true,
          },
        },
        // The creator's chat choice — serializeForCard carries it to the
        // trading view, which then offers no chat for a chat-off token.
        community: { select: { chatEnabled: true } },
      },
    })
    .catch(() => null);
  if (!row) {
    const fixture = resolveFixtureLaunch(mint, await getDemoMode());
    if (fixture) {
      // FakeSigmaLaunch is LaunchCardData's fixture twin; patch only the
      // aggregates the indexer owns so the UI's hide-when-null contracts
      // hold exactly as they do for real rows.
      const launch = {
        ...fixture,
        diamondReward: null,
        heartCount: null,
        // A real row always says which mechanics it launched with, and the
        // page's cards read it; a sample has none.
        features: { gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false },
      } as unknown as LaunchCardData;
      const handle = fixture.creator?.replace(/^@/, "") ?? null;
      const token: Tv2TokenData = {
        launch,
        creator: {
          wallet: fixture.creatorWallet ?? "",
          handle,
          displayName: handle,
          avatarUrl: null,
          bannerUrl: null,
          followers: 0,
          following: 0,
        },
        communityMembers: null,
        isSigma: true,
        // Fixtures are Solana rows; whole SOL -> lamports.
        raisedRaw:
          fixture.raisedSol != null
            ? BigInt(Math.round(fixture.raisedSol * 1e9)).toString()
            : null,
        description: null,
      };
      return pageOf(token, fixture);
    }
    // One launched elsewhere: a phone finds it by its address, here.
    if (await likelyPhone()) return <TokenLink mint={rawMint} />;
    // Unknown to the DB and the fixture pools: hand off to the Terminal's
    // in-page ?v2= resolver (it API-fetches the mint and shows an honest
    // in-page "Token not found" panel with a way back) — never a 404 page.
    redirect(`/launchpad?tab=dex&v2=${encodeURIComponent(rawMint)}`);
  }

  const launch = serializeForCard(row);

  // Creator: resolve the real @handle/avatar + follower counts when a Sigma user
  // owns the launch. Falls back to the bare wallet when nobody claims it.
  let creator: Tv2Creator = {
    wallet: row.creatorAddress ?? "",
    handle: row.createdBy?.username ?? null,
    displayName: row.createdBy?.displayName ?? null,
    avatarUrl: row.createdBy?.avatarUrl ?? null,
    bannerUrl: row.createdBy?.bannerUrl ?? null,
    followers: 0,
    following: 0,
  };
  if (row.createdBy?.id) {
    const [followers, following] = await Promise.all([
      prisma.follow.count({ where: { followingId: row.createdBy.id } }).catch(() => 0),
      prisma.follow.count({ where: { followerId: row.createdBy.id } }).catch(() => 0),
    ]);
    creator = { ...creator, followers, following };
  }

  // The Community model only stores {launchId, gateMint, minHoldRaw,
  // memberCount} — name/avatar/banner are reused from the launch, exactly as
  // /c/[mint] does. Null when no community row exists yet.
  const community = await prisma.community
    .findFirst({ where: { launchId: row.id }, select: { memberCount: true } })
    .catch(() => null);

  const token: Tv2TokenData = {
    launch,
    creator,
    communityMembers: community?.memberCount ?? null,
    // ⚠️ RAW, NOT DIVIDED. `raisedLamports` holds lamports on Solana and WEI on
    // Robinhood (lib/evm/indexMarkets.ts writes the EVM raise into this same
    // column). This read `Number(row.raisedLamports) / 1e9` unconditionally, so
    // a 4.2 ETH raise reached the view as 4,200,000,000 and the bonding footer
    // rendered it, in dollars, as a figure a billion times too large. The
    // context divides by the LAUNCH'S OWN chain's scale — see tv2CurveFacts.
    raisedRaw: row.raisedLamports != null ? row.raisedLamports.toString() : null,
    // A TokenLaunch row IS the definition of a Sigma launch.
    isSigma: true,
    // `description` is on the row but not in serializeForCard's shape — it's the
    // About copy, and the only other source is /api/launchpad/metadata.
    description: row.description ?? null,
  };

  return pageOf(token, launch as unknown as FakeSigmaLaunch);
}

/** The desktop's trading page, and on a phone the page the token's row in any
 *  list opens. A pre-sale has that page on neither (useOpenTokenSemi). */
async function pageOf(token: Tv2TokenData, launch: FakeSigmaLaunch) {
  const desktop = <TradeViewV2Preview token={token} />;
  if (launch.phase === "presale") return desktop;
  return <TwoLayouts desktop={desktop} phone={<TokenLink mint={launch.mint} launch={launch} />} likelyPhone={await likelyPhone()} />;
}
