"use client";

// DiamondHero — the featured banner atop the Diamond Marketplace, in the Live page's
// LiveHero vocabulary: a green blurred-gem backdrop behind the headline + stats, and
// on the right a wide 16:9 "video box" (like a live-stream preview) that cycles
// between the three tiers (Gold / Blue / Green), each tier's animated NFT reveal clip
// filling the box edge-to-edge (object-cover, solid) with its label in the bottom-right.
// Clips crossfade by fading the incoming one in over the outgoing one (no background
// flash); a missing clip falls back to the placeholder gem over the green energy.
import { useEffect, useRef, useState } from "react";
import { Gem } from "lucide-react";
import { formatCount } from "@/lib/streams/format";
import { formatSol } from "@/lib/diamonds/format";
import { TIER_LIST, type TierMeta } from "@/lib/diamonds/tiers";
import type { DiamondMarketStats } from "@/lib/diamonds/types";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

const GREEN = "74,222,128";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
        {label}
      </span>
      <span className="text-base font-extrabold tabular-nums text-white lg:text-lg">
        {value}
      </span>
    </div>
  );
}

// One tier's reveal clip, filling the preview box edge-to-edge (object-cover, solid —
// the clip's own background fills the frame). Falls back to the placeholder gem over the
// box's green energy if it can't play / under reduced motion.
function HeroTierVideo({ tier, reducedMotion }: { tier: TierMeta; reducedMotion: boolean }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (reducedMotion) return;
    // autoPlay's play() rejection (iOS Low Power Mode / "Auto-Play: Never" / data-saver)
    // never reaches onError, so kick it imperatively and fall back to the gem on reject.
    // (Mirrors the Vault's TierRevealVideo.)
    ref.current?.play().catch(() => setFailed(true));
  }, [reducedMotion]);

  // Reduced motion → a still gem (no autoplay loop). Also the error fallback.
  if (reducedMotion || failed) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={reducedMotion ? undefined : "animate-diamond-float"} style={{ color: `rgb(${tier.rgb})` }}>
          <Gem size={72} />
        </span>
      </div>
    );
  }
  return (
    <video
      ref={ref}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden
      onError={() => setFailed(true)}
      className="absolute inset-0 h-full w-full object-cover"
    >
      <source src={`${tier.video}.mp4`} type="video/mp4" />
      <source src={`${tier.video}.webm`} type="video/webm" />
    </video>
  );
}

// The wide video box on the right — cycles the three tiers' reveal clips.
function TierShowcase() {
  const [idx, setIdx] = useState(0);
  const prevIdxRef = useRef(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion) return; // honor reduced motion: hold on one static tier, no cycling
    const iv = setInterval(() => {
      setIdx((i) => {
        prevIdxRef.current = i; // keep the outgoing tier painted behind the incoming one
        return (i + 1) % TIER_LIST.length; // during the crossfade so no background flashes
      });
    }, 2600);
    return () => clearInterval(iv);
  }, [reducedMotion]);
  const prevIdx = prevIdxRef.current;

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-ink-700 bg-black shadow-[0_16px_50px_-12px_rgba(0,0,0,0.7)]">
      {/* green blurred background energy inside the box */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ background: `radial-gradient(70% 80% at 50% 45%, rgba(${GREEN},0.18), transparent 70%)` }}
      />
      <div aria-hidden className="absolute inset-0 overflow-hidden">
        <span className="absolute -right-6 top-1/2 -translate-y-1/2 blur-[10px]" style={{ color: `rgba(${GREEN},0.34)` }}>
          <Gem size={220} fill="currentColor" />
        </span>
        <span className="absolute -left-6 -bottom-6 blur-lg" style={{ color: `rgba(${GREEN},0.22)` }}>
          <Gem size={150} fill="currentColor" />
        </span>
      </div>

      {/* cycling tier clips — the incoming clip crossfades in OVER the outgoing one (kept
          painted behind it via z-index) so the box never flashes its background mid-swap.
          Per-clip scrim + label so they dissolve together with the video. */}
      {TIER_LIST.map((t, i) => {
        const active = i === idx;
        const prev = i === prevIdx && prevIdx !== idx;
        return (
          <div
            key={t.tier}
            className={`absolute inset-0 transition-opacity duration-700 ${
              active || prev ? "opacity-100" : "opacity-0"
            }`}
            style={{ zIndex: active ? 20 : prev ? 10 : 0 }}
          >
            <HeroTierVideo tier={t} reducedMotion={reducedMotion} />
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/55 to-transparent" />
            <span
              className="absolute bottom-3 right-4 text-[13px] font-extrabold uppercase tracking-[0.18em] drop-shadow-[0_1px_8px_rgba(0,0,0,0.9)]"
              style={{ color: `rgb(${t.rgb})` }}
            >
              {t.label}
            </span>
          </div>
        );
      })}

      {/* preview chrome — above the clips */}
      <div className="absolute left-3 top-3 z-30 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white/90 backdrop-blur-md">
        <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
        Preview
      </div>
      <div className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5">
        {TIER_LIST.map((t, i) => (
          <span
            key={t.tier}
            className="h-1.5 rounded-full transition-all duration-300"
            style={{
              width: i === idx ? 16 : 6,
              background: i === idx ? `rgb(${t.rgb})` : "rgba(255,255,255,0.3)",
            }}
          />
        ))}
      </div>
    </div>
  );
}

export function DiamondHero({ stats }: { stats: DiamondMarketStats }) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: heroSolUsd } = useSolUsd();
  return (
    <section className="relative overflow-hidden rounded-3xl border border-ink-800 bg-black">
      {/* ── Green blurred gem backdrop (the original energy) ── */}
      <div aria-hidden className="absolute inset-0 overflow-hidden">
        <span className="absolute right-[19%] top-1/2 -translate-y-1/2 blur-[6px]" style={{ color: `rgba(${GREEN},0.5)` }}>
          <Gem size={300} fill="currentColor" />
        </span>
        <span className="absolute right-[2%] top-[6%] blur-[8px]" style={{ color: `rgba(${GREEN},0.38)` }}>
          <Gem size={170} fill="currentColor" />
        </span>
        <span className="absolute right-[44%] bottom-[-8%] blur-md" style={{ color: `rgba(${GREEN},0.34)` }}>
          <Gem size={210} fill="currentColor" />
        </span>
        <span className="absolute left-[-2%] top-[-12%] blur-lg" style={{ color: `rgba(${GREEN},0.24)` }}>
          <Gem size={230} fill="currentColor" />
        </span>
      </div>
      {/* radial green lift + left-darkening scrim for legibility */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ background: `radial-gradient(70% 120% at 84% 50%, rgba(${GREEN},0.16), transparent 62%)` }}
      />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-black/88 via-black/45 to-transparent" />

      <div className="relative z-10 grid grid-cols-1 items-center gap-8 px-8 py-7 sm:py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-12 lg:px-14 lg:py-10">
        {/* LEFT — headline + stats */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span
              className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide backdrop-blur-md"
              style={{ color: `rgb(${GREEN})`, background: `rgba(${GREEN},0.1)`, boxShadow: `inset 0 0 0 1px rgba(${GREEN},0.3)` }}
            >
              <Gem size={12} fill="currentColor" />
              Rare collectibles
            </span>
            <h1 className="text-3xl font-extrabold leading-[1.03] text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.7)] lg:text-5xl">
              Sigma Diamonds
            </h1>
            <p className="max-w-md text-sm font-medium text-ink-300">
              Reveal rare Gold, Blue &amp; Green diamonds in The Vault — then trade
              them here in dollars.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            {/* No listings → no floor: "—", never a $0.00 price level. */}
            <Stat
              label="Floor"
              value={
                heroSolUsd != null && stats.listings > 0
                  ? `$${(stats.floorSol * heroSolUsd).toFixed(2)}`
                  : "—"
              }
            />
            <Stat
              label="24h volume"
              value={
                heroSolUsd != null && stats.volume24hSol != null
                  ? `$${(stats.volume24hSol * heroSolUsd).toFixed(2)}`
                  : "—"
              }
            />
            <Stat label="Listings" value={formatCount(stats.listings)} />
          </div>
        </div>

        {/* RIGHT — wide video box cycling the three tiers (placeholder) */}
        <div className="hidden lg:block">
          <TierShowcase />
        </div>
      </div>
    </section>
  );
}
