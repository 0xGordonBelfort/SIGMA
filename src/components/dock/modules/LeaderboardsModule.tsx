"use client";

// LeaderboardsModule — ONE dock view for ALL the leaderboards, with the
// board selector in the strip's TOP RIGHT, on the view name's eye line
// (founder 2026-10-09).
//
// ─────────────────────────────────────────────────────────────────────────────
// TRAP 1 — A MODULE IS NOT AN OVERRIDE. THIS IS A MODULE.
// ─────────────────────────────────────────────────────────────────────────────
// The dock already has leaderboard surfaces — DiamondLeaderboardDockView and
// the chat room's RoomLeaderboardPanel — and they arrive through a completely
// different mechanism: useDockUx().setDockOverride, the dock's SINGLE override
// slot, while AppShell CSS-hides the whole DockStation subtree for as long as
// an override is live. DiamondLeaderboardDockView says so itself: "Deliberately
// NOT registered in DOCK_MODULES / DOCK_MODULE_IDS: a takeover is not a module
// the user stacks."
//
// So this view does NOT touch setDockOverride, does not try to reuse those
// takeovers, and cannot be opened by them. It is a module in the picker, it
// renders inside the strip-plus-panel frame like every other module, and the
// takeovers keep working exactly as they did. Reaching for the override slot
// from inside a module would hide the module.
//
// ─────────────────────────────────────────────────────────────────────────────
// TRAP 2 — THERE IS NO SUCH THING AS "THE" LEADERBOARD
// ─────────────────────────────────────────────────────────────────────────────
// The product has several boards over INCOMPATIBLE row shapes. The selector
// cycles between them, so they need ONE shape to project into — `LeaderRow`
// below. It is deliberately thin: an identity, a rank, and a PRE-FORMATTED
// right-hand figure plus a word saying what the figure measures. Anything
// richer (badges, best-call subjects, PnL splits) belongs to the full boards,
// and a dock row that tried to carry it would force every board to invent the
// fields it does not have.
//
// WHICH BOARDS ARE REAL, STATED PER OPTION — because an empty panel that does
// not say why reads as a bug:
//
//   Diamond Points  REAL. GET /api/points/leaderboard, the SAME 60s cached
//                   ranked scan the /leaderboard page, the left-nav rank
//                   counter and DiamondLeaderboardPanel all read. Figures are
//                   diamond points.
//   Callouts        REAL. GET /api/callouts/leaderboard, ranked bestMultiple
//                   desc → pointsFromCallouts desc → username asc (the
//                   route's own documented comparator).
//   Rooms           NO CROSS-ROOM SOURCE. RoomLeaderboardPanel is fed
//                   `RoomLeaderRow[]` as PROPS by whichever room renders it;
//                   there is no route that ranks members across rooms, and no
//                   table to build one from. The option exists so the gap is
//                   visible, and it renders an empty state naming the missing
//                   route. It does NOT borrow another board's rows, and it
//                   does not fabricate any.
//
// ⚠️ WHY THERE IS NO SEPARATE "DIAMONDS" OPTION ALONGSIDE "POINTS". They are
// ONE board. /api/points/leaderboard is what DiamondLeaderboardPanel fetches —
// the points ARE the diamond points — so shipping both would be two doors
// into one room, labelled as if they ranked different things. The single
// option carries the name the product uses on screen.
//
// NO FABRICATED FIGURES: every value goes through count() from
// lib/marketplace/money.ts, which withholds an em dash for null/non-finite.
// A board with no figure for a member shows the dash, never 0.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Trophy } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { count, WITHHELD } from "@/lib/marketplace/money";
import { useDockStripControls } from "@/components/dock/DockStripControlsContext";
import {
  DockEmptyState,
  DockErrorBanner,
  DockListHeader,
  DockListRow,
  DockRowSkeleton,
  DockStripSelect,
} from "./DockListRow";

/* ── the one row shape every board projects into ──────────────── */

interface LeaderRow {
  /** Stable within a board — the user id where there is one, else the handle. */
  key: string;
  /** 1-based position IN THE RETURNED ORDER. Not a global rank: these routes
   *  serve the top N, so row 1 is the top of the board, which is the same
   *  thing here. */
  rank: number;
  /** Handle WITHOUT the @ — the row prints the @ itself. */
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** The right-hand figure, ALREADY FORMATTED (money.ts withholds nulls). */
  value: string;
  /** What the figure measures. Drawn small under it. */
  valueSub?: string;
}

type BoardId = "points" | "callouts" | "rooms";

const BOARDS: readonly { id: BoardId; label: string }[] = [
  { id: "points", label: "Diamond Points" },
  { id: "callouts", label: "Callouts" },
  { id: "rooms", label: "Rooms" },
];

/** The figure column's header per board, so the right-hand number is
 *  labelled rather than guessed at. */
const VALUE_HEADER: Record<BoardId, string> = {
  points: "Points",
  callouts: "Best call",
  rooms: "—",
};

const LIMIT = 25;

/* ── the three adapters ───────────────────────────────────────── */

interface PointsPayload {
  top?: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    points: number;
  }[];
}

interface CalloutsPayload {
  rows?: {
    userId: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    bestMultiple: number;
    calloutCount: number;
  }[];
}

/** Fetch + project one board. Returns null for "this board has no source",
 *  which is a different state from an empty array (a real board, no members)
 *  and from a throw (a real board, unreachable). All three are rendered
 *  differently below. */
async function loadBoard(id: BoardId): Promise<LeaderRow[] | null> {
  if (id === "rooms") return null;
  if (id === "points") {
    const res = await fetch(`/api/points/leaderboard?limit=${LIMIT}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`BAD_STATUS_${res.status}`);
    const body = (await res.json()) as PointsPayload;
    return (body.top ?? []).map((u, i) => ({
      key: u.id,
      rank: i + 1,
      handle: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      value: count(u.points),
      valueSub: "pts",
    }));
  }
  const res = await fetch(`/api/callouts/leaderboard?limit=${LIMIT}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`BAD_STATUS_${res.status}`);
  const body = (await res.json()) as CalloutsPayload;
  return (body.rows ?? []).map((r, i) => ({
    key: r.userId,
    rank: i + 1,
    handle: r.username,
    displayName: r.displayName,
    avatarUrl: r.avatarUrl,
    // A caller with no resolved multiple yet WITHHOLDS. `0×` would claim they
    // called something and got nothing, which is a different fact.
    value:
      Number.isFinite(r.bestMultiple) && r.bestMultiple > 0
        ? `${r.bestMultiple}×`
        : WITHHELD,
    valueSub: `${count(r.calloutCount)} calls`,
  }));
}

/* ── the rank mark ────────────────────────────────────────────── */

/** Position, in a FIXED-WIDTH track so the avatars line up down the column
 *  whether the rank is 1 or 25. The top three are tinted gold/silver/bronze —
 *  the house medal tones, as plain colour: the hollow crowns belong to the
 *  full-size boards and would not survive a 42px row. */
function RankMark({ rank }: { rank: number }) {
  return (
    <span
      aria-hidden
      className={cn(
        "w-[18px] shrink-0 text-right text-[12.5px] font-extrabold tabular-nums",
        rank === 1
          ? "text-yellow-400"
          : rank === 2
            ? "text-zinc-200"
            : rank === 3
              ? "text-amber-500"
              : "text-ink-600"
      )}
    >
      {rank}
    </span>
  );
}

/* ── the module ───────────────────────────────────────────────── */

export function LeaderboardsModule() {
  const router = useRouter();
  const [board, setBoard] = useState<BoardId>("points");
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  // "This board has no source at all" — distinct from loading and from empty.
  const [noSource, setNoSource] = useState(false);

  const load = useCallback(async (id: BoardId) => {
    setRows(null);
    setFailed(false);
    setNoSource(false);
    try {
      const next = await loadBoard(id);
      if (next === null) {
        setNoSource(true);
        return;
      }
      setRows(next);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load(board);
  }, [load, board]);

  // ── The board selector, in the STRIP'S TOP RIGHT ──────────────────
  // The founder's placement: the top-right eyeline, beside the globe/orb line
  // rather than inside the panel. DockStripSelect carries the `ml-auto` that
  // parks it at the strip's right edge (see its note) — which is why
  // DockStation needed no alignment prop and the swaps Buys/Sells pair, which
  // the founder deliberately placed BESIDE the name, is untouched.
  const setStripControls = useDockStripControls();
  useEffect(() => {
    setStripControls(
      <DockStripSelect
        label="Leaderboard"
        icon={<Trophy size={11} />}
        value={board}
        options={BOARDS}
        onChange={setBoard}
      />
    );
    return () => setStripControls(null);
  }, [setStripControls, board]);

  const header = (
    <DockListHeader
      left={
        <>
          {BOARDS.find((b) => b.id === board)?.label}
          {rows && rows.length > 0 && (
            <span className="ml-1.5 font-bold normal-case tracking-normal text-ink-600 tabular-nums">
              {rows.length}
            </span>
          )}
        </>
      }
      right={VALUE_HEADER[board]}
    />
  );

  if (noSource) {
    return (
      <div className="pt-2" data-testid="dock-leaderboards">
        {header}
        {/* NAMES THE MISSING PIECE. The room board exists as a component and
            is fed by its room; what does not exist is any route that ranks
            members ACROSS rooms, so there is nothing for a dock view to
            read. Borrowing the points board here would have put the wrong
            people under a "Rooms" header. */}
        <DockEmptyState
          title="No cross-room leaderboard yet"
          body="Room boards are rendered inside each room from that room's own rows. There is no route that ranks members across rooms, so this view has nothing to read — it is left empty rather than showing another board's people under this heading."
        />
      </div>
    );
  }

  if (failed) {
    return (
      <div className="pt-2" data-testid="dock-leaderboards">
        {header}
        <DockErrorBanner
          text={`Couldn't load the ${
            BOARDS.find((b) => b.id === board)?.label ?? "leaderboard"
          } board.`}
          onRetry={() => void load(board)}
        />
      </div>
    );
  }

  if (rows === null) {
    return (
      <div className="pt-2 pb-2" aria-busy="true">
        {header}
        {Array.from({ length: 6 }, (_, i) => (
          <DockRowSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="pt-2" data-testid="dock-leaderboards">
      {header}
      {rows.length === 0 ? (
        <DockEmptyState
          title="Nobody on this board yet"
          body={
            board === "points"
              ? "The points board ranks every account by diamond points; it fills as accounts earn."
              : "The callouts board ranks accounts by their best resolved call; it fills as calls resolve."
          }
        />
      ) : (
        <div className="pb-2">
          {rows.map((r) => (
            <DockListRow
              key={r.key}
              art={
                <span className="flex shrink-0 items-center gap-2">
                  <RankMark rank={r.rank} />
                  {/* SQUARE avatar — CircleAvatar was deleted app-wide and the
                      Avatar primitive radiuses itself off its own size. */}
                  <Avatar
                    src={r.avatarUrl}
                    alt={r.displayName ?? r.handle}
                    size={34}
                    className="shrink-0"
                  />
                </span>
              }
              name={r.displayName ?? r.handle}
              sub={`@${r.handle}`}
              value={r.value}
              valueSub={r.valueSub}
              valueSubTone="muted"
              ariaLabel={`Open @${r.handle}`}
              onOpen={() => router.push(`/profile/${r.handle}`)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
