"use client";

// DiamondLeaderboard — "Top 10 Diamond Point Holders", a seamless marquee carousel in
// the Sigma Terminal TrendingCueRail vocabulary: the ranked list is doubled and the
// flex track translates -50% on a slow linear loop that NEVER pauses. Each pill shows a
// profile picture + @handle + diamond count, ranked 1–10. Demo data only (front-end).
// Hovering opens a profile card that tracks its (still-moving) pill — the carousel keeps
// rotating; the popover follows the card via DiamondProfileCard's rAF re-measure loop.
import { Gem, Trophy } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { DEMO_DIAMOND_HOLDINGS, cohortIdentity } from "@/lib/diamonds/demoCohort";
import { DiamondProfileCard } from "./DiamondProfileCard";
import { formatCount } from "@/lib/streams/format";

type Holder = {
  handle: string;
  diamonds: number;
  verified: boolean;
  avatarUrl: string | null;
  badges: UserBadge[];
};

// Gold founder check + Delta affiliate badge, shown together (matches the rest of
// the marketplace). Fallback only — a cohort member wears their OWN badges.
const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

// Fixture holders — they follow the viewer's demo switch: with it off the
// rail shows the honest empty strip until a real leaderboard feeds it.
//
// The ranks themselves now live in lib/diamonds/demoCohort so the Vault's hover
// cards and any other "@x holds N diamonds" surface read the SAME number — this
// rail used to be the only place the figure existed, and the hover card that
// opened off it invented its own from a hash of the handle.
//
// Built at call time, never at import: [] with the switch off.
function demoHolders(demo: boolean): Holder[] {
  if (!demo) return [];
  return DEMO_DIAMOND_HOLDINGS.map((r) => {
    const identity = cohortIdentity(r.handle, demo);
    return {
      handle: r.handle,
      diamonds: r.diamonds,
      verified: (identity?.badges.length ?? 0) > 0,
      avatarUrl: identity?.avatarUrl ?? null,
      badges: identity?.badges ?? VERIFIED_BADGES,
    };
  });
}

export function DiamondLeaderboard() {
  // Fixture holders render only with the viewer's demo switch on — otherwise
  // the honest empty strip (the DiamondsRail grammar) until real ranks exist.
  const demo = useDemoMode();
  const holders = demoHolders(demo);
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
          No collectors ranked yet — earn Green Diamonds to claim a spot.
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
                demo
                className="relative flex h-14 w-[240px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-ink-800 pl-1.5 pr-2.5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 hover:border-white/30 active:scale-[0.98]"
              >
                <span className="w-3.5 shrink-0 text-center text-[12px] font-bold tabular-nums text-ink-500">
                  {rank}
                </span>
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-950 ring-1 ring-inset ring-white/10">
                  {/* The persona's OWN avatar — the same face this handle
                      wears on the timeline, in live rooms and on the Vault's
                      reveal feed. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={h.avatarUrl ?? `https://picsum.photos/seed/${h.handle}-pfp/120/120`}
                    alt=""
                    aria-hidden
                    className="h-full w-full object-cover"
                  />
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
