// /launchpad — server entry for the unified Sigma Launchpad. Hosts
// BOTH Fair Launch and Sigma Presale under one destination, toggled
// via a tab bar in the page chrome. The standalone /presale route
// is gone — bookmarks redirect here via /presale → /launchpad?tab=
// presale.
//
// Server-side responsibilities:
//   1. Query both data sets in parallel (kind=FAIR_LAUNCH live/
//      graduated; kind=PUMP_MAX pending/live).
//   2. Read ?tab= from searchParams; default to "fair".
//   3. Hand both arrays + initialTab to the client layout. The
//      client owns subsequent tab state + URL updates via
//      router.replace().
//
// Reads from Prisma. When both queries return empty AND
// LAUNCHPAD_FALLBACK_FAKE=1 is set AND the viewer's demo switch is on,
// falls back to the fake datasets so design preview environments still
// render cards.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { serializeForCard } from "@/lib/launchpad/serialize";
import {
  getMarketCardByRef,
  getThesisMarketCards,
} from "@/lib/predictions/getOpenMarkets";
import { getCurrentUser, redirectSignedOut } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import type { TerminalViewer } from "@/components/launchpad/TerminalBottomBar";
import {
  LaunchpadPageLayout,
  type LaunchpadTab,
} from "@/components/launchpad/LaunchpadPageLayout";
import {
  activePresales,
  liveFairLaunches,
} from "@/components/launchpad/fakeLaunches";
import {
  withDemoFairLaunches,
  withDemoPresales,
} from "@/lib/launchpad/demoLaunches";
import { getDemoMode } from "@/lib/demoModeServer";
import { loadCreatorsHub } from "@/lib/communities/creatorsHub";

export const metadata = {
  title: "Launchpad · Sigma",
};

export const dynamic = "force-dynamic";

export default async function LaunchpadPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; market?: string }>;
}) {
  const sp = await searchParams;
  // Coerce the URL param to our tab union. The Sigma Terminal defaults
  // to the Trending board; recognised tabs deep-link straight in.
  // ⚠️ Every member of LaunchpadTab that the layout actually renders must be
  // listed here. "perps" was missing, so the client wrote ?tab=perps via
  // router.replace and any reload or shared deep-link silently landed the user
  // back on Trending.
  const TABS: LaunchpadTab[] = [
    "trending",
    "dex",
    "multidex",
    "creator",
    ...(PRESALES_SURFACED ? (["presale"] as LaunchpadTab[]) : []),
    "thesis",
    "perps",
  ];
  // Founder 2026-10-24: the tab is "thesis". Saved links to the old
  // ?tab=predictions land on it rather than on Trending.
  const rawTab = sp?.tab === "predictions" ? "thesis" : sp?.tab;
  const initialTab: LaunchpadTab = TABS.includes(rawTab as LaunchpadTab)
    ? (rawTab as LaunchpadTab)
    : "trending";

  // The viewer's demo switch, once per request (fixtures follow it).
  const demo = await getDemoMode();

  // The Creators tab IS the communities hub (founder 2026-11-23) — the
  // directory /communities used to load. Only a ?tab=creator request reads
  // it: every Terminal tab switch is a router.replace onto this force-dynamic
  // page, so a click on Creators re-runs this with tab=creator and brings the
  // directory with it, while the other tabs never pay for it. Started here
  // and awaited at the end so it overlaps the reads below; it answers
  // { ok: false } rather than throwing.
  const creatorsHubRead =
    initialTab === "creator" ? loadCreatorsHub(demo) : null;

  let fairLaunches: ReturnType<typeof liveFairLaunches> = [];
  let presales: ReturnType<typeof activePresales> = [];

  // The open THESIS markets (founder 2026-10-24): the Thesis Markets tab's
  // board reads them live; the page's copy seeds the callout composer's
  // subject list and the review-only live-insert simulator.
  const thesisMarkets = await getThesisMarketCards({ demo });
  // Deep-link IN (?market=<id|slug>, forwarded by /prediction-markets): the
  // named market may be a site-wide one or past close, i.e. not on the
  // board's list — load it and put it first, so the embed can open its
  // ticket instead of landing on a board without it.
  const deepMarket = typeof sp?.market === "string" ? sp.market : "";
  if (
    deepMarket &&
    !thesisMarkets.some((m) => m.id === deepMarket || m.slug === deepMarket)
  ) {
    const card = await getMarketCardByRef(deepMarket, demo);
    if (card) thesisMarkets.unshift(card);
  }

  try {
    const [fairRows, presaleRows] = await Promise.all([
      prisma.tokenLaunch.findMany({
        where: {
          kind: "FAIR_LAUNCH",
          status: { in: ["LIVE", "GRADUATED"] },
          // Beta (testnet) and production (mainnet) share this table: keep only
          // the Robinhood rows of the ACTIVE network. Solana rows pass untouched.
          // (Re-spread into a fresh array: the constant is `as const`, and Prisma's
          // `OR` wants a mutable TokenLaunchWhereInput[].)
          OR: [...ROBINHOOD_NETWORK_FILTER.OR],
        },
        orderBy: [
          { volume24hUsd: { sort: "desc", nulls: "last" } },
          { createdAt: "desc" },
        ],
        take: 100,
        // The creator's chat choice, so a dock ticket opened from this list
        // shows chat-off honestly (serializeForCard emits it only when read).
        // And the marketing campaign's PRESENCE, which IS features.marketing —
        // without it every card here read "no marketing" while the screener
        // (/api/launchpad/live) showed it for the same mint (spec §6.1).
        include: {
          marketingCampaign: { select: { id: true } },
          community: { select: { chatEnabled: true } },
        },
      }),
      // Presales are hidden app-wide while PRESALES_SURFACED is false — the
      // list is discarded below anyway, so skip the query entirely.
      !PRESALES_SURFACED
        ? Promise.resolve([])
        : prisma.tokenLaunch.findMany({
            where: {
              kind: "PUMP_MAX",
              // Surface PENDING here too — creators should see their
              // own row optimistically while the indexer confirms.
              status: { in: ["PENDING", "LIVE"] },
              OR: [...ROBINHOOD_NETWORK_FILTER.OR],
            },
            orderBy: { createdAt: "desc" },
            take: 100,
            include: {
              marketingCampaign: { select: { id: true } },
              community: { select: { chatEnabled: true } },
            },
          }),
    ]);
    fairLaunches = fairRows.map(serializeForCard);
    presales = presaleRows.map(serializeForCard);
  } catch (e) {
    console.warn(
      "[/launchpad] query failed:",
      e instanceof Error ? e.message : e
    );
  }

  if (
    fairLaunches.length === 0 &&
    presales.length === 0 &&
    process.env.LAUNCHPAD_FALLBACK_FAKE === "1" &&
    demo
  ) {
    fairLaunches = liveFairLaunches(demo);
    presales = activePresales(demo);
  }

  // Demo-switch stand-in for the Creators / Pre-Sales cue grids. The TokenLaunch
  // table is empty in this environment, so both tabs render "No launches yet."
  // Each helper is a no-op when its own query returned rows (real data always
  // wins, per side) and adds nothing with the viewer's switch off — they keep
  // the honest empty state.
  fairLaunches = withDemoFairLaunches(fairLaunches, demo);
  presales = withDemoPresales(presales, demo);
  // Pre-sales are hidden at the surface level (beta item 19): the rail's
  // Pre-Sales category, the callout subjects and the Pre-Sales grid all
  // read this list, so an empty one hides every surface at once.
  if (!PRESALES_SURFACED) presales = [];

  // Signed-in viewer — feeds the bottom bar's PnL share card (real avatar,
  // username, wallet, follower/following counts). Degrades gracefully.
  let viewer: TerminalViewer | null = null;
  // No user is a different answer from a failed read: a throw below still
  // degrades to the placeholder card, but no user is the gate after the try.
  let signedOut = false;
  try {
    const user = await getCurrentUser();
    if (!user) {
      signedOut = true;
    } else {
      const [followers, following, badges] = await Promise.all([
        prisma.follow.count({ where: { followingId: user.id } }),
        prisma.follow.count({ where: { followerId: user.id } }),
        // Real badges for THIS account (founder gold check + org
        // affiliations like Delta) — same source profile pages / Q cards use.
        getBadgesForUser(user.id),
      ]);
      viewer = {
        username: user.username,
        displayName: user.displayName ?? null,
        avatarUrl: user.avatarUrl ?? null,
        walletAddress:
          (user as { embeddedWalletAddress?: string | null })
            .embeddedWalletAddress ??
          (user as { walletAddress?: string | null }).walletAddress ??
          null,
        followers,
        following,
        badges,
      };
    }
  } catch {
    /* ignore — falls back to placeholder profile in the card */
  }

  // THIS PAGE'S OWN SIGNED-OUT GATE (2026-11-24). The middleware already
  // turns signed-out requests for /launchpad away before this runs; this
  // catches what gets past it: a frozen account (a valid Supabase session,
  // but getCurrentUser() is null) or a session the edge accepted and this
  // check did not. The (app) layout's redirect doesn't keep this page's
  // props in: the layout and this page render in parallel, and a client-side
  // tab switch doesn't run the layout at all. It sits outside the try above,
  // which would swallow the redirect, and after the reads, so a signed-in
  // request's critical path is unchanged.
  if (signedOut) await redirectSignedOut();

  const creatorsHub = creatorsHubRead ? await creatorsHubRead : null;

  return (
    <LaunchpadPageLayout
      fairLaunches={fairLaunches}
      presales={presales}
      thesisMarkets={thesisMarkets}
      initialTab={initialTab}
      viewer={viewer}
      creatorsHub={creatorsHub}
    />
  );
}
