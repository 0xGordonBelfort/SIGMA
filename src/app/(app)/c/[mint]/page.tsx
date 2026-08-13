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
    if (!demoLaunch) notFound();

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
    />
  );
}
