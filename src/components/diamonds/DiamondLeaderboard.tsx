"use client";

// DiamondLeaderboard — "Top 10 Diamond Point Holders", a seamless marquee carousel in
// the Sigma Terminal TrendingCueRail vocabulary: the ranked list is doubled and the
// flex track translates -50% on a slow linear loop (hover pauses). Each pill shows a
// profile picture + @handle + diamond count, ranked 1–10. Demo data only (front-end).
import { useCallback, useRef, useState } from "react";
import { Gem, Trophy } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DiamondProfileCard } from "./DiamondProfileCard";
import { formatCount } from "@/lib/streams/format";

type Holder = { handle: string; diamonds: number; verified: boolean };

// Gold founder check + Delta affiliate badge, shown together (matches the rest of
// the marketplace).
const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

const HOLDERS: Holder[] = [
  { handle: "titan", diamonds: 48920, verified: true },
  { handle: "nova", diamonds: 41330, verified: true },
  { handle: "apex", diamonds: 37650, verified: true },
  { handle: "zenith", diamonds: 33120, verified: true },
  { handle: "lumen", diamonds: 29870, verified: true },
  { handle: "vela", diamonds: 26540, verified: true },
  { handle: "orbital", diamonds: 22910, verified: false },
  { handle: "forge", diamonds: 19480, verified: false },
  { handle: "echo", diamonds: 16350, verified: false },
  { handle: "kairo", diamonds: 13720, verified: false },
];

export function DiamondLeaderboard() {
  // Doubled so the marquee can translate -50% and loop seamlessly.
  const loop = [...HOLDERS, ...HOLDERS];

  // Freeze the marquee while any card's hover-card is open so the hovered card
  // can't scroll out from under its popover. A counter (not a boolean) survives
  // fast card→card moves, where one card's debounced close lands after the next
  // card has already opened.
  const openCount = useRef(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const handleOpenChange = useCallback((isOpen: boolean) => {
    openCount.current = Math.max(0, openCount.current + (isOpen ? 1 : -1));
    setPopoverOpen(openCount.current > 0);
  }, []);
  // Pause whenever the pointer is over the strip OR a hover-card is open (the
  // card stays put so its popover can't drift). Driven by inline style rather
  // than a Tailwind arbitrary class so it never depends on JIT class generation.
  const paused = hovered || popoverOpen;
  // Freeze the track *synchronously* on enter — the container's onMouseEnter
  // fires before the entered card's, so the card is already stationary by the
  // time its popover measures it (no pre-pause drift, even where rAF is idle).
  // React reconciles the same animationPlayState on the next render.
  const freezeNow = () => {
    setHovered(true);
    if (trackRef.current) trackRef.current.style.animationPlayState = "paused";
  };

  return (
    <section>
      <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-300">
        <Trophy size={13} className="text-green-400" />
        Top 10 Diamond Leaderboard
      </div>

      <div
        className="relative overflow-x-clip overflow-y-visible"
        onMouseEnter={freezeNow}
        onMouseLeave={() => setHovered(false)}
      >
        <div
          ref={trackRef}
          className="flex w-max gap-2"
          style={{
            animation: "sigma-diamond-marquee 48s linear infinite",
            animationPlayState: paused ? "paused" : "running",
          }}
        >
          {loop.map((h, i) => {
            const rank = (i % HOLDERS.length) + 1;
            return (
              <DiamondProfileCard
                key={i}
                handle={h.handle}
                verified={h.verified}
                diamonds={h.diamonds}
                onOpenChange={handleOpenChange}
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
    </section>
  );
}
