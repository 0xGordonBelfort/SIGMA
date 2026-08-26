"use client";

// TierDiamondVideo — the tier's animated NFT clip filling a framed square, for surfaces
// that showcase a single collectible diamond (the Buy modal + the listing-detail hero).
// The framed tier gem stays painted behind it as the fallback: shown until the clip can
// render a frame (onCanPlay / readyState gate — no empty-box flash), and kept under
// reduced motion, autoplay rejection (iOS Low Power), or a missing/undecodable source.
// Mirrors the house recipe used by the Vault chamber / cards / hero. FRONT-END.
import { useEffect, useRef, useState } from "react";
import { Gem } from "lucide-react";
import type { TierMeta } from "@/lib/diamonds/tiers";

export function TierDiamondVideo({
  tier,
  gemSize,
  className,
  gemOnly = false,
}: {
  tier: TierMeta;
  /** Fallback Gem size (px) — match the placeholder it replaces. */
  gemSize: number;
  className?: string;
  /** Skip the NFT clip entirely and show the house breathing-gem
   *  animation (founder 2026-08-24 — the semi modals' diamond drawer:
   *  the clips are placeholder footage there). Default false keeps
   *  every other mount playing the video. */
  gemOnly?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const showVideo = !gemOnly && !reducedMotion && !failed;

  // Reveal the clip once it actually plays: play() resolving means frames are rendering,
  // which is the reliable signal (a cached clip can fire `canplay` before React attaches
  // onCanPlay, and the mount-time readyState seed can miss it). A rejected play()
  // (iOS Low Power) or a missing/undecodable src falls back to the gem.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !showVideo) return;
    if (v.readyState >= 3) setReady(true);
    v.play().then(() => setReady(true), () => setFailed(true));
  }, [showVideo]);

  return (
    <div className={`relative grid h-full w-full place-items-center ${className ?? ""}`}>
      {/* framed tier gem — the fallback, painted until the clip can render a frame */}
      <span
        aria-hidden
        className={reducedMotion ? undefined : "animate-diamond-breathe"}
        style={{ color: `rgb(${tier.rgb})` }}
      >
        <Gem size={gemSize} />
      </span>
      {showVideo && (
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden
          onCanPlay={() => setReady(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
            ready ? "opacity-100" : "opacity-0"
          }`}
        >
          <source src={`${tier.video}.mp4`} type="video/mp4" />
          <source src={`${tier.video}.webm`} type="video/webm" />
        </video>
      )}
    </div>
  );
}
