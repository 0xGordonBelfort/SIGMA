"use client";

// Distribute Points — compact founder surface for spot-granting
// points to a specific user. Workflow:
//   1. Search by @handle (debounced; hits the real
//      /api/admin/users/search route, joined with /api/points/search
//      for each hit's live Diamond Points balance)
//   2. Pick a result → the panel shows their current balance + a
//      few engagement signals (posts, followers, points, joined).
//   3. Type a grant amount + a short reason → Distribute, which
//      POSTs to /api/points/gift (the same endpoint GiftPointsModal
//      uses) and records a real PointGift row.
//   4. Or switch the currency to GREEN DIAMONDS — the Vault's scan
//      currency (User.greenDiamonds), a different ledger from Diamond
//      Points — which POSTs to /api/diamonds/rewards/grant (same
//      canGiftPoints gate, DiamondReward audit row, 24h mint ceiling).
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
  // null = balance unknown (the points join didn't cover this hit,
  // e.g. an email-only match) — rendered as "—", never fabricated.
  points: number | null;
  postCount: number;
  followerCount: number;
  createdAt: string;
}

/** Server cap per gift (POST /api/points/gift: z.number().int().min(1).max(1000)). */
const MAX_GRANT = 1000;
/** Server cap per Green Diamond grant (POST /api/diamonds/rewards/grant: max 100_000). */
const MAX_GREEN_GRANT = 100_000;

type GrantCurrency = "points" | "green";

/** Viewer copy for the two grant endpoints' error codes — never a raw code. */
const GRANT_ERROR_COPY: Record<string, string> = {
  FORBIDDEN: "This account isn't enabled to grant points.",
  CANNOT_GIFT_SELF: "You can't grant to your own account.",
  CANNOT_GRANT_SELF: "You can't grant to your own account.",
  RECIPIENT_NOT_FOUND: "That account no longer exists.",
  RECIPIENT_FROZEN: "That account is frozen — grants are paused for it.",
  RATE_LIMITED: "Too many grants in a short time — try again in a bit.",
  DAILY_GRANT_CAP: "You've reached the 24-hour Green Diamond grant ceiling.",
  UNAUTHORIZED: "Your session expired — sign in again.",
};

export function DistributePointsPanel({
  canGift,
}: {
  /** User.canGiftPoints — /api/points/gift 403s without it, and nothing in
   *  the app can set it (DB-only). Admins without it used to get the full
   *  tool and a bare "FORBIDDEN" on submit. */
  canGift: boolean;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<UserHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<UserHit | null>(null);

  const [currency, setCurrency] = useState<GrantCurrency>("points");
  const [grantAmount, setGrantAmount] = useState("100");
  const [grantReason, setGrantReason] = useState("");
  const [granting, setGranting] = useState(false);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    {
      id: string;
      username: string;
      amount: number;
      reason: string;
      at: number;
      currency: GrantCurrency;
    }[]
  >([]);
  const maxGrant = currency === "green" ? MAX_GREEN_GRANT : MAX_GRANT;
  const unit = currency === "green" ? "green" : "pts";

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
    setSearchError(null);
    tRef.current = window.setTimeout(async () => {
      try {
        // Real admin search for the account rows, joined with the
        // leaderboard search for each hit's live Diamond Points
        // balance (the admin route doesn't compute points).
        const [adminRes, pointsRes] = await Promise.all([
          fetch(`/api/admin/users/search?q=${encodeURIComponent(q)}`, {
            cache: "no-store",
          }),
          fetch(`/api/points/search?q=${encodeURIComponent(q)}`, {
            cache: "no-store",
          }).catch(() => null),
        ]);
        if (!adminRes.ok) {
          const data = await adminRes.json().catch(() => ({}));
          setHits([]);
          setSearchError(data.error ?? `Search failed (${adminRes.status})`);
          return;
        }
        const data = (await adminRes.json()) as {
          users?: Array<{
            id: string;
            username: string;
            displayName: string | null;
            avatarUrl: string | null;
            postCount: number;
            followerCount: number;
            createdAt: string;
          }>;
        };
        // Best-effort points join — a hit the leaderboard search
        // didn't cover stays null and renders as "—".
        const pointsById = new Map<string, number>();
        if (pointsRes?.ok) {
          const pts = (await pointsRes.json().catch(() => ({}))) as {
            results?: Array<{ id: string; points: number }>;
          };
          for (const r of pts.results ?? []) pointsById.set(r.id, r.points);
        }
        setHits(
          (data.users ?? []).slice(0, 5).map((u) => ({
            id: u.id,
            username: u.username,
            displayName: u.displayName,
            avatarUrl: u.avatarUrl,
            points: pointsById.get(u.id) ?? null,
            postCount: u.postCount,
            followerCount: u.followerCount,
            createdAt: u.createdAt,
          }))
        );
      } catch {
        setHits([]);
        setSearchError("Search failed — check your connection and try again.");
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
    setGrantError(null);
  }

  async function distribute() {
    if (!selected || granting) return;
    const amt = Number(grantAmount);
    if (!Number.isInteger(amt) || amt < 1 || amt > maxGrant) return;
    const grantCurrency = currency;
    setGranting(true);
    setGrantError(null);
    try {
      // Same endpoint + error grammar as GiftPointsModal — records a
      // real PointGift row that computePointsForUser(s) sums in.
      const reason = grantReason.trim();
      // Green Diamonds go to the Vault ledger's own audited grant route.
      const endpoint =
        grantCurrency === "green" ? "/api/diamonds/rewards/grant" : "/api/points/gift";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recipientId: selected.id,
          amount: amt,
          ...(reason ? { context: reason } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof data.error === "string" ? data.error : "";
        throw new Error(
          GRANT_ERROR_COPY[code] ??
            (res.status === 429
              ? GRANT_ERROR_COPY.RATE_LIMITED
              : /\s/.test(code)
                ? code
                : `Grant failed (${res.status})`)
        );
      }
      setHistory((prev) =>
        [
          {
            id: `grant-${Date.now()}`,
            username: selected.username,
            amount: amt,
            reason: reason || "—",
            at: Date.now(),
            currency: grantCurrency,
          },
          ...prev,
        ].slice(0, 5)
      );
      // The Points tile shows Diamond Points; a Green grant doesn't move it.
      if (grantCurrency === "points") {
        setSelected({
          ...selected,
          points: selected.points != null ? selected.points + amt : null,
        });
      }
      setGrantReason("");
    } catch (err) {
      setGrantError((err as Error).message);
    } finally {
      setGranting(false);
    }
  }

  const grantNum = Number(grantAmount);
  const canGrant =
    !!selected &&
    Number.isInteger(grantNum) &&
    grantNum >= 1 &&
    grantNum <= maxGrant &&
    !granting;

  if (!canGift) {
    return (
      <p className="text-[13px] text-ink-300 leading-relaxed">
        Point grants are limited to accounts with the gift-points permission,
        and this admin account doesn&apos;t have it. The founder can enable it
        for you.
      </p>
    );
  }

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
          className="w-full h-10 rounded-[8px] bg-ink-900/60 border border-ink-700/70 pl-10 pr-10 text-[13px] text-white placeholder-ink-500 focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 hover:border-ink-600/80 transition"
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
        <div className="rounded-[8px] border border-ink-700/70 bg-ink-900/30 overflow-hidden">
          {searching ? (
            <div className="px-4 py-4 text-[12px] text-ink-400 inline-flex items-center gap-2">
              <Loader2 size={12} className="animate-spin" /> Searching…
            </div>
          ) : searchError ? (
            <div className="px-4 py-4 text-[12px] text-red-300">
              {searchError}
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
                    {u.points != null ? u.points.toLocaleString() : "—"} pts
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
            <StatTile
              label="Points"
              value={selected.points != null ? selected.points.toLocaleString() : "—"}
              tone="brand"
            />
            <StatTile label="Posts" value={selected.postCount.toLocaleString()} />
            <StatTile
              label="Followers"
              value={selected.followerCount.toLocaleString()}
            />
          </div>

          {/* Currency — Diamond Points (leaderboard) or Green Diamonds
              (the Vault's scan currency). Two ledgers, two endpoints. */}
          <div
            role="radiogroup"
            aria-label="Grant currency"
            className="mt-4 inline-flex rounded-[7px] border border-ink-700/80 bg-ink-950 p-0.5"
          >
            {(
              [
                { key: "points", label: "Diamond Points" },
                { key: "green", label: "Green Diamonds" },
              ] as const
            ).map((c) => (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={currency === c.key}
                onClick={() => {
                  setCurrency(c.key);
                  setGrantError(null);
                }}
                className={cn(
                  "h-7 px-3 rounded-[5px] text-[11.5px] font-extrabold transition",
                  currency === c.key
                    ? "bg-green-500/15 text-green-300"
                    : "text-ink-400 hover:text-white"
                )}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr_auto] gap-2 mt-2">
            <div className="relative">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={maxGrant}
                step={1}
                value={grantAmount}
                onChange={(e) => setGrantAmount(e.target.value)}
                className="w-full h-10 rounded-[7px] bg-ink-950 border border-ink-700/80 px-3 pr-10 text-[13px] font-extrabold tabular-nums text-white text-right focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 transition"
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-ink-400 uppercase tracking-wider pointer-events-none">
                {unit}
              </span>
            </div>
            <input
              type="text"
              value={grantReason}
              onChange={(e) => setGrantReason(e.target.value)}
              placeholder="Reason (e.g. founding member, contest winner)"
              maxLength={120}
              className="w-full h-10 rounded-[7px] bg-ink-950 border border-ink-700/80 px-3 text-[13px] text-white placeholder-ink-500 focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 transition"
            />
            <button
              type="button"
              onClick={distribute}
              disabled={!canGrant}
              className={cn(
                "h-10 px-4 rounded-[7px] text-[12px] font-extrabold tracking-tight inline-flex items-center justify-center gap-1.5 transition",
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

          {grantError && (
            <p className="text-[12px] text-red-300 leading-relaxed text-center mt-2">
              {grantError}
            </p>
          )}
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
                    +{h.amount.toLocaleString()}{" "}
                    {h.currency === "green" ? "Green Diamonds" : "pts"}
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
        <div className="rounded-[8px] border border-dashed border-ink-700/70 bg-ink-900/30 px-4 py-5 text-center text-[12px] text-ink-400">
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
    <div className="rounded-[7px] border border-ink-700/70 bg-ink-900/40 px-3 py-2">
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
