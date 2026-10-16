// Per-community route (/c/[mint]) — the canonical short URL for a token's
// community. Thin server shell that ALSO runs the token-gate + resolves
// membership: it resolves the launch + its 1:1 community by mint, checks the
// AUTHENTICATED session's registered wallet(s) against gateMint SERVER-SIDE
// (never a client-supplied address), and looks up whether the user already
// joined. The decision + membership state are passed to the client
// CommunityPage. notFound() for an unknown mint. Communities are auto-created
// on launch; we back-fill on read (upsert) so launches that predate the
// feature still get a reachable /c/[mint].
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";
import { CommunityPage } from "@/components/communities/CommunityPage";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoFairLaunches, demoPresales } from "@/lib/launchpad/demoLaunches";
import { demoExtrasFor } from "@/lib/communities/demo";
import { demoGrindProjects } from "@/lib/grind/demo";
import { windowLabel } from "@/lib/grind/marketing";
import { getPersonaByHandle } from "@/lib/mock-content";

export const dynamic = "force-dynamic";

export default async function TokenCommunityPage({
  params,
}: {
  params: Promise<{ mint: string }>;
}) {
  const { mint } = await params;

  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: {
      id: true,
      mint: true,
      name: true,
      ticker: true,
      imageUrl: true,
      marketCapUsd: true,
      change24hPct: true,
      createdById: true,
      creatorAddress: true,
      createdBy: { select: { username: true, avatarUrl: true } },
      community: {
        select: { id: true, gateMint: true, minHoldRaw: true, memberCount: true },
      },
    },
  });
  if (!launch) {
    // DEMO FALLBACK. /communities renders 46 cards under DEMO_MODE, and every
    // one of them links here — but those cards are built from the demo cohort,
    // whose mints cannot exist in the (frozen) database. Without this branch
    // clicking ANY community card 404s, which is the single most likely
    // click-through failure in a walkthrough.
    //
    // Deliberately placed BEFORE the community upsert below: that upsert is a
    // WRITE, and a synthesized mint must never create a real row.
    const demoLaunch = DEMO_MODE
      ? [...demoFairLaunches(), ...demoPresales()].find((l) => l.mint === mint)
      : undefined;

    /* PRE-LAUNCH ROOMS (founder 2026-10-16: "clicking a pre-launch card
       should open its back-channel chat with the dock showing that
       pre-launch's leaderboard inside it"). These mints are the Pre-launch
       tab's own cohort — they are NOT in demoFairLaunches/demoPresales, so
       without this branch every pre-launch card 404s, which is exactly the
       click-through failure the comment above describes.

       Resolved here rather than by widening the launch cohort: a pre-launch
       is not a launch. It has no curve, no price and no chart, which is
       precisely why its dock hosts a LEADERBOARD instead of the trading
       modal. */
    const preLaunch = DEMO_MODE
      ? demoGrindProjects().find((g) => g.card.mint === mint)
      : undefined;

    if (preLaunch) {
      const plViewer = await getCurrentUser();
      return (
        <CommunityPage
          mint={preLaunch.card.mint}
          name={preLaunch.name}
          ticker={preLaunch.ticker}
          imageUrl={null}
          gateMint={preLaunch.card.mint}
          minHoldRaw="0"
          memberCount={preLaunch.participants}
          // Open: the whole point of a pre-launch room is that you can be in
          // it BEFORE you hold anything. The gate arrives with the token.
          allowed
          hasWallet
          balanceRaw="0"
          joined={false}
          viewerHandle={plViewer?.username ?? null}
          devWallet={null}
          creatorLive={false}
          creator={{
            handle: preLaunch.card.creator.handle,
            avatarUrl: preLaunch.card.creator.avatarUrl,
            isReal: false,
          }}
          marketCapUsd={null}
          change24hPct={0}
          // The dock hosts THIS pre-launch's grind board instead of the
          // trading modal — same metrics view, crowns and all.
          preLaunch={{
            tag: preLaunch.hashtag,
            board: preLaunch.board,
            bio: preLaunch.bio,
            motif: preLaunch.card.motif,
            hue: preLaunch.card.hue,
            creatorBadges: preLaunch.creatorBadges,
            participants: preLaunch.participants,
            totalPoints: preLaunch.totalPoints,
            // Server-computed so the countdown hydrates without a mismatch.
            closesAt: new Date(
              Date.now() + preLaunch.hoursLeft * 3_600_000
            ).toISOString(),
            windowLabel: windowLabel(preLaunch.windowHours),
          }}
          demo
        />
      );
    }

    if (!demoLaunch) notFound();
    // Creator identity + metrics for the room header — same resolution the
    // discovery cards use (the persona cast resolves real /profile pages).
    const persona = getPersonaByHandle(demoLaunch.creator);
    // The session is real even when the community is synthesized — the
    // join announcement should carry the viewer's actual @handle.
    const demoViewer = await getCurrentUser();

    // Access is granted rather than gate-checked: there is no real token to
    // hold, so a gate check would always deny and the demo would show a
    // locked door instead of the community. Nothing here touches the session's
    // real entitlements — it is display state for a mint that does not exist.
    return (
      <CommunityPage
        mint={demoLaunch.mint}
        name={demoLaunch.name}
        ticker={demoLaunch.ticker}
        imageUrl={demoLaunch.logoUrl ?? demoLaunch.imageUrl ?? null}
        gateMint={demoLaunch.mint}
        minHoldRaw="0"
        memberCount={demoLaunch.holders ?? 0}
        allowed
        hasWallet
        balanceRaw="0"
        joined={false}
        viewerHandle={demoViewer?.username ?? null}
        devWallet={null}
        creatorLive={demoLaunch.isLive === true}
        creator={{
          handle: demoLaunch.creator,
          avatarUrl: demoLaunch.mockHost?.avatarUrl ?? persona?.avatarUrl ?? null,
          isReal: persona != null,
        }}
        marketCapUsd={demoLaunch.marketCapUsd ?? null}
        change24hPct={demoLaunch.change24h ?? 0}
        // No Community row exists for a synthesized mint (and the upsert below
        // is deliberately out of reach here), so POST/DELETE …/join would 404.
        // The page says so rather than rolling back a fake join.
        demo
      />
    );
  }

  const community =
    launch.community ??
    (await prisma.community.upsert({
      where: { launchId: launch.id },
      create: { launchId: launch.id, gateMint: launch.mint },
      update: {},
      select: { id: true, gateMint: true, minHoldRaw: true, memberCount: true },
    }));

  // Gate decision + membership, both server-side against the session.
  const user = await getCurrentUser();
  const access = user
    ? await checkCommunityAccessForUser({
        userId: user.id,
        gateMint: community.gateMint,
        minHoldRaw: community.minHoldRaw,
      })
    : { allowed: false, balanceRaw: "0", hasWallet: false };

  // Creator-is-live (the discovery cards' real signal): one cheap LIVE
  // stream lookup for this creator.
  const creatorLive =
    launch.createdById != null &&
    (await prisma.stream.findFirst({
      where: { creatorId: launch.createdById, status: "LIVE" },
      select: { id: true },
    })) != null;

  const joined =
    user != null &&
    (await prisma.communityMembership.findUnique({
      where: {
        communityId_userId: { communityId: community.id, userId: user.id },
      },
      select: { id: true },
    })) != null;

  return (
    <CommunityPage
      mint={launch.mint}
      name={launch.name}
      ticker={launch.ticker}
      imageUrl={launch.imageUrl}
      gateMint={community.gateMint}
      minHoldRaw={community.minHoldRaw.toString()}
      memberCount={community.memberCount}
      allowed={access.allowed}
      hasWallet={access.hasWallet}
      balanceRaw={access.balanceRaw}
      joined={joined}
      viewerHandle={user?.username ?? null}
      devWallet={launch.creatorAddress ?? null}
      creatorLive={creatorLive}
      // Creator identity in descending order of truth — the discovery
      // cards' exact rules (Sigma owner → on-chain wallet, truncated →
      // DEMO_MODE demo handle → empty ⇒ "Creator unknown").
      creator={
        launch.createdBy
          ? {
              handle: launch.createdBy.username,
              avatarUrl: launch.createdBy.avatarUrl,
              isReal: true,
            }
          : launch.creatorAddress
            ? {
                handle: `${launch.creatorAddress.slice(0, 4)}…${launch.creatorAddress.slice(-4)}`,
                avatarUrl: null,
                isReal: false,
              }
            : DEMO_MODE
              ? {
                  handle: demoExtrasFor(launch.ticker).demoHandle,
                  avatarUrl: null,
                  isReal: false,
                }
              : { handle: "", avatarUrl: null, isReal: false }
      }
      marketCapUsd={
        launch.marketCapUsd != null ? Number(launch.marketCapUsd) : null
      }
      change24hPct={
        launch.change24hPct != null ? Number(launch.change24hPct) : 0
      }
    />
  );
}
