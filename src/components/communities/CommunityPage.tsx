"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Loader2,
  Lock,
  Plus,
  Users,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { formatTokenAmount, formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import { ChatRoom } from "@/components/chat/ChatRoom";
import { PERSONAS } from "@/lib/mock-content";
import type { ChatAuthorVM } from "@/lib/chat/store";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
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
  // Founder 2026-08-18: entering an open community's room auto-opens the
  // Docking Station with the token's semi-expanded chart beside the chat.
  // Only when the mint resolves through the terminal registry (the beta
  // cohort); the ✕ hands the dock back to its module stack.
  const { setDockExtended, setDockOverride } = useDockUx();
  const wideDesktop = useWideDesktop();
  useEffect(() => {
    if (!allowed || !wideDesktop) return;
    const launch = demoFairLaunches().find((l) => l.mint === mint);
    if (!launch) return;
    const entry = terminalEntryFromLaunch(launch, "new");
    setDockExtended(true);
    setDockOverride(
      <DockTokenSemiView
        token={entryToTv2Token(entry)}
        onExpand={() =>
          router.push(`/launchpad?tab=dex&v2=${mint}`, { scroll: false })
        }
        onClose={() => setDockOverride(null)}
      />
    );
    return () => setDockOverride(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, wideDesktop, mint]);
  const [members, setMembers] = useState(memberCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Join / leave — optimistic, with rollback + a surfaced error on failure.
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

        {/* Creator pfp + name (the room's host). */}
        <Avatar
          src={creator.avatarUrl}
          alt={creator.handle || "Creator"}
          size={36}
          className="shrink-0 !rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[14.5px] font-bold text-white">
              {name}
            </span>
            <span className="shrink-0 text-[11.5px] font-extrabold tabular-nums text-ink-400">
              ${ticker}
            </span>
          </div>
          <div className="mt-px flex min-w-0 items-center gap-2 text-[11.5px] text-ink-400">
            <span className="truncate font-semibold">
              {creator.handle ? `@${creator.handle}` : "Creator unknown"}
            </span>
            <span className="text-ink-600">·</span>
            <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
              <Users size={11} /> {formatCount(members)}
            </span>
            {hasThreshold && (
              <span
                className="inline-flex min-w-0 shrink items-center gap-1"
                title={`${requirement} · ${gateMint}`}
              >
                <Lock size={10} className="shrink-0 text-yellow-300/80" />
                <span className="hidden truncate min-[500px]:inline">
                  {requirement}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Token graphic + metrics. */}
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="hidden h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-ink-900 text-ink-400 ring-1 ring-ink-700 sm:inline-flex">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : (
              <Users size={16} />
            )}
          </span>
          <span className="hidden text-right sm:block">
            <span className="block text-[13px] font-extrabold tabular-nums leading-tight text-white">
              {formatUsdCompact(marketCapUsd)}
              <span className="ml-1 text-[9px] font-semibold tracking-[0.04em] text-ink-500">
                MC
              </span>
            </span>
            <span
              className={cn(
                "block text-[10.5px] font-semibold tabular-nums leading-tight",
                up ? "text-green-400" : "text-rose-400"
              )}
            >
              {up ? "+" : ""}
              {change24hPct.toFixed(1)}%
            </span>
          </span>

          <button
            type="button"
            onClick={toggleMembership}
            disabled={busy}
            aria-pressed={isMember}
            aria-label={
              isMember
                ? "Joined — activate to leave the community"
                : "Join community"
            }
            className={cn(
              "group inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full px-3 text-[12px] font-bold transition active:scale-[0.98] disabled:opacity-60",
              isMember
                ? "bg-ink-800 text-white ring-1 ring-inset ring-white/10 hover:bg-ink-700"
                : "bg-green-500 text-black hover:bg-green-400"
            )}
          >
            {busy ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span className="sr-only">
                  {isMember ? "Leaving…" : "Joining…"}
                </span>
              </>
            ) : isMember ? (
              <>
                <Check
                  size={13}
                  className="group-hover:hidden group-focus-visible:hidden"
                />
                <span className="group-hover:hidden group-focus-visible:hidden">
                  Joined
                </span>
                <span className="hidden group-hover:inline group-focus-visible:inline">
                  Leave
                </span>
              </>
            ) : (
              <>
                <Plus size={13} /> Join
              </>
            )}
          </button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[12.5px] text-amber-200"
        >
          {error}
        </div>
      )}

      <ChatRoom roomKey={`c-${mint}`} roomName={name} cast={cast} />
    </div>
  );
}
