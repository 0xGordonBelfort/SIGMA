"use client";

// CalloutLeaderboardModal — "Top Callers": who has landed the biggest
// multiple on a 📣 call, read from GET /api/callouts/leaderboard.
//
// Every number on this board is REAL (Callout.lastMultipleAwarded —
// the resolver's whole-multiple watermark — and SUM(CalloutReward.amount),
// the same term src/lib/points.ts adds to the PTS pill). The callout tables
// are nearly empty today, so the honest outcome is the empty state below,
// NOT a fixture cohort. Never render fabricated rows here: the board's only
// value is that the multiples actually happened.
//
// Shell: the canonical desktop-modal recipe copied from
// src/components/nav/DesktopLiveRoomModal.tsx (there is no shared modal
// primitive in this repo) — fixed inset-0 z-[120], a click-to-close
// black/70 backdrop button, and a frame that is a hard wall for
// `position: fixed` descendants via translateZ(0) + contain + isolation,
// with PortalRootProvider handing that frame to any portaled child.
//
// Rows: the /leaderboard page's RankedRows vocabulary (medal tones for
// 1–3, viewer green ring, square-rounded Avatar 34). That function is
// file-local and unexported there, so the markup is copied, not imported.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Megaphone, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatPoints } from "@/lib/points";
import { formatCount } from "@/lib/streams/format";
import { PortalRootProvider } from "@/components/nav/PortalRootContext";

/** Mirrors CalloutLeaderRow in src/app/api/callouts/leaderboard/route.ts.
 *  Redeclared rather than imported (the house pattern — see Tv2HolderRow vs
 *  the holders route) so no client bundle ever reaches into a server route
 *  module. Keep the two in sync. */
interface CalloutLeaderRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
  bestMultiple: number;
  calloutCount: number;
  pointsFromCallouts: number;
  bestSubjectName: string | null;
  bestSubjectKind: "TOKEN" | "MARKET" | null;
  bestCalloutAt: string | null;
}

/** Medal tints for ranks 1–3 — text color + a faint glow on the rank
 *  numeral only. Deliberately NOT a podium: the top three sit in the same
 *  rows as everyone else (copied from the /leaderboard page). */
const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)" },
] as const;

export function CalloutLeaderboardModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<CalloutLeaderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewerId, setViewerId] = useState<string | null>(null);

  // Fetch ON OPEN, not on mount — a closed modal must cost nothing.
  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);

    fetch("/api/callouts/leaderboard?limit=25", {
      cache: "no-store",
      signal: ac.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as {
          rows?: CalloutLeaderRow[];
          total?: number;
        };
      })
      .then((d) => {
        setRows(Array.isArray(d.rows) ? d.rows : []);
        setTotal(typeof d.total === "number" ? d.total : 0);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        console.error("[CalloutLeaderboardModal] load failed:", e);
        setRows([]);
        setTotal(0);
        setError("Leaderboard unavailable.");
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });

    // Viewer identity powers the green "You" ring only. 401 (logged out) is
    // a normal answer, not an error — the board stays fully public.
    fetch("/api/me", { cache: "no-store", signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setViewerId(d?.user?.id ?? null))
      .catch(() => {
        /* logged out / aborted — no ring, no noise */
      });

    return () => ac.abort();
  }, [open]);

  // Escape closes, matching every other desktop modal in the app.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Handed to PortalRootProvider so any portaled descendant mounts INSIDE
  // the frame's containment scope instead of escaping to document.body.
  const frameRef = useRef<HTMLDivElement | null>(null);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Callout leaderboard"
    >
      {/* Backdrop — 70% black, click-to-close. */}
      <button
        type="button"
        aria-label="Close callout leaderboard"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      {/* Frame. Three CSS properties keep this a hard wall for any
          `position: fixed` descendant:
            • `transform: translateZ(0)` — new containing block
            • `contain: layout style paint` — formal containment
            • `isolation: isolate` — new stacking context
          so a portaled child scoped via PortalRootProvider can't escape
          to document.body. */}
      <div
        ref={frameRef}
        className="relative flex w-full max-w-[560px] flex-col overflow-hidden rounded-3xl border border-ink-700 bg-ink-950"
        style={{
          // Inline as a safety net in case Tailwind's arbitrary-value
          // classes didn't compile for this file (stale JIT state).
          maxWidth: 560,
          maxHeight: "min(720px, 90vh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        <PortalRootProvider rootRef={frameRef}>
          {/* Header */}
          <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
            <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
              <Megaphone size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">
                Callout Leaderboard
              </h2>
              <p className="mt-1 text-[11px] leading-snug text-ink-500">
                Biggest multiple landed on a call, measured from the market
                cap it was called at.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close callout leaderboard"
              onClick={onClose}
              className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/40 text-ink-300 transition hover:bg-black/70 hover:text-white"
            >
              <X size={14} />
            </button>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {loading ? (
              <p className="py-10 text-center text-sm text-ink-500">
                Loading callers…
              </p>
            ) : error ? (
              <p className="py-10 text-center text-sm text-ink-400">{error}</p>
            ) : rows.length === 0 ? (
              /* HONEST EMPTY STATE — the callout tables really are empty.
                 Same voice as DiamondLeaderboard's "No collectors ranked
                 yet — earn Green Diamonds to claim a spot." */
              <div className="px-6 py-10 text-center">
                <p className="text-sm text-ink-500">
                  No calls ranked yet — make a call and let it climb to claim
                  a spot.
                </p>
                <p className="mx-auto mt-3 max-w-[24rem] text-[11px] leading-relaxed text-ink-600">
                  Every 📣 call is tracked from the market cap you called it
                  at. The highest whole multiple it reaches is your score, and
                  each multiple it climbs pays Diamond Points.
                </p>
              </div>
            ) : (
              <ol className="overflow-hidden rounded-2xl border border-ink-700 bg-black/40 divide-y divide-ink-800">
                {rows.map((r, i) => (
                  <LeaderRow
                    key={r.userId}
                    row={r}
                    rank={i + 1}
                    isViewer={viewerId !== null && r.userId === viewerId}
                  />
                ))}
              </ol>
            )}
          </div>

          {/* Footer — only meaningful once there's something to count. */}
          {rows.length > 0 && (
            <div className="border-t border-white/10 px-5 py-2.5 text-center font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-600">
              Top {formatCount(rows.length)} of {formatCount(total)} callers
            </div>
          )}
        </PortalRootProvider>
      </div>
    </div>
  );
}

/* ─── One ranked row ──────────────────────────────────────────────── */

// The whole row is ONE <Link>. Nothing interactive goes inside it — a
// <button> nested in an <a> is a known hydration trap in this repo.
function LeaderRow({
  row,
  rank,
  isViewer,
}: {
  row: CalloutLeaderRow;
  rank: number;
  isViewer: boolean;
}) {
  const medal = rank <= 3 ? MEDAL_TONES[rank - 1] : null;
  const name = row.displayName?.trim() || row.username;
  const bestLabel = row.bestSubjectName?.trim() || null;

  return (
    <li>
      <Link
        href={`/profile/${row.username}`}
        className={cn(
          "flex items-center gap-3 px-3.5 py-2.5 transition-colors",
          // Viewer's own row — green tint + inset ring so the highlight
          // survives the list's shared dividers.
          isViewer
            ? "bg-green-500/[0.07] ring-1 ring-inset ring-green-400/40 hover:bg-green-500/[0.1]"
            : "hover:bg-green-500/[0.04]"
        )}
      >
        <span
          className={cn(
            "w-8 shrink-0 text-center text-[13px] font-extrabold tabular-nums",
            medal ? medal.rank : "text-ink-400"
          )}
          style={medal ? { textShadow: medal.shadow } : undefined}
        >
          #{rank}
        </span>

        <Avatar
          src={row.avatarUrl}
          alt={row.username}
          size={34}
          className="!rounded-lg shrink-0"
        />

        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[13px] font-bold text-white">
              {name}
            </span>
            <BadgeRow badges={row.badges} size={13} max={2} />
            {isViewer && (
              <span className="shrink-0 rounded-full border border-green-400/50 bg-green-500/10 px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.15em] text-green-300">
                You
              </span>
            )}
          </span>
          <span className="mt-0.5 min-w-0 truncate text-[10px] tabular-nums text-ink-500">
            @{row.username} · {formatCount(row.calloutCount)}{" "}
            {row.calloutCount === 1 ? "call" : "calls"}
            {bestLabel ? ` · best: ${bestLabel}` : ""}
          </span>
        </span>

        {/* The headline number — the best whole multiple landed. */}
        <span
          title={
            bestLabel
              ? `Best call: ${bestLabel} (${row.bestMultiple}x)`
              : `Best multiple: ${row.bestMultiple}x`
          }
          className="shrink-0 rounded-md border border-green-500/40 bg-green-500/10 px-2 py-0.5 text-[15px] font-black tabular-nums leading-none text-green-300"
          style={{ textShadow: "0 0 8px rgba(74, 222, 128, 0.5)" }}
        >
          {formatCount(row.bestMultiple)}x
        </span>

        {/* Diamond Points earned from calls — the same ledger sum that
            feeds the PTS pill. */}
        <span
          title="Diamond Points earned from calls"
          className="inline-flex w-[62px] shrink-0 items-center justify-end gap-1 text-[12px] font-bold tabular-nums text-green-300/90"
        >
          <DiamondGlyph size={13} glow={false} />
          {formatPoints(row.pointsFromCallouts)}
        </span>
      </Link>
    </li>
  );
}
