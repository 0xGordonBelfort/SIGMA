// Community Profile (/c/[mint]/profile) — founder vision 2026-08-27:
// every launch gets a profile page in the user-profile grammar (banner
// hero, square art stagger, stats, description, socials). Thin server
// shell mirroring /c/[mint]/page.tsx's resolution: real TokenLaunch row
// first, then the demo cohort fallback with the viewer's demo switch on
// (those mints cannot exist in the frozen database), honest notFound()
// otherwise. Read-only — unlike
// the chat page this never upserts the Community row, so a profile view
// can't create state.
//
// A PHONE HAS A PAGE OF ITS OWN HERE (components/communities/phone/CoinPage),
// drawn from the same figures: bothPages, at the foot.
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import {
  CommunityProfile,
  type CommunityProfileData,
} from "@/components/communities/CommunityProfile";
import { CoinPagePhone } from "@/components/communities/phone/CommunityPhone";
import { meOf, type CoinOf } from "@/components/communities/phone/rules";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { likelyPhone } from "@/lib/likelyPhone";
import { getDemoMode } from "@/lib/demoModeServer";
import { demoFairLaunches, demoPresales } from "@/lib/launchpad/demoLaunches";
import { demoExtrasFor } from "@/lib/communities/demo";
import { getPersonaByHandle } from "@/lib/mock-content";

export const dynamic = "force-dynamic";

export default async function CommunityProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string }>;
  searchParams: Promise<{ as?: string }>;
}) {
  const { mint } = await params;

  // Development only: a coin of no launch, with one of everything on its page.
  if (process.env.NODE_ENV === "development" && mint === "practice") {
    const { as } = await searchParams;
    const { practiceCoin } = await import("@/components/communities/phone/coinSamples");
    return <CoinPagePhone key={as} coin={practiceCoin(as)} me={meOf(await getCurrentUser())} />;
  }

  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: {
      mint: true,
      name: true,
      ticker: true,
      tagline: true,
      description: true,
      imageUrl: true,
      bannerUrl: true,
      bannerMediaType: true,
      twitterUrl: true,
      telegramUrl: true,
      websiteUrl: true,
      holderCount: true,
      marketCapUsd: true,
      change24hPct: true,
      createdById: true,
      creatorAddress: true,
      createdBy: { select: { username: true, avatarUrl: true } },
      community: { select: { memberCount: true, chatEnabled: true } },
    },
  });

  // The viewer's demo switch, once per request: it decides the fixture
  // fallback below and the demo creator handle on a real launch.
  const demo = await getDemoMode();

  if (!launch) {
    // DEMO FALLBACK — same contract as /c/[mint]: the /communities cards
    // are built from the demo cohort with the viewer's switch on and every
    // one links through here, but those mints cannot exist in the frozen
    // database.
    const demoLaunch = demo
      ? [...demoFairLaunches(demo), ...demoPresales(demo)].find((l) => l.mint === mint)
      : undefined;
    if (!demoLaunch) notFound();
    const persona = getPersonaByHandle(demoLaunch.creator);
    const extras = demoExtrasFor(demoLaunch.ticker);
    const data: CommunityProfileData = {
      mint: demoLaunch.mint,
      name: demoLaunch.name,
      ticker: demoLaunch.ticker,
      // The token's OWN logo (discovery's rule) — launch.imageUrl on a demo
      // row is the CREATOR's face, never the token graphic.
      imageUrl: demoLaunch.logoUrl ?? null,
      bannerUrl: demoLaunch.bannerUrl ?? null,
      bannerMediaType: demoLaunch.bannerMediaType ?? null,
      description: demoLaunch.tagline || null,
      creator: {
        handle: demoLaunch.creator,
        avatarUrl: demoLaunch.mockHost?.avatarUrl ?? persona?.avatarUrl ?? null,
        isReal: persona != null,
      },
      badges: demoLaunch.mockHost?.badges ?? persona?.badges ?? [],
      marketCapUsd: demoLaunch.marketCapUsd || null,
      change24hPct: demoLaunch.change24h,
      holderCount: demoLaunch.holders,
      // A token-gated community's membership IS its holder base — the
      // /c/[mint] demo fallback's exact equivalence.
      memberCount: demoLaunch.holders,
      socials: demoLaunch.socials ?? {},
      motif: extras.motif,
      hue: extras.hue,
    };
    return bothPages(data, "demo");
  }

  // Real badges only for a resolvable Sigma creator (the discovery cards'
  // pipeline); a wallet-only or unknown creator honestly shows none.
  const badges = launch.createdById
    ? await getBadgesForUser(launch.createdById)
    : [];
  const extras = demoExtrasFor(launch.ticker);

  const data: CommunityProfileData = {
    mint: launch.mint,
    name: launch.name,
    ticker: launch.ticker,
    imageUrl: launch.imageUrl,
    bannerUrl: launch.bannerUrl,
    bannerMediaType: launch.bannerMediaType,
    description: launch.description || launch.tagline || null,
    // Creator identity in descending order of truth — /c/[mint]'s exact
    // rules (Sigma owner → truncated on-chain wallet → demo handle with the
    // viewer's switch on → empty ⇒ "Creator unknown").
    creator: launch.createdBy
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
        : demo
          ? { handle: extras.demoHandle, avatarUrl: null, isReal: false }
          : { handle: "", avatarUrl: null, isReal: false },
    badges: launch.createdBy ? badges : [],
    marketCapUsd:
      launch.marketCapUsd != null ? Number(launch.marketCapUsd) : null,
    change24hPct:
      launch.change24hPct != null ? Number(launch.change24hPct) : null,
    holderCount: launch.holderCount,
    // No Community row yet (pre-backfill launch) → "—", never a false 0.
    memberCount: launch.community?.memberCount ?? null,
    socials: {
      twitter: launch.twitterUrl ?? undefined,
      telegram: launch.telegramUrl ?? undefined,
      website: launch.websiteUrl ?? undefined,
    },
    motif: extras.motif,
    hue: extras.hue,
    // The creator's chat choice. A launch with no Community row yet has not
    // made one: /c/[mint] back-fills it with the schema default (chat on), so
    // the profile says the same.
    chatEnabled: launch.community?.chatEnabled ?? true,
    creatorAddress: launch.creatorAddress ?? null,
  };

  return bothPages(data);
}

async function bothPages(data: CommunityProfileData, made?: CoinOf["made"]) {
  const onPhone = await likelyPhone();
  const phone = <CoinPagePhone key={data.mint} coin={{ ...data, made }} me={meOf(await getCurrentUser())} />;
  return <TwoLayouts desktop={onPhone ? phone : <CommunityProfile data={data} />} phone={phone} likelyPhone={onPhone} />;
}
