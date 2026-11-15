"use client";

// DiamondLeaderboard — "Top 10 Diamond Point Holders", a seamless marquee carousel in
// the Sigma Terminal TrendingCueRail vocabulary: the ranked list is doubled and the
// flex track translates -50% on a slow linear loop that NEVER pauses. Each pill shows a
// profile picture + @handle + Diamond Points, ranked 1–10. REAL ranks: GET
// /api/points/leaderboard?limit=10 — the same 60s-cached board the /leaderboard page and
// DiamondLeaderboardPanel read, with the demo cohort merged in SERVER-side only when the
// viewer's demo switch is on (so the rail and the full board can never disagree).
// Hovering opens a profile card that tracks its (still-moving) pill — the carousel keeps
// rotating; the popover follows the card via DiamondProfileCard's rAF re-measure loop.
import { useEffect, useState } from "react";
import { Gem, Trophy } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cohortIdentity } from "@/lib/diamonds/demoCohort";
import { isDemoCohortHandle } from "@/lib/mock-content";
import { DiamondProfileCard } from "./DiamondProfileCard";
import { formatCount } from "@/lib/streams/format";

type Holder = {
  handle: string;
  diamonds: number;
  verified: boolean;
  avatarUrl: string | null;
  badges: UserBadge[];
  /** A demo-cohort persona — no real profile row to navigate to. */
  fixture: boolean;
};

/** Mirrors GET /api/points/leaderboard's `top` rows (redeclared, never imported
 *  from the route — the house pattern; see DiamondLeaderboardPanel). */
interface LeaderboardRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
}

const LIMIT = 10;

// Gold founder check + Delta affiliate badge, shown together (matches the rest of
// the marketplace). Fallback only — a cohort member wears their OWN badges.
const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

// Rows → pills. A cohort persona (only ever present with the demo switch on — the
// route merges them server-side) wears its OWN identity and badges; a real account
// shows its own avatar and no invented badges. Zero-point rows are not "ranked".
function toHolders(rows: LeaderboardRow[], demo: boolean): Holder[] {
  return rows
    .filter((r) => r.points > 0)
    .map((r) => {
      const fixture = isDemoCohortHandle(r.username, demo);
      const identity = fixture ? cohortIdentity(r.username, demo) : null;
      return {
        handle: r.username,
        diamonds: r.points,
        verified: fixture && (identity?.badges.length ?? 0) > 0,
        avatarUrl: identity?.avatarUrl ?? r.avatarUrl,
        badges: identity?.badges ?? VERIFIED_BADGES,
        fixture,
      };
    });
}

export function DiamondLeaderboard() {
  // The switch only decides how a row renders; WHICH rows exist is the route's
  // call (it merges the cohort from the same switch). Refetch when it flips.
  const demo = useDemoMode();
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/points/leaderboard?limit=${LIMIT}`, {
      cache: "no-store",
      signal: ac.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { top?: LeaderboardRow[] }) => {
        setRows(Array.isArray(d.top) ? d.top : []);
      })
      .catch(() => {
        // Honest empty strip on a failed read — never a plausible fake board.
        if (!ac.signal.aborted) setRows([]);
      });
    return () => ac.abort();
  }, [demo]);
  const holders = toHolders(rows, demo);
  // Doubled so the marquee can translate -50% and loop seamlessly.
  const loop = [...holders, ...holders];

  return (
    <section>
      <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-300">
        <Trophy size={13} className="text-green-400" />
        Top 10 Diamond Leaderboard
      </div>

      {/* Honest empty state (demo switch off) — the DiamondsRail empty-strip
          grammar. Otherwise: the carousel never pauses — hovering opens a
          profile card that tracks its still-moving pill (see
          DiamondProfileCard's rAF loop). */}
      {holders.length === 0 ? (
        <p className="py-10 text-sm text-ink-500">
          No collectors ranked yet — earn Diamond Points to claim a spot.
        </p>
      ) : (
      <div className="relative overflow-x-clip overflow-y-visible">
        <div
          className="flex w-max gap-2"
          style={{ animation: "sigma-diamond-marquee 48s linear infinite" }}
        >
          {loop.map((h, i) => {
            const rank = (i % holders.length) + 1;
            return (
              <DiamondProfileCard
                key={i}
                handle={h.handle}
                verified={h.verified}
                diamonds={h.diamonds}
                demo={h.fixture}
                className="relative flex h-14 w-[240px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-ink-800 pl-1.5 pr-2.5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 hover:border-white/30 active:scale-[0.98]"
              >
                <span className="w-3.5 shrink-0 text-center text-[12px] font-bold tabular-nums text-ink-500">
                  {rank}
                </span>
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-950 ring-1 ring-inset ring-white/10">
                  {/* The persona's OWN avatar — the same face this handle
                      wears on the timeline, in live rooms and on the Vault's
                      reveal feed. */}
                  {h.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={h.avatarUrl}
                      alt=""
                      aria-hidden
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span aria-hidden className="text-[13px] font-extrabold uppercase text-ink-400">
                      {h.handle.slice(0, 1)}
                    </span>
                  )}
                </span>
                <span className="flex min-w-0 flex-1 items-center text-[13px] font-extrabold text-white">
                  <span className="truncate">@{h.handle}</span>
                  {h.verified && <BadgeRow badges={h.badges} size={12} max={2} />}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[15px] font-black tabular-nums leading-none text-green-300">
                  <Gem size={15} />
                  {formatCount(h.diamonds)}
                </span>
              </DiamondProfileCard>
            );
          })}
        </div>
      </div>
      )}
    </section>
  );
}
