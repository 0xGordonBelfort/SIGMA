"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Diamond, Loader2, Lock, Plus, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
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
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { demoFairLaunches } from "@/lib/launchpad/demoLaunches";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { useEffect } from "react";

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
  marketCapUsd,
  change24hPct,
  demo = false,
}: {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  gateMint: string;
  minHoldRaw: string;
  memberCount: number;
  allowed: boolean;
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
  marketCapUsd: number | null;
  change24hPct: number;
  /** This page was synthesized from the demo cohort (see the DEMO FALLBACK
   *  in /c/[mint]) — there is no Community row behind `mint`, so the
   *  join/leave endpoint would 404 on every click. Same shape as BagWork's
   *  `bounty.demo` guard: say so instead of failing. */
  demo?: boolean;
}) {
  const router = useRouter();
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
  // Only when the mint resolves through the terminal registry (the beta
  // cohort); the ✕ hands the dock back to its module stack.
  const { setDockExtended, setDockOverride } = useDockUx();
  const wideDesktop = useWideDesktop();
  const { openRoom } = useLiveRoom();
  // Chat / Chart / Leaderboard (founder 2026-08-18) — Chart is the room
  // default (the station opens on the token's chart), Leaderboard swaps
  // the dock to the community's holder board, Chat retracts the station.
  const [panelMode, setPanelMode] = useState<RoomPanelMode>("chart");
  // Admin chrome: the creator moderates their room; demo/dev lets the
  // beta walkthrough exercise the controls.
  // Header ♥/◆ counters + the explosion flight targets (the ◆ counter
  // chip and the creator cluster — live-room parity).
  const [roomHearts, setRoomHearts] = useState(0);
  const [roomDiamonds, setRoomDiamonds] = useState(0);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const isAdmin =
    (viewerHandle != null && viewerHandle === creator.handle) ||
    process.env.NEXT_PUBLIC_DEMO_MODE === "1" ||
    process.env.NODE_ENV === "development";
  useEffect(() => {
    if (!allowed || !wideDesktop) return;
    if (panelMode === "chat") {
      // Clear the CONTENT only — the station stays open on its module
      // stack (founder 2026-08-18: ✕ ≠ close the dock).
      setDockOverride(null);
      return;
    }
    setDockExtended(true);
    if (panelMode === "leaderboard") {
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
      const short = (s: string) =>
        s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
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
      setDockOverride(
        <RoomLeaderboardPanel
          key={`lb-${mint}`}
          title={`${name} leaderboard`}
          subtitle={`top $${ticker} holders`}
          rows={rows}
          onClose={() => setPanelMode("chat")}
          activity={{ buysSells, calls }}
          composeCall={{
            ticker,
            name,
            imageUrl,
            viewerHandle: viewerHandle ?? null,
          }}
          devWallet={{
            contractAddress: mint,
            address: short(devWallet ?? mint),
            href: devWallet
              ? `https://solscan.io/account/${devWallet}`
              : `https://solscan.io/token/${mint}`,
            holds: `holds ${(2 + walletRnd() * 7).toFixed(1)}%`,
            feesPaid: isAdmin
              ? `$${Math.round(600 + walletRnd() * 2700)}`
              : undefined,
          }}
        />
      );
      return () => setDockOverride(null);
    }
    // chart
    const launch = demoFairLaunches().find((l) => l.mint === mint);
    if (!launch) {
      setDockOverride(null);
      return;
    }
    const entry = terminalEntryFromLaunch(launch, "new");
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
  }, [allowed, wideDesktop, mint, panelMode]);
  const [members, setMembers] = useState(memberCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        setError(
          res.status === 403
            ? `You no longer hold enough $${ticker} to join.`
            : "Couldn't join. Try again."
        );
        if (res.status === 403) router.refresh();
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
        setError(
          res.status === 403
            ? `You no longer hold enough $${ticker} to join.`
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

  const hasThreshold = minHoldRaw !== "0";
  const requirement = hasThreshold
    ? `Hold ≥ ${formatTokenAmount(minHoldRaw)} $${ticker}`
    : `Hold any amount of $${ticker}`;
  const short = (s: string) =>
    s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;

  // ── Non-holder → token-gate wall (unchanged — the gate IS the product). ──
  if (!allowed) {
    return (
      <div className="mx-auto max-w-[1600px]">
        <Link
          href="/communities"
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-400 transition hover:text-white"
        >
          <ArrowLeft size={16} /> All communities
        </Link>
        <div className="mb-6 flex items-center gap-3">
          <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-ink-900 text-ink-400 ring-1 ring-inset ring-white/10">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : (
              <Users size={22} />
            )}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-extrabold leading-tight text-white">
              {name} <span className="font-semibold text-ink-400">${ticker}</span>
            </h1>
            <p className="text-sm text-ink-400">
              Community · {members.toLocaleString()} member
              {members === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        <Card className="mx-auto max-w-md p-8 text-center">
          <span className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-900 text-ink-300 ring-1 ring-inset ring-white/10">
            <Lock size={22} />
          </span>
          <h2 className="mb-1 text-lg font-bold text-white">
            This community is token-gated
          </h2>
          <p className="mx-auto mb-5 max-w-sm text-sm text-ink-400">
            {hasWallet
              ? `You don’t hold enough $${ticker} to enter the ${name} community yet.`
              : `Connect a wallet that holds $${ticker} to enter the ${name} community.`}
          </p>
          <dl className="space-y-2.5 rounded-xl border border-ink-700 bg-ink-900/60 p-4 text-left text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-400">Required</dt>
              <dd className="font-semibold text-white">{requirement}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-400">Token address</dt>
              <dd className="font-mono text-ink-300" title={gateMint}>
                {short(gateMint)}
              </dd>
            </div>
            {hasWallet && (
              <div className="flex items-center justify-between gap-3 border-t border-ink-700/70 pt-2.5">
                <dt className="text-ink-400">You hold</dt>
                <dd className="font-semibold text-white">
                  {formatTokenAmount(balanceRaw)} ${ticker}
                </dd>
              </div>
            )}
          </dl>

          {isMember && (
            <button
              type="button"
              onClick={toggleMembership}
              disabled={busy}
              className="mt-4 text-sm font-semibold text-ink-400 underline-offset-2 transition hover:text-white hover:underline disabled:opacity-60"
            >
              {busy ? "Leaving…" : "You’re still a member — leave community"}
            </button>
          )}
        </Card>
        {error && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200"
          >
            {error}
          </div>
        )}
      </div>
    );
  }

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
        <span className="hidden h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-ink-900 text-ink-400 ring-1 ring-ink-700 sm:inline-flex">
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
            {hasThreshold && (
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

      {error && (
        <div
          role="alert"
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[12.5px] text-amber-200"
        >
          {error}
        </div>
      )}

      <ChatRoom
        roomKey={`c-${mint}`}
        roomName={name}
        cast={cast}
        viewerHandle={viewerHandle ?? null}
        joinGate={{ joined: isMember, busy, onJoin: join }}
        isAdmin={isAdmin}
        panelTabs={{
          options: ["chart", "leaderboard"],
          active: panelMode,
          onSelect: setPanelMode,
        }}
        engagementTargets={{ diamondRef, creatorRef }}
        onEngagement={(h, d) => {
          setRoomHearts(h);
          setRoomDiamonds(d);
        }}
        livePin={
          creatorLive && creator.handle
            ? {
                label: `@${creator.handle} is live — $${ticker} space`,
                // Demo-layer listener count (seeded per mint) until the
                // real streamId + LiveKit participant count is threaded.
                listeners:
                  140 + Math.floor(mulberry32(seedFrom(`live-${mint}`))() * 1080),
                // The app-wide v2 live room; the mock-room id convention
                // (space-<handle>) resolves the preview room until the
                // real streamId is threaded (LiveSpaceCard's rule).
                onJoin: () => openRoom(`space-${creator.handle}`),
              }
            : undefined
        }
      />
    </div>
  );
}
