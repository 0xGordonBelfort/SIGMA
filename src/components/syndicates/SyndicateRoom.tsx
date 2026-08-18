"use client";

// SyndicateRoom — the full-screen Telegram-style chat room behind /s/[id]
// (founder vision 2026-08-18). Deliberately SIMPLER than the community
// room: just the syndicate's logo + name in the header (no token
// graphics, no creator profile), then the shared ChatRoom.
//
// ACCESS: only Syndicate members can enter. In the demo layer that means
// crews the viewer created in this browser (isLocal); the demo cohort
// opens under DEMO_MODE / next dev so the beta walkthrough can enter
// every room. Flag-off, a non-member hits the members-only wall — and the
// real room API must re-run the SAME membership check server-side.
//
// Syndicates resolve CLIENT-side (demo cohort + localStorage), so this
// component owns the lookup; the /s/[id] server page is a thin shell.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Lock, Swords, Users } from "lucide-react";
import { DEMO_MODE } from "@/lib/demoMode";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { ChatRoom, type RoomPanelMode } from "@/components/chat/ChatRoom";
import { RoomLeaderboardPanel } from "@/components/chat/RoomLeaderboardPanel";
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { mulberry32, seedFrom } from "@/lib/communities/demo";
import { formatPnlUsd } from "@/lib/syndicates/demo";
import { formatCount } from "@/lib/streams/format";
import {
  demoSyndicates,
  type SyndicateVM,
} from "@/lib/syndicates/demo";
import { loadLocalSyndicates } from "@/lib/syndicates/store";
import type { ChatAuthorVM } from "@/lib/chat/store";

const BACK_HREF = "/communities?tab=syndicates";

function useSyndicateDock(s: SyndicateVM | null) {
  const { setDockExtended, setDockOverride } = useDockUx();
  const wideDesktop = useWideDesktop();
  const [panelMode, setPanelMode] = useState<RoomPanelMode>("chat");
  useEffect(() => {
    if (!s || !wideDesktop) return;
    if (panelMode !== "leaderboard") {
      // Clear the CONTENT only — the station itself stays as the user
      // left it (founder 2026-08-18: ✕ ≠ close the dock).
      setDockOverride(null);
      return;
    }
    // Member PnL split — deterministic shares of the crew's combined 7d.
    const rnd = mulberry32(seedFrom(`split-${s.id}`));
    const weights = s.members.map(() => 0.5 + rnd());
    const total = weights.reduce((a, b) => a + b, 0);
    const rows = s.members
      .map((m, i) => ({
        handle: m.handle,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        share: (s.pnl7dUsd * weights[i]) / total,
      }))
      .sort((a, b) => b.share - a.share)
      .map((r) => ({
        handle: r.handle,
        displayName: r.displayName,
        avatarUrl: r.avatarUrl,
        value: formatPnlUsd(r.share),
        valueSub: "7d PnL",
      }));
    setDockExtended(true);
    setDockOverride(
      <RoomLeaderboardPanel
        key={`lb-${s.id}`}
        title={`${s.name} leaderboard`}
        subtitle="member 7-day PnL"
        rows={rows}
        onClose={() => setPanelMode("chat")}
      />
    );
    return () => setDockOverride(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.id, wideDesktop, panelMode]);
  return { panelMode, setPanelMode };
}

export function SyndicateRoom({
  id,
  fixture,
}: {
  id: string;
  /** Dev-only /s-preview override — same contract as the board's
   *  `syndicates` prop: lets the flag-off design bench resolve the demo
   *  cohort without touching NEXT_PUBLIC_DEMO_MODE. */
  fixture?: SyndicateVM[];
}) {
  // Resolve AFTER mount — localStorage is client-only.
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "missing" }
    | { status: "ready"; s: SyndicateVM; member: boolean }
  >({ status: "loading" });

  useEffect(() => {
    const locals = loadLocalSyndicates();
    const all = [...locals, ...(fixture ?? demoSyndicates())];
    const s = all.find((x) => x.id === id);
    if (!s) {
      setState({ status: "missing" });
      return;
    }
    // Membership: your own crew, always; the demo cohort under demo/dev so
    // the walkthrough can enter every room.
    const member =
      s.isLocal === true ||
      DEMO_MODE ||
      process.env.NODE_ENV === "development";
    setState({ status: "ready", s, member });
  }, [id, fixture]);

  // Hooks run unconditionally — the dock hook guards on a null syndicate
  // internally (loading / missing / walled states dock nothing).
  const { panelMode, setPanelMode } = useSyndicateDock(
    state.status === "ready" && state.member ? state.s : null
  );
  // Admin chrome: your own crew (you founded it), or demo/dev so the beta
  // walkthrough can exercise moderation.
  const isAdmin =
    (state.status === "ready" && state.s.isLocal === true) ||
    DEMO_MODE ||
    process.env.NODE_ENV === "development";
  const [roomHearts, setRoomHearts] = useState(0);
  const [roomDiamonds, setRoomDiamonds] = useState(0);
  const diamondRef = useRef<HTMLSpanElement>(null);

  if (state.status === "loading") {
    return <div className="min-h-[40vh]" aria-busy="true" />;
  }

  if (state.status === "missing") {
    return (
      <div className="mx-auto max-w-md pt-10 text-center">
        <span className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/10">
          <Swords size={22} />
        </span>
        <h1 className="text-lg font-bold text-white">Syndicate not found</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-ink-400">
          This crew isn&apos;t on the board (or was created in a different
          browser).
        </p>
        <Link
          href={BACK_HREF}
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-green-300 transition hover:text-green-200"
        >
          <ArrowLeft size={15} /> Back to Syndicates
        </Link>
      </div>
    );
  }

  const { s, member } = state;

  // ── Non-member → members-only wall. ──
  if (!member) {
    return (
      <div className="mx-auto max-w-md pt-10 text-center">
        <span className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/10">
          <Lock size={22} />
        </span>
        <h1 className="text-lg font-bold text-white">{s.name} is members-only</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-ink-400">
          Only the {s.members.length} members of this Syndicate can enter its
          room.
        </p>
        <Link
          href={BACK_HREF}
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-green-300 transition hover:text-green-200"
        >
          <ArrowLeft size={15} /> Back to Syndicates
        </Link>
      </div>
    );
  }

  // ── Member → the room. Cast = the crew (founder first by construction). ──
  const cast: ChatAuthorVM[] = s.members.map((m) => ({
    handle: m.handle,
    displayName: m.displayName,
    avatarUrl: m.avatarUrl,
  }));

  return (
    // The Messages shell's full-height recipe (see /messages/layout.tsx).
    <div className="-mx-4 flex h-[calc(100dvh-4rem)] flex-col overflow-hidden pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:-mb-6 lg:-mt-4 lg:h-[calc(100vh-60px)] lg:pb-0">
      {/* ── Simple header — logo + name, nothing else (founder spec). ── */}
      <header className="mx-3 mt-2 flex h-[60px] shrink-0 items-center gap-3 rounded-2xl border border-ink-700/70 bg-ink-900/85 px-3 backdrop-blur-md">
        <Link
          href={BACK_HREF}
          aria-label="Back to Syndicates"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <ArrowLeft size={17} />
        </Link>
        <span className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-[9px] bg-black ring-1 ring-ink-700">
          <CommunityArt
            ticker={s.artSeed}
            motif={s.motif}
            hue={s.hue}
            imageUrl={s.imageUrl ?? null}
            tag="room"
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-bold text-white">
            {s.name}
          </div>
          <div className="mt-px flex items-center gap-1 text-[11.5px] tabular-nums text-ink-400">
            <Users size={11} /> {formatCount(s.members.length)} members
          </div>
        </div>
        <span
          ref={diamondRef}
          className="hidden shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900/70 px-2 py-1 sm:inline-flex"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-rose-300">
            ♥ {formatCount(roomHearts)}
          </span>
          <span className="text-ink-700">·</span>
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300">
            ◆ {formatCount(roomDiamonds)}
          </span>
        </span>
      </header>

      <ChatRoom
        roomKey={`s-${s.id}`}
        roomName={s.name}
        cast={cast}
        isAdmin={isAdmin}
        panelTabs={{
          options: ["leaderboard"],
          active: panelMode,
          onSelect: setPanelMode,
        }}
        engagementTargets={{ diamondRef }}
        onEngagement={(h, d) => {
          setRoomHearts(h);
          setRoomDiamonds(d);
        }}
      />
    </div>
  );
}
