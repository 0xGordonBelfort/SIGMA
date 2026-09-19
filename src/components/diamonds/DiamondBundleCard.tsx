"use client";

// DiamondBundleCard — one rare-collectible listing (Gold / Blue / Green) in the
// Diamond Marketplace grid.
//
// SQUARE cue-card media (the locked AuctionCard / Creator Token shape), translucent
// green-black surface, translate-only hover lift, square Avatar
// footer. The media now shows the tier's reveal clip (IO-gated TierMediaVideo, object-cover
// solid); the framed gem that gently floats over a backdrop of blurred gems is the
// off-screen / reduced-motion / failed fallback. The content + palette are driven by
// the listing's TIER: the surface, the gem, the backdrop, the tier pill, and the Buy
// button all take the tier's accent colour (applied inline so Tailwind never purges a
// runtime colour). Below: the seller row, then price + a short→Buy hover-flip button.
import { memo, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Gem } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondActionsMenu, SHARE_MENU_ITEMS } from "./DiamondActionsMenu";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { formatSol } from "@/lib/diamonds/format";
import { makeReactionSource } from "@/lib/reaction-sources";
import { TIERS, serialTag, type TierMeta } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// Gate the per-card clip to the viewport (rootMargin pre-arms ~200px before scroll-in) so
// off-screen cards never decode — the grid can hold many listings but only three tiny clips
// (gold/blue/green) ever load, all cached after the first paint.
function useInView<T extends Element>() {
  const [inView, setInView] = useState(false);
  const obs = useRef<IntersectionObserver | null>(null);
  const ref = useCallback((node: T | null) => {
    obs.current?.disconnect();
    if (node && typeof IntersectionObserver !== "undefined") {
      obs.current = new IntersectionObserver(([e]) => setInView(e.isIntersecting), {
        rootMargin: "200px 0px",
      });
      obs.current.observe(node);
    }
  }, []);
  useEffect(() => () => obs.current?.disconnect(), []);
  return { ref, inView };
}

// The listing's tier reveal clip, filling the card media (object-cover, solid). It plays
// only while near the viewport; off-screen, blocked, or under reduced motion it shows the
// framed floating gem (the original card look). Mirrors the play().catch fallback used by
// the Vault/hero clips. Exported so the Collections landing's Diamonds rail card
// (TrendingDiamondCard) fills its square with the SAME real tier media, IO-gated — the
// marquee's off-screen cards stay paused instead of decoding all at once.
export function TierMediaVideo({ tier }: { tier: TierMeta }) {
  const { ref: ioRef, inView } = useInView<HTMLDivElement>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Mount the clip once the card first nears the viewport, then KEEP it mounted — just
  // play/pause + fade with visibility. Re-mounting on every scroll would re-decode the
  // clip and flash the gem back in.
  useEffect(() => {
    if (inView) setHasEntered(true);
  }, [inView]);

  const mountVideo = hasEntered && !reducedMotion && !failed;
  const showVideo = mountVideo && inView;

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (showVideo) v.play().catch(() => setFailed(true));
    else v.pause();
  }, [showVideo]);

  return (
    <div ref={ioRef} className="absolute inset-0">
      {/* REAL diamond art behind the clip — the actual tier still (a frame
          of the same mp4), so a card whose clip hasn't decoded, is paused
          off-screen, runs under reduced motion, or failed playback shows
          the REAL diamond instead of a glyph (founder 2026-08-09: "actual
          diamond images instead of placeholders"). The glowing Gem remains
          only as the last resort if the still itself can't load. */}
      <div className="absolute inset-0 grid place-items-center">
        <span
          className={reducedMotion ? undefined : "animate-diamond-float"}
          style={{ color: `rgb(${tier.rgb})`, filter: `drop-shadow(0 0 28px rgba(${tier.glowRgb},0.5))` }}
        >
          <Gem size={96} />
        </span>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={tier.poster}
        alt=""
        aria-hidden
        draggable={false}
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = "none";
        }}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      {mountVideo && (
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          poster={tier.poster}
          aria-hidden
          onError={() => setFailed(true)}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${showVideo ? "opacity-100" : "opacity-0"}`}
        >
          <source src={`${tier.video}.mp4`} type="video/mp4" />
          <source src={`${tier.video}.webm`} type="video/webm" />
        </video>
      )}
    </div>
  );
}

export const DiamondBundleCard = memo(function DiamondBundleCard({
  bundle,
  owned = false,
  onBuy,
}: {
  bundle: DiamondBundleVM;
  /** True once the viewer owns this listing — the Buy CTA becomes an owned state. */
  owned?: boolean;
  /** Buy CTA handler. Real settlement is wired later; the modal debits SOL locally. */
  onBuy?: (bundle: DiamondBundleVM) => void;
}) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: bcSolUsd } = useSolUsd();
  const askLabel =
    bcSolUsd != null ? `$${(bundle.priceSol * bcSolUsd).toFixed(2)}` : "—";
  const { seller, tier } = bundle;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;
  // Clip Studio in reaction mode over this listing (share menu → React).
  // The tier's animated NFT clip plays as the base when it loads; the
  // share line is the quote-card fallback.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  return (
    <div className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5">
      {/* Clickable region: media + seller. The Buy button lives outside it. */}
      <div className="relative">
        {/* ── Media (16:9) — tier-toned surface, floating tier gem ── */}
        <div
          className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700"
          style={{ background: t.cardBg }}
        >
          {/* blurred tier-gem backdrop — the hero's treatment, more + smaller gems */}
          <div aria-hidden className="absolute inset-0 overflow-hidden">
            <span className="absolute -right-3 top-1/2 -translate-y-1/2 blur-[5px]" style={{ color: ac(0.4) }}>
              <Gem size={104} fill="currentColor" />
            </span>
            <span className="absolute -bottom-5 -left-5 blur-md" style={{ color: ac(0.3) }}>
              <Gem size={78} fill="currentColor" />
            </span>
            <span className="absolute -top-7 left-[34%] blur-md" style={{ color: ac(0.25) }}>
              <Gem size={62} fill="currentColor" />
            </span>
            <span className="absolute top-[16%] left-[6%] blur-[4px]" style={{ color: ac(0.3) }}>
              <Gem size={42} fill="currentColor" />
            </span>
            <span className="absolute bottom-[14%] right-[24%] blur-[5px]" style={{ color: ac(0.25) }}>
              <Gem size={38} fill="currentColor" />
            </span>
          </div>

          {/* tier badge, bottom-right — bare text + hollow tier gem (no bubble), so it
              clears the centered diamond */}
          <div
            className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wide drop-shadow-[0_1px_5px_rgba(0,0,0,0.95)]"
            style={{ color: ac(1) }}
          >
            <Gem size={11} />
            {t.short}
          </div>

          {/* owned marker, top-left — shown once the viewer owns this piece */}
          {owned ? (
            <div
              className="absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-black shadow-[0_1px_6px_rgba(0,0,0,0.6)]"
              style={{ background: ac(0.95) }}
            >
              <Check size={10} strokeWidth={3} />
              Owned
            </div>
          ) : null}

          {/* the tier's reveal clip, filling the media (falls back to the framed gem) */}
          <TierMediaVideo tier={t} />
        </div>

        {/* ── Seller row — larger avatar + @handle, gold check + Delta badge ── */}
        <div className="mt-2.5 flex min-w-0 items-center gap-2.5 px-0.5">
          <Avatar
            src={seller.avatarUrl}
            alt={seller.displayName ?? seller.username}
            size={40}
            className="shrink-0 ring-1 ring-ink-700"
          />
          <div className="flex min-w-0 flex-1 items-center text-[14px] font-semibold leading-tight text-ink-100">
            <span className="truncate">@{seller.username}</span>
            {seller.badges?.length ? (
              <BadgeRow badges={seller.badges} size={14} max={2} />
            ) : null}
          </div>
          {/* share menu — sits above the stretched card link (z-10) so it's clickable, and
              its trigger stopPropagation()s so it never fires the listing navigation. */}
          <div className="relative z-10 shrink-0">
            <DiamondActionsMenu
              items={SHARE_MENU_ITEMS}
              share={{
                title: `${t.label} ${serialTag(bundle.serial)}`,
                subtitle: `${askLabel} ask · @${seller.username}`,
                avatarUrl: seller.avatarUrl,
                emoji: "💎",
                message: `${t.label} ${serialTag(bundle.serial)} · ${askLabel} ask`,
                path: `/diamonds/${bundle.id}`,
              }}
              onReact={() =>
                setReactSource(
                  makeReactionSource({
                    id: bundle.id,
                    title: `${t.label} ${serialTag(bundle.serial)}`,
                    videoUrl: `${t.video}.mp4`,
                    postText: `${t.label} ${serialTag(bundle.serial)} · ${askLabel} ask`,
                    author: {
                      username: seller.username,
                      displayName: seller.displayName,
                      avatarUrl: seller.avatarUrl,
                    },
                  })
                )
              }
            />
          </div>
        </div>

        {/* Stretched link over media + seller → listing detail. */}
        <Link
          href={`/diamonds/${bundle.id}`}
          aria-label={`${t.label} ${serialTag(bundle.serial)} from @${seller.username}${bcSolUsd != null ? ` for ${askLabel}` : ""}`}
          className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        />
      </div>

      {/* ── Price + tier label + short→Buy hover-flip button ── */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <div className="leading-tight">
          <div className="flex items-baseline gap-1">
            <span className="text-[15px] font-extrabold tabular-nums text-white">
              {askLabel}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] font-semibold tabular-nums" style={{ color: ac(0.9) }}>
            {t.label} · {serialTag(bundle.serial)}
          </div>
        </div>
        {owned ? (
          // Owned — non-interactive tier-tinted indicator (no Buy CTA).
          <div
            aria-label={`${t.label} is in your collection`}
            className="inline-flex h-9 min-w-[92px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-bold"
            style={{ color: ac(1), background: ac(0.12), boxShadow: `inset 0 0 0 1px ${ac(0.28)}` }}
          >
            <Check size={14} strokeWidth={3} />
            Owned
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onBuy?.(bundle)}
            aria-label={`Buy ${t.label}${bcSolUsd != null ? ` for ${askLabel}` : ""}`}
            className="group/buy relative inline-flex h-9 min-w-[92px] shrink-0 items-center justify-center overflow-hidden rounded-lg px-3.5 text-[13px] font-bold transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            style={{ color: ac(1), background: ac(0.15), boxShadow: `inset 0 0 0 1px ${ac(0.3)}` }}
          >
            {/* hover tint (behind the label) */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-150 group-hover/buy:opacity-100"
              style={{ background: ac(0.18) }}
            />
            {/* default: the tier */}
            <span className="relative inline-flex items-center gap-1 transition-opacity duration-150 group-hover/buy:opacity-0">
              <Gem size={13} />
              {t.short}
            </span>
            {/* hover: Buy */}
            <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover/buy:opacity-100">
              Buy
            </span>
          </button>
        )}
      </div>

      {/* Clip Studio in reaction mode — share menu → React. Lazy until
          the first open, so the grid's many cards pay no cost. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </div>
  );
});
