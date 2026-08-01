"use client";

// DiamondLeaderboard — "Top 10 Diamond Point Holders", a seamless marquee carousel in
// the Sigma Terminal TrendingCueRail vocabulary: the ranked list is doubled and the
// flex track translates -50% on a slow linear loop that NEVER pauses. Each pill shows a
// profile picture + @handle + diamond count, ranked 1–10. Demo data only (front-end).
// Hovering opens a profile card that tracks its (still-moving) pill — the carousel keeps
// rotating; the popover follows the card via DiamondProfileCard's rAF re-measure loop.
import { Gem, Trophy } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DEMO_MODE } from "@/lib/demoMode";
import { getPersonaByHandle } from "@/lib/mock-content";
import { DiamondProfileCard } from "./DiamondProfileCard";
import { formatCount } from "@/lib/streams/format";

type Holder = { handle: string; diamonds: number; verified: boolean };

// Gold founder check + Delta affiliate badge, shown together (matches the rest of
// the marketplace).
const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

// Fixture holders — a DEMO_MODE seam (demoMode.ts contract): the real beta
// shows the honest empty strip until a real leaderboard feeds this rail.
//
// THE HANDLES ARE THE SHARED PERSONAS, in the same order as the Diamond
// POINTS board (/api/points/leaderboard's demo cohort). Green Diamonds and
// PTS are different currencies, so the NUMBERS are their own — but the
// people, and the order they rank in, must agree with every other board in
// the demo. This rail used to run its own cast (titan / nova / apex …) who
// appeared nowhere else in the app: a viewer who clicked one found nothing,
// and the "top holder" was a stranger.
//
// Rank order below == PERSONAS sorted by `points` desc, which is exactly how
// the points board ranks them. `verified` = the persona actually carries a
// badge, so the gold check on this rail matches the badges on their posts.
const DIAMOND_RANKS: Array<{ handle: string; diamonds: number }> = [
  { handle: "tobimakes", diamonds: 48_920 },
  { handle: "shippingdaily", diamonds: 41_330 },
  { handle: "kirawave", diamonds: 37_650 },
  { handle: "junodelta", diamonds: 33_120 },
  { handle: "leofounder", diamonds: 29_870 },
  { handle: "ariascout", diamonds: 26_540 },
  { handle: "ashbuilds", diamonds: 22_910 },
  { handle: "ronanmint", diamonds: 19_480 },
  // Audience extras, below every hero — same pool the live-room grids use.
  { handle: "miradev", diamonds: 16_350 },
  { handle: "echofm", diamonds: 13_720 },
];

const HOLDERS: Holder[] = DIAMOND_RANKS.map((r) => ({
  handle: r.handle,
  diamonds: r.diamonds,
  verified: (getPersonaByHandle(r.handle)?.badges.length ?? 0) > 0,
}));

export function DiamondLeaderboard() {
  // Fixture holders render only under DEMO_MODE — the real beta shows the
  // honest empty strip (the DiamondsRail grammar) until real ranks exist.
  const holders = DEMO_MODE ? HOLDERS : [];
  // Doubled so the marquee can translate -50% and loop seamlessly.
  const loop = [...holders, ...holders];

  return (
    <section>
      <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-300">
        <Trophy size={13} className="text-green-400" />
        Top 10 Diamond Leaderboard
      </div>

      {/* Honest prod empty state (DEMO_MODE off) — the DiamondsRail empty-strip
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
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`https://picsum.photos/seed/${h.handle}-pfp/120/120`}
                    alt=""
                    aria-hidden
                    className="h-full w-full object-cover"
                  />
                </span>
                <span className="flex min-w-0 flex-1 items-center text-[13px] font-extrabold text-white">
                  <span className="truncate">@{h.handle}</span>
                  {h.verified && <BadgeRow badges={VERIFIED_BADGES} size={12} max={2} />}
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
