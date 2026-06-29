// Per-community route (/c/[mint]) — the canonical short URL for a token's
// community. Thin server shell that ALSO runs the token-gate: it resolves the
// launch + its 1:1 community by mint, then checks the AUTHENTICATED session's
// registered wallet(s) against the community's gateMint SERVER-SIDE. The gate
// decision is computed here (never from a client-supplied address), so a
// visitor can't impersonate a holder, and gated content is never sent to a
// non-holder. notFound() for an unknown mint. Communities are auto-created on
// launch; we back-fill on read (upsert) so launches that predate the feature
// still get a reachable /c/[mint].
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { checkCommunityGate } from "@/lib/communities/gate";
import { CommunityPage } from "@/components/communities/CommunityPage";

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
        select: { gateMint: true, minHoldRaw: true, memberCount: true },
      },
    },
  });
  if (!launch) notFound();

  // Back-fill on read for launches that predate auto-create (idempotent on the
  // unique launchId). Gate defaults to holding the coin itself.
  const community =
    launch.community ??
    (await prisma.community.upsert({
      where: { launchId: launch.id },
      create: { launchId: launch.id, gateMint: launch.mint },
      update: {},
      select: { gateMint: true, minHoldRaw: true, memberCount: true },
    }));

  // Resolve the viewer's registered wallet(s) from the authenticated session
  // (the (app) layout already enforced auth). We check holdings against THESE
  // — never a client-supplied address — so the gate can't be impersonated.
  const user = await getCurrentUser();
  const account = user
    ? await prisma.user.findUnique({
        where: { id: user.id },
        select: { embeddedWalletAddress: true, walletAddress: true },
      })
    : null;
  const wallets = [account?.embeddedWalletAddress, account?.walletAddress].filter(
    (w): w is string => !!w
  );

  // Pass if ANY registered wallet holds enough; surface the best balance for
  // the wall. No wallet on record → blocked with a connect prompt.
  let allowed = false;
  let bestBalanceRaw = 0n;
  for (const wallet of wallets) {
    const gate = await checkCommunityGate({
      wallet,
      gateMint: community.gateMint,
      minHoldRaw: community.minHoldRaw,
    });
    const bal = BigInt(gate.balanceRaw);
    if (bal > bestBalanceRaw) bestBalanceRaw = bal;
    if (gate.allowed) allowed = true;
  }

  return (
    <CommunityPage
      name={launch.name}
      ticker={launch.ticker}
      imageUrl={launch.imageUrl}
      gateMint={community.gateMint}
      minHoldRaw={community.minHoldRaw.toString()}
      memberCount={community.memberCount}
      allowed={allowed}
      hasWallet={wallets.length > 0}
      balanceRaw={bestBalanceRaw.toString()}
    />
  );
}
