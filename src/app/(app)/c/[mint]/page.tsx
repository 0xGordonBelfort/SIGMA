// Per-community route (/c/[mint]) — the canonical short URL for a token's
// community. Thin server shell that ALSO runs the token-gate + resolves
// membership: it resolves the launch + its 1:1 community by mint, checks the
// AUTHENTICATED session's registered wallet(s) against gateMint SERVER-SIDE
// (never a client-supplied address), and looks up whether the user already
// joined. The decision + membership state are passed to the client
// CommunityPage. notFound() for an unknown mint. Communities are auto-created
// on launch; we back-fill on read (upsert) so launches that predate the
// feature still get a reachable /c/[mint].
//
// THE CHAT IS OPTIONAL (founder 2026-10-17, audit §9). A community whose
// creator launched without a chat (Community.chatEnabled = false) still has
// this page — the communities entry is public — but it renders NO room: the
// header, an honest line that the creator turned chat off, and the token's
// trading view (docked on a wide desktop, one tap away everywhere else). No
// gate check runs for it either: the gate guards the chat and the join, and
// there is no chat. The back-fill below can never turn a chat back on — see
// the note on the upsert.
//
// THE PRE-LAUNCH BOARD FOR A REAL MINT (2026-10-17, docs/pre-launch-
// marketing-2026-10-17.md §3.5a). While the token's pre-launch marketing
// window is open, the room's dock hosts its airdrop board — read by the SAME
// reader the /communities Pre-launch tab lists from (lib/grind/preLaunch.ts),
// so the card and the room cannot disagree about the campaign. The token
// trades while it farms, so the room keeps its chart beside the board. The
// board, Connect X and the claim sit outside the gate: the gate below guards
// the chat and the join only.
//
// THE CLAIM WHERE NO BOARD CARRIES IT (review fix, 2026-10-17). A founder-
// curated campaign has no board (nothing is farmed), and a farmed campaign's
// board leaves the room when its window closes while claims stay open through
// the grace — so the page also reads the token's unsettled campaign
// (getRoomClaim) and, when there is no board, the room shows a claim strip to
// a wallet with a leaf in the published snapshot. Before this, a curated
// recipient had no claim anywhere and every slice burned.
//
// A PHONE HAS A ROOM OF ITS OWN HERE (components/communities/phone/Room). It
// is handed the same figures, and none of the answers about the gate: it asks
// the rooms API, which runs the same one with every look at the room. And a
// page a phone only fetches ahead writes nothing: see the back-fill below.
import type { ComponentProps, ReactElement } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { findExternalCommunity } from "@/lib/communities/externalCommunity";
import { safeDecodeURIComponent } from "@/lib/safeDecode";
import { normalizeMintParam } from "@/lib/launchpad/mintParam";
import { getCurrentUser } from "@/lib/auth";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";
import { CommunityPage } from "@/components/communities/CommunityPage";
import { CommunityRoomPhone } from "@/components/communities/phone/CommunityPhone";
import { meOf, roomOf, type Me } from "@/components/communities/phone/rules";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { likelyPhone } from "@/lib/likelyPhone";
import { getDemoMode } from "@/lib/demoModeServer";
import { DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID } from "@/lib/streams/demoRoomIds";
import { demoFairLaunches, demoPresales } from "@/lib/launchpad/demoLaunches";
import { demoExtrasFor, demoGatedFor } from "@/lib/communities/demo";
import { demoGrindProjects } from "@/lib/grind/demo";
import { windowLabel } from "@/lib/grind/marketing";
import { getPreLaunchProject, getRoomClaim, type PreLaunchRoomVM } from "@/lib/grind/preLaunch";
import { getPersonaByHandle } from "@/lib/mock-content";

export const dynamic = "force-dynamic";

export default async function TokenCommunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string }>;
  searchParams: Promise<{ as?: string }>;
}) {
  const { mint: rawMint } = await params;
  const onPhone = await likelyPhone();

  // Development only: the phone's room with one of everything in it, and with
  // &as=… how it stands to the reader (components/communities/phone/samples).
  if (process.env.NODE_ENV === "development" && rawMint === "practice") {
    const { practiceCommunity } = await import("@/components/communities/phone/samples");
    const { as = "visitor" } = await searchParams;
    const me = meOf(await getCurrentUser());
    return <CommunityRoomPhone key={as} of={practiceCommunity(me, as)} me={me} />;
  }

  // A chain-scoped external mint ("base:0x…", beta item 21) arrives
  // percent-encoded in the path; a base58 or 0x mint decodes to itself.
  // A checksummed 0x address is lowercased for the TokenLaunch lookup only —
  // Robinhood rows are stored that way. The external-community path below gets
  // the DECODED ORIGINAL: MarketToken.tokenAddress is stored as DexScreener
  // returns it (EIP-55 checksummed on EVM) and matched exactly.
  const decodedMint = safeDecodeURIComponent(rawMint);
  const mint = normalizeMintParam(decodedMint);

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
        select: {
          id: true,
          gateMint: true,
          minHoldRaw: true,
          memberCount: true,
          chatEnabled: true,
          gated: true,
        },
      },
    },
  });
  // The viewer's demo switch, once per request: it decides the fixture
  // fallbacks below and the demo creator handle on a real launch.
  const demo = await getDemoMode();

  if (!launch) {
    // ── AN EXTERNAL COMMUNITY (founder 2026-10-23, beta item 21) ──
    // A token Sigma did not launch, whose community someone created from the
    // trading view. Open: any signed-in user reads and writes the room (the
    // rooms API's external branch), no holder gate, no membership rows — so
    // the page hands CommunityPage an already-joined, ungated, chat-on room
    // and the creator's identity. No pre-launch board, no dev wallet, no
    // market-cap stats (nothing indexes an external pair here).
    const external =
      (await findExternalCommunity(decodedMint)) ??
      (decodedMint !== mint ? await findExternalCommunity(mint) : null);
    if (external) {
      const viewer = await getCurrentUser();
      return bothRooms(
        <CommunityPage
          mint={external.mint}
          name={external.name}
          ticker={external.ticker}
          imageUrl={external.imageUrl}
          gateMint={external.mint}
          minHoldRaw="0"
          memberCount={null}
          gated={false}
          chatEnabled
          allowed
          hasWallet={false}
          balanceRaw="0"
          joined
          viewerHandle={viewer?.username ?? null}
          devWallet={null}
          creator={{
            handle: external.createdBy.username,
            avatarUrl: external.createdBy.avatarUrl,
            isReal: true,
          }}
          marketCapUsd={null}
          change24hPct={0}
        />,
        viewer
      );
    }
    // DEMO FALLBACK. /communities renders 46 cards with the viewer's demo
    // switch on, and every one of them links here — but those cards are built
    // from the demo cohort, whose mints cannot exist in the (frozen) database.
    // Without this branch clicking ANY community card 404s, which is the
    // single most likely click-through failure in a walkthrough.
    //
    // Deliberately placed BEFORE the community upsert below: that upsert is a
    // WRITE, and a synthesized mint must never create a real row.
    const demoLaunch = demo
      ? [...demoFairLaunches(demo), ...demoPresales(demo)].find((l) => l.mint === mint)
      : undefined;

    /* PRE-LAUNCH ROOMS (founder 2026-10-16: "clicking a pre-launch card
       should open its back-channel chat with the dock showing that
       pre-launch's leaderboard inside it"). These mints are the Pre-launch
       tab's own cohort — they are NOT in demoFairLaunches/demoPresales, so
       without this branch every pre-launch card 404s, which is exactly the
       click-through failure the comment above describes.

       Resolved here rather than by widening the launch cohort: a FIXTURE
       pre-launch is not a launch. It has no curve, no price and no chart,
       which is precisely why its dock hosts a LEADERBOARD instead of the
       trading modal. (A REAL campaign is a launch, and trades — its board
       is resolved in the real branch below, beside its chart.) */
    const preLaunch = demo
      ? demoGrindProjects(demo).find((g) => g.card.mint === mint)
      : undefined;

    if (preLaunch) {
      const plViewer = await getCurrentUser();
      return bothRooms(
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
          // Its card is ungated too (lib/grind/demo.ts), so the header shows
          // no lock — the room and the card say the same thing.
          gated={false}
          chatEnabled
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
            ...roomBoard({ ...preLaunch, motif: preLaunch.card.motif, hue: preLaunch.card.hue }),
            sample: true,
          }}
          demo
        />,
        plViewer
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
    return bothRooms(
      <CommunityPage
        mint={demoLaunch.mint}
        name={demoLaunch.name}
        ticker={demoLaunch.ticker}
        imageUrl={demoLaunch.logoUrl ?? demoLaunch.imageUrl ?? null}
        gateMint={demoLaunch.mint}
        minHoldRaw="0"
        memberCount={demoLaunch.holders ?? 0}
        // The demo card's own gate (one helper, so the card's lock and the
        // room's header lock cannot disagree). Every demo community keeps its
        // chat: the cohort carries no creator choice to honour.
        gated={demoGatedFor(demoLaunch.ticker)}
        chatEnabled
        allowed
        hasWallet
        balanceRaw="0"
        joined={false}
        viewerHandle={demoViewer?.username ?? null}
        devWallet={null}
        // The demo pin opens a synthesized space-<handle> room, so it shows
        // only for a viewer whose demo switch is on (no cookie = off).
        creatorLive={demo && demoLaunch.isLive === true}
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
      />,
      demoViewer
    );
  }

  // ── THE BACK-FILL NEVER TOUCHES A CREATOR'S CHAT CHOICE ──
  // Two independent reasons, either sufficient:
  //   1. It only runs when the launch has NO Community row (`??`). A row whose
  //      creator turned the chat off exists, so `launch.community` is that row
  //      and this upsert is never reached for it.
  //   2. Should a row appear between that read and this write (a racing
  //      creation), the upsert takes its UPDATE branch, and `update: {}`
  //      writes no column at all — chatEnabled and gated keep whatever the
  //      creator chose. The CREATE branch names neither flag, so a launch that
  //      genuinely predates the feature gets the schema defaults (chat on,
  //      gated) — exactly what it had before the columns existed.
  // scripts/verify-community-gate.ts pins both shapes; do not add either flag
  // to `update`, and do not set them in `create`.
  //
  // A phone is sent the row as it will be (the schema's own defaults), and has
  // it made once the room is on its screen (./open/route.ts).
  const community =
    launch.community ??
    (onPhone
      ? { id: null, gateMint: launch.mint, minHoldRaw: BigInt(0), memberCount: 0, chatEnabled: true, gated: true }
      : await prisma.community.upsert({
          where: { launchId: launch.id },
          create: { launchId: launch.id, gateMint: launch.mint },
          update: {},
          select: {
            id: true,
            gateMint: true,
            minHoldRaw: true,
            memberCount: true,
            chatEnabled: true,
            gated: true,
          },
        }));

  // The pre-launch board, when the mint runs a listed campaign — started
  // now, awaited at render, so it costs no extra round trip. Answers null
  // (never throws) on any failure: the room still renders as a community.
  const preLaunchRead = getPreLaunchProject(launch.mint);
  // The claim when no board carries one — started now as well; null-safe.
  const roomClaimRead = getRoomClaim(launch.mint);

  // Gate decision + membership, both server-side against the session.
  const user = await getCurrentUser();
  // No chat → no gate read: the gate guards the chat and the join, and a
  // chat-off community has neither on this page. An UNGATED community grants
  // access inside the gate function itself, with no wallet or chain read; a
  // signed-out viewer of one is not shown a token wall either (reading the
  // room still needs a session — the rooms API answers 401 without one).
  // A phone's room draws nothing of this: the rooms API has asked the gate
  // itself by the time it shows a word, and the page comes without waiting for
  // the chain twice.
  const access = onPhone || !community.chatEnabled
    ? { allowed: !community.chatEnabled, balanceRaw: "0", hasWallet: false }
    : user
      ? await checkCommunityAccessForUser({
          userId: user.id,
          gateMint: community.gateMint,
          minHoldRaw: community.minHoldRaw,
          gated: community.gated,
        })
      : { allowed: !community.gated, balanceRaw: "0", hasWallet: false };

  // Creator-is-live (the discovery cards' real signal): one cheap LIVE
  // stream lookup for this creator. The id and title travel to the pin so it
  // opens THAT space; reducing this to a boolean is what sent viewers of a
  // really-live creator into a made-up space-<handle> demo room. Bridge rows
  // and the audio harness are LIVE rows but never real spaces
  // (isListableStreamId), so the query leaves them out.
  const creatorLiveRow =
    launch.createdById != null
      ? await prisma.stream.findFirst({
          where: {
            creatorId: launch.createdById,
            status: "LIVE",
            NOT: [
              ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
              { id: TEST_AUDIO_SPACE_ID },
            ],
          },
          orderBy: { startedAt: "desc" },
          select: {
            id: true,
            title: true,
            creatorId: true,
            creator: {
              select: { username: true, displayName: true, avatarUrl: true },
            },
          },
        })
      : null;

  const joined =
    user != null &&
    community.chatEnabled &&
    community.id !== null &&
    (await prisma.communityMembership.findUnique({
      where: {
        communityId_userId: { communityId: community.id, userId: user.id },
      },
      select: { id: true },
    })) != null;

  const [preLaunchProject, roomClaim] = await Promise.all([preLaunchRead, roomClaimRead]);

  return bothRooms(
    <CommunityPage
      mint={launch.mint}
      name={launch.name}
      ticker={launch.ticker}
      imageUrl={launch.imageUrl}
      gateMint={community.gateMint}
      minHoldRaw={community.minHoldRaw.toString()}
      memberCount={community.memberCount}
      gated={community.gated}
      chatEnabled={community.chatEnabled}
      allowed={access.allowed}
      hasWallet={access.hasWallet}
      balanceRaw={access.balanceRaw}
      joined={joined}
      viewerHandle={user?.username ?? null}
      devWallet={launch.creatorAddress ?? null}
      creatorLive={creatorLiveRow != null}
      creatorStreamId={creatorLiveRow?.id ?? null}
      creatorStreamTitle={creatorLiveRow?.title ?? null}
      // The live room decides host chrome from the opener's meta alone, so
      // the pin carries the stream's REAL creator — not the community's
      // display handle, which can be a truncated wallet.
      creatorStreamHost={
        creatorLiveRow
          ? {
              id: creatorLiveRow.creatorId,
              username: creatorLiveRow.creator.username,
              displayName: creatorLiveRow.creator.displayName,
              avatarUrl: creatorLiveRow.creator.avatarUrl,
            }
          : null
      }
      // Creator identity in descending order of truth — the discovery
      // cards' exact rules (Sigma owner → on-chain wallet, truncated →
      // demo handle with the viewer's switch on → empty ⇒ "Creator unknown").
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
            : demo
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
      preLaunch={
        preLaunchProject
          ? {
              ...roomBoard(preLaunchProject),
              trades: true,
              // Who is paid, whether the viewer launched it, and the claim the
              // board offers a wallet with a leaf (review fix, 2026-10-17).
              mode: preLaunchProject.mode,
              viewerIsCreator: preLaunchProject.viewerIsCreator,
              claim: preLaunchProject.claim,
            }
          : undefined
      }
      // The board carries its own claim; without one, the room's strip does.
      allocationClaim={!preLaunchProject && roomClaim ? roomClaim : undefined}
    />,
    user,
    community.id !== null
  );
}

/** The desktop's room, and the phone's in its place on one. `there`: the
 *  community has its row. */
async function bothRooms(desktop: ReactElement<ComponentProps<typeof CommunityPage>>, viewer: Me | null, there = true) {
  const onPhone = await likelyPhone();
  const phone = <CommunityRoomPhone key={desktop.props.mint} of={roomOf(desktop.props, there)} me={meOf(viewer)} />;
  return <TwoLayouts desktop={onPhone ? phone : desktop} phone={phone} likelyPhone={onPhone} />;
}

/** A project as the room's dock board needs it — the fixture and a real
 *  campaign alike. The deadline is computed here, on the server, so the
 *  countdown's first client paint matches the markup it hydrates: a real
 *  campaign carries the chain's own clock (closesAt); the fixture derives it
 *  from hoursLeft. */
function roomBoard(p: PreLaunchRoomVM) {
  return {
    tag: p.hashtag,
    board: p.board,
    bio: p.bio,
    motif: p.motif,
    hue: p.hue,
    creatorBadges: p.creatorBadges,
    participants: p.participants,
    totalPoints: p.totalPoints,
    cut: p.cut,
    closesAt: p.closesAt ?? new Date(Date.now() + p.hoursLeft * 3_600_000).toISOString(),
    windowLabel: windowLabel(p.windowHours),
  };
}
