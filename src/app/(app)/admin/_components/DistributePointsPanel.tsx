"use client";

// Distribute Points — compact founder surface for spot-granting
// points to a specific user. Workflow:
//   1. Search by @handle (debounced; hits /api/admin/users?q=…)
//   2. Pick a result → the panel shows their current balance + a
//      few engagement signals (posts, followers, points, joined).
//   3. Type a grant amount + a short reason → Distribute.
//
// Today the grant action is a stub (console.info + optimistic
// local update) because the points-ledger write endpoint is still
// pending. The search hits the existing /api/admin/users route if
// it's available, otherwise falls back to a mocked result so the
// surface stays alive during development.
//
// Visual language stays consistent with the rest of the redesigned
// admin canvas: cue-card chrome, ink-900 wells, green focus + ring,
// premium green CTA with floating shadow.

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Search, Sparkles, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";

interface UserHit {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
  postCount: number;
  followerCount: number;
  createdAt: string;
}

// Stub fallback used only when /api/admin/users isn't reachable.
// Lets the UI stay demo-able even when the API isn't wired yet.
const MOCK_RESULTS: UserHit[] = [
  {
    id: "u-alphavega",
    username: "alphavega",
    displayName: "Alpha Vega",
    avatarUrl: null,
    points: 12_450,
    postCount: 38,
    followerCount: 1284,
    createdAt: "2025-08-14T00:00:00Z",
  },
  {
    id: "u-degenpriest",
    username: "degenpriest",
    displayName: "Degen Priest",
    avatarUrl: null,
    points: 8_920,
    postCount: 22,
    followerCount: 612,
    createdAt: "2025-10-02T00:00:00Z",
  },
  {
    id: "u-chartwitch",
    username: "chartwitch",
    displayName: "Chart Witch",
    avatarUrl: null,
    points: 6_140,
    postCount: 41,
    followerCount: 901,
    createdAt: "2025-11-21T00:00:00Z",
  },
];

export function DistributePointsPanel() {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<UserHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<UserHit | null>(null);

  const [grantAmount, setGrantAmount] = useState("100");
  const [grantReason, setGrantReason] = useState("");
  const [granting, setGranting] = useState(false);
  const [history, setHistory] = useState<
    { id: string; username: string; amount: number; reason: string; at: number }[]
  >([]);

  // Debounced search so each keystroke doesn't fan out to the
  // API. Resets the selected row on a new search so the grant
  // form can't get stuck on a stale user.
  const tRef = useRef<number | null>(null);
  useEffect(() => {
    if (tRef.current) window.clearTimeout(tRef.current);
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    tRef.current = window.setTimeout(async () => {
      try {
        // Try the real endpoint first. If it's missing or 4xx, fall
        // back to filtering the mock pool so the panel is still
        // demo-able during development.
        const res = await fetch(
          `/api/admin/users?q=${encodeURIComponent(q)}&take=5`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const data = (await res.json()) as { users?: UserHit[] };
          setHits(data.users ?? []);
        } else {
          setHits(
            MOCK_RESULTS.filter((u) =>
              u.username.toLowerCase().includes(q.toLowerCase())
            )
          );
        }
      } catch {
        setHits(
          MOCK_RESULTS.filter((u) =>
            u.username.toLowerCase().includes(q.toLowerCase())
          )
        );
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => {
      if (tRef.current) window.clearTimeout(tRef.current);
    };
  }, [query]);

  function clearSelection() {
    setSelected(null);
    setGrantAmount("100");
    setGrantReason("");
  }

  function distribute() {
    if (!selected) return;
    const amt = Number(grantAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    setGranting(true);
    // Stub — real POST to /api/admin/points/grant goes here.
    window.setTimeout(() => {
      setGranting(false);
      setHistory((prev) =>
        [
          {
            id: `grant-${Date.now()}`,
            username: selected.username,
            amount: amt,
            reason: grantReason.trim() || "—",
            at: Date.now(),
          },
          ...prev,
        ].slice(0, 5)
      );
      setSelected({ ...selected, points: selected.points + amt });
      setGrantReason("");
      // eslint-disable-next-line no-console
      console.info("[DistributePoints] would grant:", {
        userId: selected.id,
        amount: amt,
        reason: grantReason,
      });
    }, 600);
  }

  const grantNum = Number(grantAmount);
  const canGrant =
    !!selected &&
    Number.isFinite(grantNum) &&
    grantNum > 0 &&
    !granting;

  return (
    <div className="space-y-4">
      {/* ── Search ── */}
      <div className="relative">
        <Search
          size={14}
          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by handle or display name…"
          className="w-full h-10 rounded-[12px] bg-ink-900/60 border border-ink-700/70 pl-10 pr-10 text-[13px] text-white placeholder-ink-500 focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 hover:border-ink-600/80 transition"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setHits([]);
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-ink-800 transition"
            aria-label="Clear search"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {/* ── Hit list (only when no selection + we have a query) ── */}
      {!selected && query.trim().length >= 2 && (
        <div className="rounded-[12px] border border-ink-700/70 bg-ink-900/30 overflow-hidden">
          {searching ? (
            <div className="px-4 py-4 text-[12px] text-ink-400 inline-flex items-center gap-2">
              <Loader2 size={12} className="animate-spin" /> Searching…
            </div>
          ) : hits.length === 0 ? (
            <div className="px-4 py-4 text-[12px] text-ink-400">
              No users match &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            <div className="divide-y divide-ink-800/70">
              {hits.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setSelected(u)}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 hover:bg-ink-900/60 transition text-left"
                >
                  <Avatar src={u.avatarUrl} alt={u.username} size={28} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-bold text-white truncate">
                      @{u.username}
                    </div>
                    <div className="text-[11px] text-ink-400 truncate">
                      {u.displayName ?? "—"}
                    </div>
                  </div>
                  <div className="text-[12px] font-extrabold text-green-300 tabular-nums shrink-0">
                    {u.points.toLocaleString()} pts
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Selected user card + grant form ── */}
      {selected && (
        <div
          className="rounded-2xl border border-green-500/25 bg-green-500/[0.04] p-4"
          style={{
            boxShadow:
              "0 0 24px -12px rgba(74, 222, 128, 0.22), inset 0 0 0 1px rgba(74, 222, 128, 0.04)",
          }}
        >
          <div className="flex items-center gap-3">
            <Avatar
              src={selected.avatarUrl}
              alt={selected.username}
              size={40}
            />
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-extrabold text-white truncate">
                {selected.displayName ?? `@${selected.username}`}
              </div>
              <div className="text-[11.5px] text-ink-400 truncate">
                @{selected.username}
              </div>
            </div>
            <button
              type="button"
              onClick={clearSelection}
              aria-label="Clear selection"
              className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white bg-ink-900/40 hover:bg-ink-800 border border-ink-700/60 hover:border-ink-600 transition shrink-0"
            >
              <X size={13} />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-3">
            <StatTile label="Points" value={selected.points.toLocaleString()} tone="brand" />
            <StatTile label="Posts" value={selected.postCount.toLocaleString()} />
            <StatTile
              label="Followers"
              value={selected.followerCount.toLocaleString()}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr_auto] gap-2 mt-4">
            <div className="relative">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={grantAmount}
                onChange={(e) => setGrantAmount(e.target.value)}
                className="w-full h-10 rounded-[10px] bg-ink-950 border border-ink-700/80 px-3 pr-10 text-[13px] font-extrabold tabular-nums text-white text-right focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 transition"
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-ink-400 uppercase tracking-wider pointer-events-none">
                pts
              </span>
            </div>
            <input
              type="text"
              value={grantReason}
              onChange={(e) => setGrantReason(e.target.value)}
              placeholder="Reason (e.g. founding member, contest winner)"
              maxLength={120}
              className="w-full h-10 rounded-[10px] bg-ink-950 border border-ink-700/80 px-3 text-[13px] text-white placeholder-ink-500 focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 transition"
            />
            <button
              type="button"
              onClick={distribute}
              disabled={!canGrant}
              className={cn(
                "h-10 px-4 rounded-[10px] text-[12px] font-extrabold tracking-tight inline-flex items-center justify-center gap-1.5 transition",
                canGrant
                  ? "bg-gradient-to-b from-green-400 to-green-500 text-black border border-green-300/60 hover:from-green-300 hover:to-green-400"
                  : "bg-ink-900/60 text-ink-500 border border-ink-700/70 cursor-not-allowed"
              )}
              style={
                canGrant
                  ? {
                      boxShadow:
                        "0 6px 16px -6px rgba(74, 222, 128, 0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
                    }
                  : undefined
              }
            >
              {granting ? (
                <>
                  <Loader2 size={12} className="animate-spin" /> Granting…
                </>
              ) : (
                <>
                  <Sparkles size={12} /> Distribute
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── Recent grants ── */}
      {history.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span
              className="text-[10.5px] uppercase font-bold text-ink-200"
              style={{ letterSpacing: "0.14em" }}
            >
              Recent grants
            </span>
            <div className="flex-1 h-px bg-gradient-to-r from-ink-700/60 via-ink-700/30 to-transparent" />
          </div>
          <div className="divide-y divide-ink-800/70">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex items-center gap-3 py-2 text-[12px]"
              >
                <Check size={12} className="text-green-300 shrink-0" />
                <div className="flex-1 min-w-0 truncate">
                  <span className="text-white font-bold">
                    +{h.amount.toLocaleString()} pts
                  </span>
                  <span className="text-ink-400"> to </span>
                  <span className="text-white font-bold">@{h.username}</span>
                  <span className="text-ink-500"> — {h.reason}</span>
                </div>
                <span className="text-[10.5px] text-ink-500 shrink-0">
                  {relativeMinutes(h.at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!selected && query.trim().length < 2 && history.length === 0 && (
        <div className="rounded-[12px] border border-dashed border-ink-700/70 bg-ink-900/30 px-4 py-5 text-center text-[12px] text-ink-400">
          Search for a user to view their data and grant points.
        </div>
      )}
    </div>
  );
}

function StatTile({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "brand";
}) {
  return (
    <div className="rounded-[10px] border border-ink-700/70 bg-ink-900/40 px-3 py-2">
      <div
        className="text-[9.5px] uppercase font-bold text-ink-400 leading-none"
        style={{ letterSpacing: "0.14em" }}
      >
        {label}
      </div>
      <div
        className={cn(
          "text-[15px] font-extrabold tabular-nums mt-1.5 leading-none",
          tone === "brand" ? "text-green-300" : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function relativeMinutes(ts: number): string {
  const m = Math.floor((Date.now() - ts) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ago`;
}
