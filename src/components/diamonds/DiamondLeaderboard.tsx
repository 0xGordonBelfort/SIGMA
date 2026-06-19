"use client";

// DiamondLeaderboard — "Top 10 Diamond Point Holders", a seamless marquee carousel in
// the Sigma Terminal TrendingCueRail vocabulary: the ranked list is doubled and the
// flex track translates -50% on a slow linear loop (hover pauses). Each pill shows a
// profile picture + @handle + diamond count, ranked 1–10. Demo data only (front-end).
import { Gem, Trophy } from "lucide-react";
import { formatCount } from "@/lib/streams/format";

type Holder = { handle: string; diamonds: number };

const HOLDERS: Holder[] = [
  { handle: "titan", diamonds: 48920 },
  { handle: "nova", diamonds: 41330 },
  { handle: "apex", diamonds: 37650 },
  { handle: "zenith", diamonds: 33120 },
  { handle: "lumen", diamonds: 29870 },
  { handle: "vela", diamonds: 26540 },
  { handle: "orbital", diamonds: 22910 },
  { handle: "forge", diamonds: 19480 },
  { handle: "echo", diamonds: 16350 },
  { handle: "kairo", diamonds: 13720 },
];

export function DiamondLeaderboard() {
  // Doubled so the marquee can translate -50% and loop seamlessly.
  const loop = [...HOLDERS, ...HOLDERS];

  return (
    <section>
      <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-300">
        <Trophy size={13} className="text-green-400" />
        Top 10 Diamond Point Holders
      </div>

      <div className="group/marquee relative overflow-x-clip overflow-y-visible">
        <div
          className="flex w-max gap-2 group-hover/marquee:[animation-play-state:paused]"
          style={{ animation: "sigma-diamond-marquee 48s linear infinite" }}
        >
          {loop.map((h, i) => {
            const rank = (i % HOLDERS.length) + 1;
            return (
              <div
                key={i}
                className="relative flex h-14 w-[240px] shrink-0 items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800 px-2.5 transition-colors duration-150 hover:border-white/30"
              >
                <span className="w-5 shrink-0 text-center text-[14px] font-bold tabular-nums text-ink-500">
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
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-extrabold leading-tight text-white">
                    @{h.handle}
                  </span>
                  <span className="block truncate text-[11px] leading-tight text-ink-400">
                    Diamond holder
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-extrabold tabular-nums leading-tight text-green-300">
                  <Gem size={13} />
                  {formatCount(h.diamonds)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
