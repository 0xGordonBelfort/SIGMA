"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Diamond, Info, Lock, MessageCircleOff, Search, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { formatCompact, formatTokenAmount, formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import { ChatRoom, type RoomPanelMode } from "@/components/chat/ChatRoom";
import {
  RoomLeaderboardPanel,
  type RoomActivityRow,
} from "@/components/chat/RoomLeaderboardPanel";
import { CreatorProfileHoverBubble } from "@/components/cuecards/CreatorProfileHoverBubble";
import { mulberry32, seedFrom } from "@/lib/communities/demo";
import { PERSONAS } from "@/lib/mock-content";
import type { ChatAuthorVM } from "@/lib/chat/store";
import { pageClock } from "@/lib/chat/serverSync";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { GrindLeaderboard } from "@/components/grind/GrindLeaderboard";
import { GrindCountdown } from "@/components/grind/GrindCountdown";
import { DockFollowSubscribeButton } from "@/components/dock/DockSemiExpanded";
import { SemiBannerHeader } from "@/components/dock/semiShared";
import { DOCK_FRAME_H } from "@/components/dock/DockSemiExpanded";
import { SemiReminderBell, SEMI_TOGGLE_OFF } from "@/components/dock/semiShared";
import { GRIND_WEIGHTS } from "@/lib/grind/scoring";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { ClaimAffordance } from "@/components/marketing/EngagementLeaderboardPanel";
import type { GrindBoardRow, GrindClaimVM } from "@/lib/grind/types";
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { useEffect } from "react";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { MAX_PINNED_COMMUNITIES, pinCapWord } from "@/lib/profile/pinCap";

// Per-community view at /c/[mint] — founder vision 2026-08-18: a
// FULL-SCREEN Telegram-style chat room. The TOKEN-GATE decision is made
// SERVER-SIDE in the page (against the authenticated session's wallet) and
// passed in as `allowed`; this component only renders the result.
// Non-holders get the gate wall exactly as before; holders land straight
// in the room: creator identity + token graphic/metrics in the header, the
// pinned strip, the chat feed, and the composer (typing / memes / pins).
// The old hub (Overview/Chat/Leaderboard/About tabs) is superseded — chat
// IS the community. When real gated chat data lands it must be fetched
// from endpoints that re-run this server gate, never shipped to the
// client and hidden behind the wall.
//
// UNLESS THE CREATOR TURNED THE CHAT OFF (founder 2026-10-17: "The backend
// chat is a separate toggle, default on, with opt-out"). Then there is no
// room to render: no ChatRoom mounts (the rooms API would answer 409
// CHAT_DISABLED anyway), and the page is the community's public entry — the
// header, one honest line saying the creator launched without a chat, and the
// token's trading view, which docks exactly as it does beside a room.

export function CommunityPage({
  mint,
  name,
  ticker,
  imageUrl,
  gateMint,
  minHoldRaw,
  memberCount,
  allowed,
  hasWallet,
  balanceRaw,
  joined,
  creator,
  viewerHandle,
  devWallet,
  creatorLive = false,
  creatorStreamId = null,
  creatorStreamTitle = null,
  creatorStreamHost = null,
  preLaunch,
  allocationClaim,
  marketCapUsd,
  change24hPct,
  demo = false,
  gated = true,
  chatEnabled = true,
}: {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  gateMint: string;
  minHoldRaw: string;
  memberCount: number;
  allowed: boolean;
  /** PRE-LAUNCH ROOM (founder 2026-10-16). Present while the token's
   *  pre-launch marketing window is open — the dock hosts THIS hashtag's
   *  grind leaderboard under the trading modal's OWN header, and the room
   *  opens on it.
   *
   *  TWO KINDS SINCE 2026-10-17 (§3.5a). The DEMO fixture has no curve, no
   *  price and no chart, so its dock offers the board alone. A REAL campaign
   *  (lib/grind/preLaunch.ts, `trades: true`) is a token that trades while
   *  it farms — "pre-launch" names the airdrop window, not the market — so
   *  its room keeps the chart beside the board.
   *
   *  One object rather than five loose props: they are meaningless apart,
   *  and the presence of this field is what the dock branches on. */
  preLaunch?: {
    /** The token has a curve: the Chart tab and the docked trading view
     *  stay (every real campaign). Absent on the fixture. */
    trades?: boolean;
    /** The fixture (lib/grind/demo) — its share control says it is a
     *  sample, and it gets no Connect X (there is no campaign to count in). */
    sample?: boolean;
    /** Payable wallets past the snapshot cap — the board says so. */
    cut?: number;
    /** Who is paid (a Whitelist pays only the creator's approved wallets)
     *  and whether the viewer launched the coin — the board's rule and its
     *  "Counted" (review fix, 2026-10-17). Absent on the fixture. */
    mode?: "OPEN" | "WHITELIST";
    viewerIsCreator?: boolean;
    /** The board's claim, for a wallet with a leaf. Absent on the fixture. */
    claim?: GrindClaimVM;
    tag: string;
    board: GrindBoardRow[];
    /** Creator bio → the header's blurb line. */
    bio: string | null;
    /** Procedural art recipe for the header's staggered graphic. */
    motif: string;
    hue: number;
    creatorBadges: UserBadge[];
    participants: number;
    totalPoints: number;
    /** ISO deadline for the grind window — computed on the server so the
     *  countdown's first client paint matches the markup it hydrates. */
    closesAt: string;
    /** "24h" / "7d" / "21d" — the window the creator chose. */
    windowLabel: string;
  };
  /** THE ALLOCATION'S CLAIM WHEN NO BOARD CARRIES IT (review fix,
   *  2026-10-17). A founder-curated campaign has no board, so this page had
   *  no claim for its recipients and every slice burned unclaimed; a farmed
   *  campaign's board leaves the room when its window closes, while claims
   *  stay open through the grace. Present for the token's unsettled campaign
   *  whenever `preLaunch` (whose board carries its own claim) is absent; the
   *  strip under the header renders only for a connected wallet with a leaf
   *  in the published snapshot — everyone else sees nothing. Outside the
   *  gate: the gate guards the chat and the join, never a payout. */
  allocationClaim?: GrindClaimVM & { curated: boolean };
  hasWallet: boolean;
  balanceRaw: string;
  joined: boolean;
  /** Creator identity — same resolution rules as the discovery cards
   *  (Sigma owner → truncated on-chain wallet → demo handle → empty). */
  creator: { handle: string; avatarUrl: string | null; isReal: boolean };
  /** The signed-in viewer's @handle (system join announcements). */
  viewerHandle?: string | null;
  /** The launch's on-chain creator wallet (real rows) — the leaderboard
   *  footer's Solscan target; null → demo metrics against the mint. */
  devWallet?: string | null;
  /** The creator currently hosts a LIVE stream tagging this token —
   *  auto-pins the "Creator is Live" bar (founder 2026-08-18). */
  creatorLive?: boolean;
  /** That LIVE stream's real id and title, when the page found one. The pin
   *  opens this exact space. Absent on the demo-cohort page, whose pin opens
   *  the synthesized space-<handle> room instead. */
  creatorStreamId?: string | null;
  creatorStreamTitle?: string | null;
  /** The live stream's real creator (server-read), for the room's host
   *  identity. Null on the demo pin. */
  creatorStreamHost?: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  } | null;
  marketCapUsd: number | null;
  change24hPct: number;
  /** This page was synthesized from the demo cohort (see the DEMO FALLBACK
   *  in /c/[mint]) — there is no Community row behind `mint`, so the
   *  join/leave endpoint would 404 on every click. Same shape as BagWork's
   *  `bounty.demo` guard: say so instead of failing. */
  demo?: boolean;
  /** Community.gated. false = the creator chose "No gate": the header shows
   *  no lock and no requirement. Defaults to the column's own default. */
  gated?: boolean;
  /** Community.chatEnabled. false = the creator launched without a chat: no
   *  room mounts, the page says so and offers the trading view. Defaults to
   *  the column's own default. */
  chatEnabled?: boolean;
}) {
  const router = useRouter();
  // The viewer's demo switch (pinned per page) — NOT the `demo` prop, which
  // says this page was synthesized from the demo cohort. The demo registry
  // chart, the seeded leaderboard and the walkthrough's admin chrome follow
  // the switch; real rows render either way.
  const demoOn = useDemoMode();
  const [isMember, setIsMember] = useState(joined);
  // Demo rooms have no membership row — persist the local join so a
  // reload doesn't demand a re-join under the announcement it already
  // posted (hydrated AFTER mount, SSR-safe).
  useEffect(() => {
    if (!demo) return;
    try {
      if (window.localStorage.getItem(`sigma:community-joined:${mint}`))
        setIsMember(true);
    } catch {
      /* private mode — session-only join is fine */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo, mint]);
  // Founder 2026-08-18: entering an open community's room auto-opens the
  // Docking Station with the token's semi-expanded chart beside the chat.
  // Demo-cohort mints resolve through the terminal registry; real launch
  // mints resolve via /api/launchpad/[mint] (vision 2026-08-27). The ✕
  // hands the dock back to its module stack.
  const { setDockExtended, setDockOverride, providerPresent } = useDockUx();
  const wideDesktop = useWideDesktop();
  // The dock can only HOST content when it's wide enough AND a provider
  // exists (benches have none) — below that, Chart routes to the token
  // page and Leaderboard renders the centered sheet (FratRoom's recipe).
  const canDock = wideDesktop && providerPresent;
  const { openRoom } = useLiveRoom();
  // Chat / Chart / Leaderboard (founder 2026-08-18) — Chart is the room
  // default (the station opens on the token's chart), Leaderboard swaps
  // the dock to the community's holder board, Chat retracts the station.
  /* A pre-launch opens on its LEADERBOARD; everything else opens on the
     chart, as before. The default follows what the surface actually has. */
  const [panelMode, setPanelMode] = useState<RoomPanelMode>(
    preLaunch ? "leaderboard" : "chart"
  );
  // Demo-cohort mints resolve their chart synchronously from the
  // terminal registry; anything else needs the API fetch below.
  const hasDockChart = useMemo(
    () => demoFairLaunches(demoOn).some((l) => l.mint === mint),
    [mint, demoOn]
  );
  // REAL launch mints (founder vision 2026-08-27): entering the room
  // puts the token IN THE DOCK — the semi-expanded trade view — so the
  // launch row is resolved through the same /api/launchpad/[mint] →
  // terminalEntryFromLaunch chain as the launchpad's cold ?v2= resolver.
  // entry:null records a 404/error so the chart branch degrades to chat
  // instead of refetching forever.
  const [realChart, setRealChart] = useState<{
    mint: string;
    entry: TerminalEntry | null;
  } | null>(null);
  useEffect(() => {
    // ⚠️ NOT GATED ON `allowed` ANY MORE (founder 2026-10-16: "both locked
    // and unlocked cards expand the docking station with the semi-expanded
    // trading modal immediately"). A locked viewer is precisely the one who
    // needs the buy panel, so withholding it from them was backwards.
    // A pre-launch has no launch row to fetch; skipping also stops the 404
    // from setting entry:null, which would demote the panel to chat.
    // A REAL pre-launch trades (§3.5a), so it resolves its chart like any
    // real launch; only the fixture skips.
    if (!canDock || hasDockChart || (preLaunch && !preLaunch.trades)) return;
    if (realChart?.mint === mint) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`launch lookup ${res.status}`);
        const body = (await res.json()) as { launch?: FakeSigmaLaunch };
        if (cancelled) return;
        if (!body.launch) {
          setRealChart({ mint, entry: null });
          return;
        }
        // Bucket from lifecycle phase — mirrors the board's grouping
        // (LaunchpadPageLayout's cold deep-link resolver).
        const bucket =
          body.launch.phase === "graduated"
            ? ("graduated" as const)
            : body.launch.phase === "live"
              ? ("mid" as const)
              : ("new" as const);
        setRealChart({
          mint,
          entry: terminalEntryFromLaunch(body.launch, demoOn, bucket),
        });
      } catch {
        if (!cancelled) setRealChart({ mint, entry: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [allowed, canDock, hasDockChart, mint, realChart, demoOn]);
  // Tab dispatch — the tabs stay live on EVERY surface. With a dock the
  // Chart tab always docks (demo registry or the fetch above); without
  // one it goes to the real token page (its cold ?v2= resolver handles
  // real mints — never a silent no-op) and Leaderboard opens the
  // centered sheet below.
  const selectPanel = (mode: RoomPanelMode) => {
    if (mode === "chart" && !canDock) {
      router.push(`/launchpad?tab=dex&v2=${mint}`, { scroll: false });
      return;
    }
    // An explicit pick ends BOTH automatic moves below: from here the
    // viewer's choice stands, even if the dock comes and goes.
    autoDemoted.current = false;
    userPicked.current = true;
    setPanelMode(mode);
  };
  // The "chart" default only holds where a dock exists to host it —
  // narrow viewports and provider-less benches land on plain chat
  // instead (a mid-session shrink snaps back the same way; the dock
  // effect's cleanup already clears the override).
  /* ⚠️ THIS DEMOTION USED TO BE A ONE-WAY LATCH, and it is why the dock
     showed the generic module stack instead of the token's own panel
     (founder 2026-10-16: "every card click docks its own token").

     canDock is `wideDesktop && providerPresent`, and wideDesktop is a media
     query that reads FALSE on the first client render before it resolves.
     So on a perfectly wide desktop the sequence was: panelMode "chart" →
     this effect fires with canDock still false → demoted to "chat" → canDock
     flips true a tick later → and nothing restored it. The dock stayed on
     its module stack (LIVE TOKENS) forever, which looked like the token
     panel failing to resolve when in fact it was never asked for.

     Now the demotion is remembered and reversed when the dock arrives. An
     explicit pick in selectPanel clears the flag, so a viewer who chose chat
     is never yanked back to the chart. */
  const autoDemoted = useRef(false);
  /** Set by selectPanel — an explicit choice outranks every auto-move. */
  const userPicked = useRef(false);
  useEffect(() => {
    /* A pre-launch opens on "leaderboard", so without this it would throw
       the centered sheet over the chat the moment a narrow viewport loaded —
       a modal nobody asked for. Demoted to chat instead; the board is one
       tap away on the toggle, and when it opens it is still the new design
       (see the sheet's own note).

       ⚠️ GATED ON userPicked, AND THAT GATE IS THE WHOLE FEATURE. Without
       it this fires again the instant the viewer TAPS Leaderboard — the tap
       sets the mode, the effect reverts it, and the board becomes
       unreachable on exactly the viewport this was meant to protect.
       Caught by clicking it; the sheet never opened. */
    if (
      !userPicked.current &&
      panelMode === "leaderboard" &&
      !canDock &&
      preLaunch
    ) {
      autoDemoted.current = true;
      setPanelMode("chat");
      return;
    }
    if (
      !userPicked.current &&
      autoDemoted.current &&
      canDock &&
      panelMode === "chat" &&
      preLaunch
    ) {
      autoDemoted.current = false;
      setPanelMode("leaderboard");
      return;
    }
    if (panelMode === "chart" && !canDock) {
      autoDemoted.current = true;
      setPanelMode("chat");
      return;
    }
    if (autoDemoted.current && canDock && panelMode === "chat") {
      autoDemoted.current = false;
      setPanelMode("chart");
    }
  }, [canDock, panelMode, preLaunch]);
  // Admin chrome: the creator moderates their room; the beta walkthrough
  // exercises the controls only for a viewer whose demo switch is on (an
  // admin), plain `next dev` without the flag for local work. A visual
  // affordance, NARROWED from the build flag and never widened by the
  // switch: PATCH /api/rooms/[roomKey]/messages re-checks access.admin.
  // Header ♥/◆ counters + the explosion flight targets (the ◆ counter
  // chip and the creator cluster — live-room parity).
  const [roomHearts, setRoomHearts] = useState(0);
  const [roomDiamonds, setRoomDiamonds] = useState(0);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const isAdmin =
    (viewerHandle != null && viewerHandle === creator.handle) ||
    (DEMO_MODE && demoOn) ||
    (!DEMO_MODE && process.env.NODE_ENV === "development");
  // Deterministic leaderboard model — ONE build shared by the dock panel
  // (wide desktop) and the centered-sheet fallback (narrow viewports /
  // provider-less benches), so both surfaces show the identical board.
  // holdersMint rides along so the panel swaps in REAL top holders when
  // the chain read succeeds (vision 2026-08-27); the seeded rows are the
  // fallback for a viewer whose demo switch is on.
  const leaderboardProps = useMemo(() => {
    const shortAddr = (s: string) =>
      s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
    const composeCall = {
      ticker,
      name,
      imageUrl,
      viewerHandle: viewerHandle ?? null,
    };
    if (!demoOn) {
      // Switch off: REAL data only. Holders arrive through holdersMint (no
      // seeded rows under them); no activity section — there is no trades
      // or calls feed for the room yet, so the panel skips it; the footer
      // only for a real creator wallet, with "—" for the share it holds
      // (no reader for it) and no fees figure.
      return {
        title: `${name} leaderboard`,
        subtitle: `top $${ticker} holders`,
        rows: [],
        holdersMint: mint,
        activity: undefined,
        composeCall,
        devWallet: devWallet
          ? {
              contractAddress: mint,
              address: shortAddr(devWallet),
              href: `https://solscan.io/account/${devWallet}`,
              holds: "—",
            }
          : undefined,
      };
    }
    // Deterministic top-holders board: the room cast + hand levels.
    const rnd = mulberry32(seedFrom(`holders-${mint}`));
    const rows = [creator.handle ? creator : null]
      .filter((x): x is typeof creator => x != null)
      .map((c) => ({
        handle: c.handle,
        displayName: `@${c.handle}`,
        avatarUrl: c.avatarUrl,
      }))
      .concat(
        PERSONAS.filter((per) => per.username !== creator.handle)
          // ~7 visible, the rest scroll (founder: full list scrollable).
          .slice(0, 11)
          .map((per) => ({
            handle: per.username,
            displayName: per.displayName,
            avatarUrl: per.avatarUrl,
          }))
      )
      .map((r, i) => {
        const pct =
          i === 0 ? 9 + rnd() * 6 : Math.max(0.4, (9 - i) * (0.6 + rnd() * 0.5));
        return {
          ...r,
          value: `${pct.toFixed(1)}%`,
          // Founder 2026-08-18: the actual amount held under the %, not
          // the word "held" (demo 1B-supply convention: pct × 10M).
          valueSub: formatCompact(pct * 10_000_000),
        };
      });
    // Dev-wallet footer: real creator wallet when the launch has one;
    // demo mints link Solscan at the token page. Fees-paid shows for the
    // creator viewing their own room (isAdmin covers the demo unlock).
    const walletRnd = mulberry32(seedFrom(`devwallet-${mint}`));
    // Seeded token activity: recent buys/sells + calls from the cast.
    const actRnd = mulberry32(seedFrom(`activity-${mint}`));
    const actCast = [creator.handle, ...PERSONAS.map((p) => p.username)]
      .filter(Boolean)
      .slice(0, 8);
    const buysSells: RoomActivityRow[] = Array.from({ length: 7 }, (_, i) => {
      const buy = actRnd() > 0.4;
      return {
        id: `bs-${i}`,
        kind: buy ? ("buy" as const) : ("sell" as const),
        handle: actCast[Math.floor(actRnd() * actCast.length)],
        headline: `${(2 + actRnd() * 60).toFixed(1)}K $${ticker} · $${Math.round(30 + actRnd() * 900)}`,
        time: `${Math.round(1 + i * 3 + actRnd() * 4)}m ago`,
      };
    });
    const calls: RoomActivityRow[] = Array.from({ length: 5 }, (_, i) => ({
      id: `call-${i}`,
      kind: "call" as const,
      handle: actCast[Math.floor(actRnd() * actCast.length)],
      headline: `called $${ticker} @ ${formatUsdCompact((marketCapUsd ?? 1_000_000) * (0.5 + actRnd() * 0.6))} MC`,
      time: `${Math.round(4 + i * 26 + actRnd() * 15)}m ago`,
    }));
    return {
      title: `${name} leaderboard`,
      subtitle: `top $${ticker} holders`,
      rows,
      holdersMint: mint,
      activity: { buysSells, calls },
      composeCall,
      devWallet: {
        contractAddress: mint,
        address: shortAddr(devWallet ?? mint),
        href: devWallet
          ? `https://solscan.io/account/${devWallet}`
          : `https://solscan.io/token/${mint}`,
        holds: `holds ${(2 + walletRnd() * 7).toFixed(1)}%`,
        feesPaid: isAdmin
          ? `$${Math.round(600 + walletRnd() * 2700)}`
          : undefined,
      },
    };
  }, [
    mint,
    name,
    ticker,
    imageUrl,
    viewerHandle,
    creator,
    marketCapUsd,
    devWallet,
    isAdmin,
    demoOn,
  ]);
  /* ⚠️ ONE BUILDER, TWO SEATS (founder 2026-10-16: the pre-launch board
     "must never fall back to the old leaderboard design when the dock
     shrinks or the viewport narrows"). The dock hosts it when there is a
     dock; the centered sheet hosts it when there is not. Both call this, so
     neither can drift onto RoomLeaderboardPanel — which is the OLD design
     and, just as importantly, carries the live-token extras: the
     buys/sells activity toggle, callouts, the dev-wallet footer and its
     Solscan link. None of those mean anything before a token trades, and
     the narrow-viewport sheet was the one path that still showed them. */
  const preLaunchFrame = (heightClass: string) =>
    preLaunch ? (
      <div
          className={cn(
            "relative flex min-h-0 flex-col gap-1.5 py-1.5",
            heightClass
          )}
          data-testid="dock-semi-prelaunch"
        >
          <div className="relative shrink-0">
            <SemiBannerHeader
              bannerUrl={null}
              bannerIsVideo={false}
              /* NAME ON THE BANNER'S BOTTOM EYELINE (founder 2026-10-16),
                 in the slot built for exactly this: bannerOverlay renders
                 INSIDE the banner box, over the media and UNDER the
                 controls, so the share and ✕ stay clickable above it.

                 The scrim is DockMarketSemiRedesign's recipe verbatim — a
                 bottom-up gradient — and it is what stops a bright banner
                 washing out white text. It is pointer-events-none so it
                 never eats a click meant for the banner.

                 left-[112px] clears the 96px avatar plus both gutters: the
                 avatar sits half-over this same edge, and the name must
                 start to its right rather than behind it. */
              bannerOverlay={
                <>
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[68%] bg-gradient-to-t from-[#151815]/95 via-[#151815]/45 to-transparent"
                  />
                  <span className="pointer-events-none absolute bottom-2 left-[117px] right-3 flex items-baseline gap-2">
                    <span className="truncate text-[17px] font-extrabold leading-tight tracking-[-0.01em] text-white">
                      {name}
                    </span>
                    <span className="shrink-0 text-[12.5px] font-extrabold text-ink-300">
                      ${ticker}
                    </span>
                  </span>
                </>
              }
              onShare={() => {
                if (preLaunch.sample) {
                  setError("Sample pre-launch — sharing opens with the real launch.");
                  return;
                }
                // A real campaign: the room's own link (the community's
                // public entry), copied — the same share every token gets.
                const url = `${window.location.origin}/c/${mint}`;
                void navigator.clipboard
                  ?.writeText(url)
                  .then(() => setError("Link copied."))
                  .catch(() => setError("Couldn't copy the link."));
              }}
              shareLabel={`Share #${preLaunch.tag}`}
              /* No ⤢: the same reading a pre-sale takes — there is no fully
                 expanded view of a pre-launch, so none renders. */
              onExpand={undefined}
              onClose={() => setPanelMode("chat")}
              isLive={false}
              liveLabel=""
              onLive={() => {}}
              avatar={
                <span className="block h-24 w-24 overflow-hidden rounded-2xl bg-black">
                  <CommunityArt
                    ticker={ticker}
                    motif={preLaunch.motif}
                    hue={preLaunch.hue}
                    imageUrl={imageUrl}
                    tag="hero"
                  />
                </span>
              }
              /* ⚠️ title AND meta ARE BOTH NULL (founder 2026-10-16).
                 The name and ticker live on the banner now, and the metrics
                 row under the creator was dropped — so these two rows have
                 nothing to carry. Passing null collapses them to zero height
                 (an element with no content gets no line box), which is why
                 the big graphic now sits against the header's own padding
                 rather than against an empty eye line.

                 The creator moved into `right`, because that is the slot
                 already pinned to this row's right edge beside the controls
                 — see semiShared's layout: avatar | title+meta | right. */
              /* CREATOR BESIDE THE TOKEN GRAPHIC, not pinned to the far
                 right (founder 2026-10-16: "too far right"). `title` is the
                 column immediately after the avatar — gap-3, 12px — so this
                 sits as close to the graphic as the name above it does,
                 while still sharing the controls' eye line: semiShared's
                 band is one flex row, avatar | title+meta | right.

                 The banner overlay's left is tuned to this column's x below,
                 so the name and the @handle stack flush rather than being
                 two different indents. */
              title={
                <>
                  {creator.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={creator.avatarUrl}
                      alt=""
                      aria-hidden
                      loading="lazy"
                      decoding="async"
                      className="h-8 w-8 shrink-0 rounded-[7px] bg-ink-900 object-cover"
                    />
                  ) : null}
                  <span className="truncate text-[13.5px] font-bold text-amber-300">
                    @{creator.handle}
                  </span>
                  {preLaunch.creatorBadges.length > 0 && (
                    <BadgeRow badges={preLaunch.creatorBadges} size={14} />
                  )}
                </>
              }
              meta={null}
              right={
                <>
                  {/* ⚠️ THE POINTS BREAKDOWN LIVES HERE NOW (founder
                      2026-10-16), left of the bell and wearing its exact
                      chrome — h-7 w-7, SEMI_TOGGLE_OFF — so the two read as
                      one set of controls rather than a control and a
                      decoration.

                      group-hover opens it, and focus-within keeps it
                      reachable without a pointer. It is a <span> wrapper, not
                      a nested button: a button inside a button is invalid and
                      would also swallow the bell's own click target. */}
                  <span className="group/info relative inline-flex">
                    <button
                      type="button"
                      aria-label="How points are counted"
                      className={cn(
                        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors",
                        SEMI_TOGGLE_OFF
                      )}
                    >
                      <Info size={14} />
                    </button>
                    <span
                      role="tooltip"
                      className="pointer-events-none absolute right-0 top-9 z-30 w-[232px] rounded-xl border border-[#232723] bg-[#151815] p-2.5 text-left opacity-0 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] transition-opacity group-hover/info:opacity-100 group-focus-within/info:opacity-100"
                    >
                      <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
                        How points are counted
                      </span>
                      <span className="mt-1.5 grid gap-1">
                        {[
                          ["Posts", GRIND_WEIGHTS.post],
                          ["Comments", GRIND_WEIGHTS.reply],
                          ["Views", GRIND_WEIGHTS.view],
                          ["Likes", GRIND_WEIGHTS.like],
                        ].map(([label, w]) => (
                          <span
                            key={String(label)}
                            className="flex items-baseline justify-between gap-3 text-[11.5px]"
                          >
                            <span className="text-[#c7cec7]">{label}</span>
                            <span className="tabular-nums font-bold text-white">
                              ×{w}
                            </span>
                          </span>
                        ))}
                      </span>
                      <span className="mt-2 block border-t border-[#232723] pt-2 text-[10.5px] leading-snug text-[#6f776f]">
                        Volume tiers are log-compressed — ten times the views
                        earns a little more, not ten times more. A post tagging
                        more than one project splits its points evenly.
                      </span>
                    </span>
                  </span>
                  {/* Bell LEFT of Follow — the token modal's round-33
                      pairing, same component, same order. */}
                  <SemiReminderBell
                    remind={plRemind}
                    onToggle={() => setPlRemind((v) => !v)}
                    subject={`@${creator.handle}`}
                    testid="dock-semi-prelaunch-bell"
                  />
                <DockFollowSubscribeButton
                  creator={{
                    wallet: "",
                    handle: creator.handle,
                    displayName: creator.handle,
                    avatarUrl: creator.avatarUrl,
                    bannerUrl: null,
                    followers: 0,
                    following: 0,
                  }}
                  probe={null}
                  following={plFollowing}
                  onFollowingChange={setPlFollowing}
                  showToast={(n) => setError(typeof n === "string" ? n : null)}
                />
                </>
              }
            />
          </div>

          {/* Bio under the header BLOCK — SemiBannerHeader has no blurb slot
              (the live token header puts its description in a drawer), and
              adding one to a locked component five surfaces mount, to carry
              one line, is the worse trade. px-2 matches the header's own
              gutter so the line sits flush under it. */}
          {preLaunch.bio ? (
            /* ⚠️ FIXED HEIGHT, NOT min-h (founder 2026-10-16: "don't let the
               truncation or the icon shift the layout or spacing below it").
               h-[2.6em] is exactly two lines at this leading, so a one-line
               bio, a three-line bio and no bio at all all occupy the same
               band and the board below never moves.

               The magnifier is ABSOLUTELY positioned for the same reason —
               an inline icon would re-flow the clamp and could push a third
               line into existence. The gradient beside it fades to
               rgb(21,24,21), which is what the dock panel actually paints
               behind this (measured, not assumed), so the clamped text runs
               under it cleanly instead of colliding with the glyph. */
            /* ⚠️ THE TYPE SCALE LIVES ON THE WRAPPER, not just the <p>.
               `em` resolves against the element's OWN font-size, so h-[2.6em]
               on an unstyled div measured against the inherited 16px and
               reserved 42px for 30px of text — 12px of dead space under a
               bio that is supposed to sit flush. Declaring the size here
               makes 2.6em mean exactly two of ITS lines, and the <p>
               inherits it. */
            <div className="group/bio relative mt-[1.3em] h-[2.6em] shrink-0 px-2 text-[11.5px] leading-[1.3]">
              <p className="line-clamp-2 text-ink-400">
                {preLaunch.bio}
              </p>
              <span className="pointer-events-none absolute bottom-0 right-2 flex h-[1.3em] items-center">
                <span className="h-full w-7 bg-gradient-to-r from-transparent to-[#151815]" />
                <span className="flex h-full items-center bg-[#151815] pl-0.5">
                  <button
                    type="button"
                    aria-label="Read the full bio"
                    className="pointer-events-auto grid h-[1.15em] w-[1.15em] place-items-center rounded text-green-400 transition-colors hover:text-green-300"
                  >
                    <Search size={11} strokeWidth={2.75} />
                  </button>
                </span>
              </span>

              {/* The full bio. Opens below, over the board — the board
                  scrolls and this is transient, where covering the header
                  would hide the identity you are reading about. */}
              <span
                role="tooltip"
                className="pointer-events-none absolute right-2 top-[2.9em] z-30 w-[260px] rounded-xl border border-[#232723] bg-[#151815] p-2.5 text-[11.5px] leading-snug text-[#c7cec7] opacity-0 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] transition-opacity group-focus-within/bio:opacity-100 group-hover/bio:opacity-100"
              >
                {preLaunch.bio}
              </span>
            </div>
          ) : null}

          {/* Everything else — the leaderboard — below the header block, in
              the frame's scrolling remainder, exactly where the trading
              modal puts its tab strip and lists. */}
          {/* The board owns its own scrolling now, so this just hands it the
              remaining height. pb-2 is the cushion at the bottom. */}
          <div className="min-h-0 flex-1 px-2 pb-2">
            <GrindLeaderboard
              key={`grind-${mint}`}
              tag={preLaunch.tag}
              rows={preLaunch.board}
              totalPoints={preLaunch.totalPoints}
              participants={preLaunch.participants}
              cut={preLaunch.cut}
              /* How to take part, with the control (§3.5a). This frame is
                 the dock's and the sheet's, both outside the chat's gate —
                 the board, Connect X and the claim are never gated. */
              connectX={!preLaunch.sample}
              campaign={
                preLaunch.mode
                  ? { mint, mode: preLaunch.mode, viewerIsCreator: preLaunch.viewerIsCreator }
                  : undefined
              }
              claim={preLaunch.claim}
            />
          </div>
        </div>
    ) : null;

  useEffect(() => {
    // Same change as above: the trading panel docks for locked viewers too.
    if (!canDock) return;
    if (panelMode === "chat") {
      // Clear the CONTENT only — the station stays open on its module
      // stack (founder 2026-08-18: ✕ ≠ close the dock).
      setDockOverride(null);
      return;
    }
    if (panelMode === "leaderboard") {
      /* ⚠️ PRE-LAUNCH OWNS THIS SLOT, not the chart slot (founder
         2026-10-16). A pre-launch token has no chart, so the airdrop board
         is its LEADERBOARD — it was living in the chart branch only because
         that was the slot the dock opened on. Now the toggle reads honestly:
         leaderboard shows the board, and the chart option does not exist
         until the token is live, at which point this fork stops matching and
         the room reverts to RoomLeaderboardPanel + the trading modal with no
         further change. */
      if (preLaunch) {
        setDockExtended(true);
        setDockOverride(preLaunchFrame(DOCK_FRAME_H));
        return () => setDockOverride(null);
      }
      setDockExtended(true);
      setDockOverride(
        <RoomLeaderboardPanel
          key={`lb-${mint}`}
          {...leaderboardProps}
          onClose={() => setPanelMode("chat")}
        />
      );
      return () => setDockOverride(null);
    }
    // chart — demo-cohort mints resolve locally; REAL launch mints dock
    // the entry fetched above (vision 2026-08-27: the token belongs IN
    // the dock, not routed away). Resolve BEFORE extending the station:
    // while the fetch is in flight nothing is docked, and if it found no
    // launch, fall back to chat rather than pop the station open empty
    // (the original bug).
    const launch = hasDockChart
      ? demoFairLaunches(demoOn).find((l) => l.mint === mint)
      : null;
    const entry = launch
      ? terminalEntryFromLaunch(launch, demoOn, "new")
      : realChart?.mint === mint
        ? realChart.entry
        : undefined;
    if (entry === undefined) return; // fetch in flight — dock untouched
    if (entry === null) {
      setDockOverride(null);
      setPanelMode("chat");
      return;
    }
    setDockExtended(true);
    setDockOverride(
      <DockTokenSemiView
        key={mint}
        token={entryToTv2Token(entry)}
        onExpand={() =>
          router.push(`/launchpad?tab=dex&v2=${mint}`, { scroll: false })
        }
        onClose={() => setPanelMode("chat")}
      />
    );
    return () => setDockOverride(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, canDock, mint, panelMode, leaderboardProps, hasDockChart, realChart, demoOn]);
  const [members, setMemberCount] = useState(memberCount);
  /** When what the header count shows was last decided, on pageClock() (the
   *  clock every room page's askedAt is read on): the moment of the page's
   *  own move (a join / leave answer, the owner's own Kick / Ban answer, a
   *  removal), or the askedAt of the room page it came from. A room page's
   *  count lands only if it was ASKED later than this (roomCount). */
  const countAtRef = useRef(-Infinity);
  /** Every move of the header count but a room page's own landing. */
  function setMembers(next: number | ((m: number) => number)) {
    countAtRef.current = pageClock();
    setMemberCount(next);
  }
  // The header's Follow⇄Subscribe button owns one follow truth, lifted here
  // the same way DockTokenSemiView lifts it (its round-18 note).
  const [plFollowing, setPlFollowing] = useState(false);
  // Alerts bell — the header's own control, same state shape the token
  // modal's bell uses.
  const [plRemind, setPlRemind] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** A join the server refused with 403, in words: a ban from this room's
   *  owner (403 BANNED — rejoining cannot lift it) or the token gate. */
  const joinRefusal = (code: unknown) =>
    code === "BANNED"
      ? "You've been banned from this community's chat."
      : `You no longer hold enough $${ticker} to join.`;

  /** The room says the viewer's membership is gone (the owner kicked or
   *  banned them — ChatRoom's onMembershipLost). The server already removed
   *  the row and its count; the page follows, so the join gate comes back. */
  function membershipLost() {
    if (!isMember) return;
    setIsMember(false);
    setMembers((m) => Math.max(0, m - 1));
    // Forget the remembered join too, or the next mount would read this
    // device's flag and show the room as joined again.
    try {
      window.localStorage.removeItem(`sigma:community-joined:${mint}`);
    } catch {
      /* localStorage unavailable */
    }
  }

  /** The owner's own Kick / Ban in the room took a member out (ChatRoom's
   *  onUserModerated: the PATCH answered ok with removedMember — the server
   *  already took its -1 off Community.memberCount in the same transaction,
   *  and answered the count that left: `count`). The header shows that
   *  count at once — ABSOLUTE, the server's number, so a join or leave since
   *  the owner's last poll is counted too, never a -1 on a count up to one
   *  poll old — never below 0. Only an older server's answer, which carries
   *  no count, takes one off what the header shows. Stamped (setMembers)
   *  either way, so a room page asked before the answer never lands over
   *  it, and the room told no page's count while the PATCH was out
   *  (ChatRoom's onRoomMeta); the next page is the server's number. Warn and
   *  Unban move nobody, and nothing here moves on a guess. */
  function userModerated(action: "warn" | "kick" | "ban" | "unban", removedMember: boolean, count?: number) {
    if ((action === "kick" || action === "ban") && removedMember) {
      setMembers(count !== undefined ? Math.max(0, count) : (m) => Math.max(0, m - 1));
    }
  }

  /** EVERY READER'S header count, from the server (founder 2026-10-21:
   *  other viewers' counts follow a Kick / Ban, for investor demos): every
   *  viewer the room lets read. The room's every served page carries
   *  Community.memberCount (ChatRoom's onRoomMeta — the rooms GET reads it
   *  on each request, for every viewer it lets read, member or not), so the
   *  header follows joins, leaves, Kicks and Bans within one 6-second poll,
   *  with no push channel. Signed-out viewers, gated non-holders and banned
   *  viewers are served no page, so they keep the page-load count. It is
   *  ABSOLUTE, and nothing here ever moves the count on a notice's word.
   *  Ordered, so a stale read never lands over a newer value: a page lands
   *  only if it was asked AFTER what the header shows was decided
   *  (countAtRef) — a page asked before a join / leave answer, the owner's
   *  own Kick / Ban answer, a removal or a page asked later may not count
   *  what that one counted, and is dropped — and never while a join / leave
   *  is out (busy: its answer is the server's word on it). */
  function roomCount(meta: { memberCount: number; askedAt: number }) {
    if (busy || !(meta.askedAt > countAtRef.current)) return;
    countAtRef.current = meta.askedAt;
    setMemberCount(Math.max(0, meta.memberCount));
  }

  /** Join for the chat gate — resolves true when membership took. Demo
   *  rooms join locally (no Community row exists to POST against; the old
   *  honest-error would dead-end the founder's join-to-chat flow). */
  async function join(): Promise<boolean> {
    if (busy) return false;
    if (isMember) return true;
    if (demo) {
      setIsMember(true);
      setMembers((m) => m + 1);
      try {
        window.localStorage.setItem(`sigma:community-joined:${mint}`, "1");
      } catch {
        /* private mode */
      }
      return true;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/communities/${encodeURIComponent(mint)}/join`,
        { method: "POST" }
      );
      if (!res.ok) {
        const code = res.status === 403
          ? ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error
          : undefined;
        setError(res.status === 403 ? joinRefusal(code) : "Couldn't join. Try again.");
        // A gate miss re-reads the page's holding; a ban changes nothing there.
        if (res.status === 403 && code !== "BANNED") router.refresh();
        return false;
      }
      const data = await res.json();
      setIsMember(!!data.joined);
      if (typeof data.memberCount === "number") setMembers(data.memberCount);
      if (data.joined) {
        try {
          window.localStorage.setItem(`sigma:community-joined:${mint}`, "1");
        } catch {
          /* private mode */
        }
      }
      return !!data.joined;
    } catch {
      setError("Couldn't join. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Leave (gate-wall lapsed-member link) — optimistic with rollback.
  async function toggleMembership() {
    if (busy) return;
    if (demo) {
      setError("Sample community — join is available on real launches.");
      return;
    }
    setBusy(true);
    setError(null);
    const joining = !isMember;
    setIsMember(joining);
    setMembers((m) => Math.max(0, m + (joining ? 1 : -1)));
    const rollback = () => {
      setIsMember(!joining);
      setMembers((m) => Math.max(0, m + (joining ? -1 : 1)));
    };
    try {
      const res = await fetch(
        `/api/communities/${encodeURIComponent(mint)}/join`,
        { method: joining ? "POST" : "DELETE" }
      );
      if (!res.ok) {
        rollback();
        const code = res.status === 403
          ? ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error
          : undefined;
        setError(
          res.status === 403
            ? joinRefusal(code)
            : "Couldn't update membership. Try again."
        );
        router.refresh();
        return;
      }
      const data = await res.json();
      setIsMember(!!data.joined);
      if (typeof data.memberCount === "number") setMembers(data.memberCount);
    } catch {
      rollback();
      setError("Couldn't update membership. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // ── Pin to Profile (the room's + menu) ──
  // The same fact as the profile's ＋ picker: this community among the
  // viewer's pinned communities (PUT /api/me/communities, the single writer).
  // The room sends a CHANGE — { add } / { remove } — never a whole list
  // rebuilt from what it read when it loaded: the server applies it to the
  // set committed right now (under a per-user lock), refuses a one-tap add
  // onto a full set (409 CAP_REACHED), and answers the pins it read back,
  // so a pin made in another tab or on the profile is never overwritten.
  // Offered only to a signed-in MEMBER of a real community — the server
  // refuses anyone else — and only once the GET says pins persist here AND
  // lists this community among the viewer's pinnable ones (its network-
  // filtered, non-FAILED `options`), so the item never appears where it
  // cannot save.
  const canPin = !demo && !!viewerHandle && isMember;
  const [profilePins, setProfilePins] = useState<{
    pinned: string[];
    max: number;
    /** This community is among the GET's pinnable `options`. */
    pinnable: boolean;
  } | null>(null);
  const pinSaving = useRef(false);
  useEffect(() => {
    if (!canPin) return;
    let cancelled = false;
    fetch("/api/me/communities", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          d: {
            options?: { mint: string }[];
            pinned?: string[];
            max?: number;
            provisioned?: boolean;
          } | null
        ) => {
          if (cancelled || !d?.provisioned) return;
          setProfilePins({
            pinned: d.pinned ?? [],
            max: d.max ?? MAX_PINNED_COMMUNITIES,
            pinnable: (d.options ?? []).some((o) => o.mint === mint),
          });
        }
      )
      .catch(() => {
        /* no item — nothing to toggle against */
      });
    return () => {
      cancelled = true;
    };
  }, [canPin, mint]);

  async function toggleProfilePin() {
    if (!canPin || !profilePins?.pinnable || pinSaving.current) return;
    // What the viewer asked for, from what the item showed. The server
    // decides against the committed set — no cap check or list built from
    // this snapshot, which another tab may have outdated.
    const wantPinned = !profilePins.pinned.includes(mint);
    pinSaving.current = true;
    try {
      const res = await fetch("/api/me/communities", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(wantPinned ? { add: mint } : { remove: mint }),
      });
      const data = await res.json().catch(() => null);
      const serverPins: string[] | null = Array.isArray(data?.pinned)
        ? data.pinned
        : null;
      const serverMax =
        typeof data?.max === "number" ? data.max : profilePins.max;
      if (!res.ok) {
        if (data?.error === "NOT_PROVISIONED") {
          // Nowhere to save — the item goes rather than failing again.
          setProfilePins(null);
          flashItemToast("Pinning to your profile isn't available yet");
          return;
        }
        if (data?.error === "CAP_REACHED") {
          // A one-tap menu never evicts another pin to make room — the
          // viewer picks which one goes, from their profile. The 409 carries
          // the set as it stands, so the item catches up with it.
          if (serverPins) {
            setProfilePins((cur) =>
              cur ? { ...cur, pinned: serverPins, max: serverMax } : cur
            );
          }
          flashItemToast(
            typeof data?.message === "string"
              ? data.message
              : `You can pin up to ${pinCapWord(serverMax)} communities — unpin one from your profile first`
          );
          return;
        }
        flashItemToast(
          data?.error === "NOT_A_MEMBER"
            ? "Join the community to pin it to your profile"
            : "Couldn't update your profile. Try again."
        );
        return;
      }
      if (!serverPins) {
        // An ok without the read-back set cannot vouch for the change.
        flashItemToast("Couldn't confirm your profile update. Try again.");
        return;
      }
      setProfilePins((cur) =>
        cur ? { ...cur, pinned: serverPins, max: serverMax } : cur
      );
      // The toast reports what the server read back, not what was asked.
      const nowPinned = serverPins.includes(mint);
      flashItemToast(
        nowPinned === wantPinned
          ? nowPinned
            ? `$${ticker} pinned to your profile`
            : `$${ticker} removed from your profile`
          : "Couldn't update your profile. Try again."
      );
    } catch {
      flashItemToast("Couldn't reach the server. Try again.");
    } finally {
      pinSaving.current = false;
    }
  }

  const hasThreshold = minHoldRaw !== "0";
  const requirement = hasThreshold
    ? `Hold ≥ ${formatTokenAmount(minHoldRaw)} $${ticker}`
    : `Hold any amount of $${ticker}`;
  const short = (s: string) =>
    s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;

  // ── Non-holder → token-gate wall (unchanged — the gate IS the product). ──
  /* ⚠️ THE GATE WALL IS GONE (founder 2026-10-16). A locked viewer used to
     get a dead-end card here — lock glyph, "This community is token-gated",
     no room, no trading panel. Now they get the ROOM: the chat renders
     blurred and un-joinable beside the docked buy panel, with a disclaimer
     saying what unlocks it. Seeing that a conversation exists, and being one
     purchase away from it, is the point.

     WHAT MAKES THIS SAFE IS THE SERVER, NOT THE BLUR.
     /api/rooms/[roomKey]/messages gates `c-<mint>` reads on "joined OR
     gate-pass" and answers 403 otherwise; the chat store treats that 403
     exactly like "no backend" and falls back to its client-side SEEDED
     history. So a locked viewer never receives a real message — what blurs
     is procedurally generated filler. Relax that route and this blur stops
     being a teaser and becomes a leak. See the gateLock note in ChatRoom. */

  // ── Holder → the full-screen room. ──
  const up = change24hPct >= 0;
  // Seeded cast: the creator speaks first (welcome post), then a slice of
  // the canonical personas as fellow holders.
  const cast: ChatAuthorVM[] = [
    {
      handle: creator.handle || "creator",
      displayName: creator.handle ? `@${creator.handle}` : "Creator",
      avatarUrl: creator.avatarUrl,
    },
    // The creator may BE one of the canonical personas — filter them out
    // so one person never speaks under two identities (review 2026-08-18).
    ...PERSONAS.filter((p) => p.username !== creator.handle)
      .slice(0, 5)
      .map((p) => ({
        handle: p.username,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
      })),
  ];

  return (
    // The Messages shell's full-height recipe — the room owns the viewport
    // under the 60px shell bar (mobile subtracts its own chrome).
    <div className="-mx-4 flex h-[calc(100dvh-4rem)] flex-col overflow-hidden pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:-mb-6 lg:-mt-4 lg:h-[calc(100vh-60px)] lg:pb-0">
      {/* ── Room header — creator identity + token graphic/metrics. ── */}
      {/* lg:pr-12 clears the fixed Max orb (top-[60px] right-3) that
          floats over this band on desktop. */}
      <header className="mx-3 mt-2 flex h-[60px] shrink-0 items-center gap-3 rounded-2xl border border-ink-700/70 bg-ink-900/85 px-3 backdrop-blur-md lg:pr-12">
        <Link
          href="/communities"
          aria-label="All communities"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <ArrowLeft size={17} />
        </Link>

        {/* LEFT — token identity + metrics (founder 2026-08-18: MC/Δ
            moved to this side). */}
        <span className="hidden h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-ink-900 text-ink-400 ring-1 ring-ink-700 sm:inline-flex">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
          ) : (
            <Users size={16} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[14.5px] font-bold text-white">
              {name}
            </span>
            <span className="shrink-0 text-[11.5px] font-extrabold tabular-nums text-ink-400">
              ${ticker}
            </span>
          </div>
          <div className="mt-px flex min-w-0 items-center gap-2 text-[11.5px] tabular-nums text-ink-400">
            <span className="shrink-0 font-extrabold text-white">
              {formatUsdCompact(marketCapUsd)}
              <span className="ml-0.5 text-[9px] font-semibold text-ink-500">
                MC
              </span>
            </span>
            <span
              className={cn(
                "shrink-0 font-semibold",
                up ? "text-green-400" : "text-rose-400"
              )}
            >
              {up ? "+" : ""}
              {change24hPct.toFixed(1)}%
            </span>
            <span className="text-ink-600">·</span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Users size={11} /> {formatCount(members)}
            </span>
            {/* The lock follows Community.gated, not the threshold: "any
                holder" (minHoldRaw 0) IS a gate — hold at least one base
                unit — and showing no lock for it told a non-holder the room
                was open. Only the explicit "No gate" state drops it. */}
            {gated && (
              <span
                className="inline-flex shrink-0 items-center"
                role="img"
                aria-label={requirement}
                title={`${requirement} · ${gateMint}`}
              >
                <Lock size={10} className="text-yellow-300/80" />
              </span>
            )}
          </div>
        </div>

        {/* Heart/diamond counter — the room's engagement totals; the ◆
            chip is the explosion's flight target. */}
        <span
          ref={diamondRef}
          className="hidden shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900/70 px-2 py-1 sm:inline-flex"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-rose-300">
            ♥ {formatCount(roomHearts)}
          </span>
          <span className="text-ink-700">·</span>
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300">
            <Diamond size={11} strokeWidth={2.5} /> {formatCount(roomDiamonds)}
          </span>
        </span>

        {/* RIGHT — the creator: @handle + name + square-rounded avatar,
            wrapped in the platform profile hover bubble (Follow inside). */}
        {creator.handle && (
          <CreatorProfileHoverBubble
            creator={creator}
            className="shrink-0"
          >
            <span ref={creatorRef} className="flex items-center gap-2.5">
              <span className="hidden text-right sm:block">
                <span className="block max-w-[140px] truncate text-[12.5px] font-bold leading-tight text-white">
                  {creator.handle}
                </span>
                <span className="block max-w-[140px] truncate text-[11px] font-semibold leading-tight text-blue-400">
                  @{creator.handle}
                </span>
              </span>
              <Avatar
                src={creator.avatarUrl}
                alt={creator.handle}
                size={36}
                className="shrink-0 !rounded-xl ring-1 ring-ink-700"
              />
            </span>
          </CreatorProfileHoverBubble>
        )}
      </header>

      {allocationClaim && !preLaunch ? (
        <ClaimAffordance
          ticker={allocationClaim.ticker}
          label={allocationClaim.label}
          curated={allocationClaim.curated}
          mint={allocationClaim.mint}
          founder={null}
          leafOnly
          frame={(node) => (
            <div
              className="mx-3 mt-2 shrink-0 rounded-2xl border border-green-400/40 bg-green-500/[0.07] px-3 py-2"
              data-testid="community-allocation-claim"
            >
              <div className="text-[11px] font-bold text-green-200">
                {allocationClaim.curated
                  ? `You have a slice of the ${allocationClaim.label} pre-launch allocation`
                  : `You earned a share of the ${allocationClaim.label} pre-launch allocation`}
              </div>
              {node}
            </div>
          )}
          // The founder's slices are on chain but not yet recorded: shown to
          // every connected visitor, so this frame says nothing about "you"
          // (verify-community-gate §7a) — only which allocation it is.
          notRecordedFrame={(node) => (
            <div className="mx-3 mt-2 shrink-0 rounded-2xl border border-ink-700/70 bg-ink-900/40 px-3 py-2">
              <div className="text-[11px] font-bold text-ink-200">{`The ${allocationClaim.label} pre-launch allocation`}</div>
              {node}
            </div>
          )}
        />
      ) : null}

      {error && (
        <div
          role="alert"
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[12.5px] text-amber-200"
        >
          {error}
        </div>
      )}

      {!chatEnabled ? (
        <NoChatPanel
          name={name}
          ticker={ticker}
          mint={mint}
          /* The same dispatch the room's Chart / Leaderboard tabs use: docks
             where a dock exists, routes to the token page (or opens the
             centered board sheet) where it does not — never a dead button.
             Re-extending first covers the one case selectPanel cannot: the
             view is already docked but the viewer retracted the station, so
             the mode does not change and nothing would re-open it. */
          onOpen={() => {
            if (canDock) setDockExtended(true);
            selectPanel(preLaunch ? "leaderboard" : "chart");
          }}
          openLabel={preLaunch ? "Open the leaderboard" : "Open the trading view"}
          /* A REAL pre-launch trades too (§3.5a): with no chat there is no
             tab strip to switch on, so the panel offers both views. */
          secondary={
            preLaunch?.trades
              ? {
                  label: "Open the trading view",
                  onOpen: () => {
                    if (canDock) setDockExtended(true);
                    selectPanel("chart");
                  },
                }
              : undefined
          }
        />
      ) : (
      <ChatRoom
        roomKey={`c-${mint}`}
        roomName={name}
        cast={cast}
        /* A synthesized mint (`demo`) has no Community row, by design: its
           room is the local layer at once, never a GET to wait on. */
        backendless={demo}
        viewerHandle={viewerHandle ?? null}
        joinGate={{ joined: isMember, busy, onJoin: join }}
        onMembershipLost={membershipLost}
        onUserModerated={(action, _target, removedMember, count) => userModerated(action, removedMember, count)}
        onRoomMeta={(meta) => roomCount(meta)}
        /* The grind window, ticking on the header's own eye line left of the
           + — whatever the creator picked when they bolted the marketing
           mechanic on (24h at the short end, 21d at the long one). */
        headerLead={
          preLaunch ? (
            <GrindCountdown
              closesAt={preLaunch.closesAt}
              windowLabel={preLaunch.windowLabel}
            />
          ) : undefined
        }
        /* Locked → blurred + un-joinable + the disclaimer. Unlocked → null,
           so the chat is merely grayed until they join: readable, just not
           typeable. The two states the founder asked for, one prop apart. */
        gateLock={allowed ? null : { ticker }}
        isAdmin={isAdmin}
        /* An ungated community's room is readable by any signed-in user, so
           its pinned messages may be forwarded / quoted; a gated one shares
           the room link alone (ChatRoom's openRead). */
        openRead={!gated}
        panelTabs={{
          // Live on every surface — selectPanel decides dock vs the
          // route-away / centered-sheet fallbacks (dead tabs were the bug).
          /* No chart tab for the FIXTURE pre-launch — a toggle to a view
             that cannot exist is a dead control. A real campaign trades
             while it farms (§3.5a), so it keeps both. */
          options:
            preLaunch && !preLaunch.trades ? ["leaderboard"] : ["chart", "leaderboard"],
          active: panelMode,
          onSelect: selectPanel,
        }}
        onViewProfile={() => router.push(`/c/${mint}/profile`)}
        profilePin={
          canPin && profilePins && profilePins.pinnable
            ? {
                pinned: profilePins.pinned.includes(mint),
                onToggle: toggleProfilePin,
              }
            : undefined
        }
        engagementTargets={{ diamondRef, creatorRef }}
        onEngagement={(h, d) => {
          setRoomHearts(h);
          setRoomDiamonds(d);
        }}
        livePin={
          creatorLive && creator.handle
            ? {
                label: `@${creator.handle} is live — $${ticker} space`,
                // A seeded count only on the DEMO pin. A real space shows no
                // number rather than an invented one: this page has no
                // LiveKit participant count to give it.
                listeners: creatorStreamId
                  ? undefined
                  : 140 + Math.floor(mulberry32(seedFrom(`live-${mint}`))() * 1080),
                // The app-wide v2 live room. A real creator's pin opens THEIR
                // stream, with host identity in meta so the room recognises
                // the creator (it decides host chrome from meta alone). The
                // demo-cohort pin keeps the space-<handle> demo convention.
                onJoin: () =>
                  creatorStreamId
                    ? openRoom(creatorStreamId, {
                        surface: "dock",
                        meta: {
                          title: creatorStreamTitle ?? undefined,
                          hostUserId: creatorStreamHost?.id,
                          hostUsername:
                            creatorStreamHost?.username ?? creator.handle,
                          hostName:
                            creatorStreamHost?.displayName ??
                            creatorStreamHost?.username ??
                            creator.handle,
                          hostAvatarUrl:
                            creatorStreamHost?.avatarUrl ??
                            creator.avatarUrl ??
                            null,
                        },
                      })
                    : openRoom(`space-${creator.handle}`),
                // The REAL stream behind the pin — the ⋮ Repost / Quote /
                // React / Send via DM act on it. The demo-cohort pin (no
                // stream id, or a demo id) gets none of them.
                share:
                  creatorStreamId && !isDemoRoomId(creatorStreamId)
                    ? {
                        id: creatorStreamId,
                        title: creatorStreamTitle ?? `$${ticker} space`,
                        backgroundUrl: null,
                        host: {
                          username:
                            creatorStreamHost?.username ?? creator.handle,
                          avatarUrl:
                            creatorStreamHost?.avatarUrl ??
                            creator.avatarUrl ??
                            null,
                        },
                        token: { ticker, imageUrl },
                      }
                    : undefined,
              }
            : undefined
        }
      />
      )}

      {/* Leaderboard fallback — FratRoom's centered-sheet recipe: when
          the dock can't host the board (narrow viewport or a
          provider-less bench), the SAME panel renders centered so the
          tab is never a silent no-op. RoomLeaderboardPanel brings no
          card chrome of its own (the station supplies it in the dock),
          so the wrapper does. */}
      {panelMode === "leaderboard" && !canDock && (
        <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setPanelMode("chat")}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${name} leaderboard`}
            className="relative h-[min(88vh,640px)] w-full max-w-md overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/85 backdrop-blur-md"
          >
            {/* ⚠️ A PRE-LAUNCH KEEPS ITS OWN BOARD HERE TOO. This sheet was
                the one path that still fell back to RoomLeaderboardPanel
                when the dock could not host — and that panel is not just the
                old design, it carries the LIVE-TOKEN extras: the buys/sells
                activity toggle, callouts, the dev-wallet footer and its
                Solscan link. A token that has not traded has no buys, no
                sells and no dev wallet worth linking, so showing them on a
                narrow viewport was inventing a token's history. */}
            {preLaunch ? (
              preLaunchFrame("h-full")
            ) : (
              <RoomLeaderboardPanel
                key={`lb-sheet-${mint}`}
                {...leaderboardProps}
                onClose={() => setPanelMode("chat")}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The body of a community whose creator launched without a chat. Plain and
 *  honest: what is missing, why, and the two things that ARE here — the
 *  trading view and the community profile. No join control: membership is
 *  meaningless without a room to post in, and offering it would read as a
 *  door to a chat that does not exist. */
function NoChatPanel({
  name,
  ticker,
  mint,
  onOpen,
  openLabel,
  secondary,
}: {
  name: string;
  ticker: string;
  mint: string;
  onOpen: () => void;
  openLabel: string;
  /** A second view to open — a real pre-launch's trading view beside its
   *  board (2026-10-17). */
  secondary?: { label: string; onOpen: () => void };
}) {
  return (
    <div
      className="flex min-h-0 flex-1 items-center justify-center px-4 py-8"
      data-testid="community-no-chat"
    >
      <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/60 px-6 py-8 text-center">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/[0.04] text-ink-300 ring-1 ring-inset ring-white/10">
          <MessageCircleOff size={20} />
        </span>
        <h2 className="text-[15px] font-bold text-white">No community chat</h2>
        <p className="text-[13px] leading-snug text-ink-400">
          The creator launched {name} (${ticker}) without a community chat.
          The community page and the trading view are open to everyone.
        </p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex h-9 items-center rounded-xl bg-green-500 px-4 text-[13px] font-bold text-black transition hover:bg-green-400 active:scale-[0.98]"
          >
            {openLabel}
          </button>
          {secondary ? (
            <button
              type="button"
              onClick={secondary.onOpen}
              className="inline-flex h-9 items-center rounded-xl bg-ink-800 px-4 text-[13px] font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700"
            >
              {secondary.label}
            </button>
          ) : null}
          <Link
            href={`/c/${mint}/profile`}
            className="inline-flex h-9 items-center rounded-xl bg-ink-800 px-4 text-[13px] font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700"
          >
            Community profile
          </Link>
        </div>
      </div>
    </div>
  );
}
