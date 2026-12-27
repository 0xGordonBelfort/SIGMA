"use client";

// The small pieces the marketplace's three tabs share.

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { reducedNow } from "@/components/rewards/SignupAward";
import { ChartGrid } from "@/components/token/phone/ChartGrid";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { EmptyList } from "@/components/ui/EmptyList";
import { LootBox3D } from "@/components/ui/LootBox3D";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import { cn } from "@/lib/utils";
import type { Listed } from "./desk";
import m from "./market.module.css";
import type { Face, Person } from "./types";

const corner = (size: number) => Math.round(size * 0.22);

/** Somebody's @, or the short address of a wallet that is nobody's here. */
export const nameOf = (who: Person) => (who.wallet ? who.username : `@${who.username}`);

/** In the place of rows, while there are none: the list is being read, could not be, or
 *  has none. */
export function NoRows({ list, words }: { list: Listed<unknown>; words: string }) {
  if (list.waiting) return <WaitingRows />;
  return list.failed ? <ReadAgain onAgain={list.again} /> : <EmptyList words={words} />;
}

/** A diamond, in the tile every picture of ours has. */
export function GemTile({ tier, size }: { tier: DiamondTier; size: number }) {
  const { rgb, poster } = TIERS[tier];
  return (
    <span
      className={m.gem}
      style={{ width: size, height: size, borderRadius: corner(size), background: `radial-gradient(circle at 50% 44%, rgba(${rgb}, 0.4), rgba(${rgb}, 0.09) 80%), #060706` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={poster} alt="" />
    </span>
  );
}

/** Any of the three: the likeliest in front. */
export function AnyGemTile({ className }: { className?: string }) {
  return (
    <span className={cn(m.anyGem, className)}>
      {/* eslint-disable @next/next/no-img-element */}
      <img data-tier="blue" src={TIERS.blue.poster} alt="" />
      <img data-tier="gold" src={TIERS.gold.poster} alt="" />
      <span data-tier="green">
        <span className={m.shade} />
      </span>
      <img data-tier="green" src={TIERS.green.poster} alt="" />
      {/* eslint-enable @next/next/no-img-element */}
    </span>
  );
}

export function LootBox({ size, paused = false }: { size: number; paused?: boolean }) {
  return (
    <span className={m.box}>
      <LootBox3D size={size} paused={paused} />
    </span>
  );
}

export function BoxTile({ size }: { size: number }) {
  return (
    <span className={m.gem} style={{ width: size, height: size, borderRadius: corner(size), background: "radial-gradient(circle at 50% 44%, rgba(74, 222, 128, 0.34), rgba(74, 222, 128, 0.06) 80%), #060706" }}>
      <LootBox size={Math.round(size * 0.5)} paused />
    </span>
  );
}

/** The kind's own clip, turning on whatever ground it stands on. Its still holds the
 *  place until it plays, and for good where it may not. */
export function GemClip({ tier, size, className }: { tier: DiamondTier; size: number | string; className?: string }) {
  const clip = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLImageElement>(null);
  const [turning, setTurning] = useState(false);
  // The dark behind it comes with the gem: alone it is a black hole of its shape.
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (still.current?.complete) setHere(true); // Loaded before the page was awake.
    if (reducedNow()) return;
    clip.current?.play().then(
      () => setTurning(true),
      () => {} // Low Power Mode: the still stays.
    );
  }, []);
  const { video, poster } = TIERS[tier];
  return (
    <span className={cn(m.gemBox, className)} style={{ width: size, height: size }} aria-hidden="true">
      <span className={m.shade} style={{ opacity: here || turning ? 1 : 0 }} />
      <span className={m.clip}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={still} src={poster} alt="" onLoad={() => setHere(true)} style={{ opacity: turning ? 0 : 1 }} />
        <video ref={clip} src={`${video}.mp4`} muted loop playsInline preload="auto" style={{ opacity: turning ? 1 : 0 }} />
      </span>
    </span>
  );
}

/** The dark behind a gem drawn as one with its movement (that keeps its own inside). */
export function GemShade({ size, className }: { size: number; className?: string }) {
  return (
    <span className={cn(m.shadeOf, className)} style={{ width: size, height: size, margin: `${-size / 2}px 0 0 ${-size / 2}px` }} aria-hidden="true">
      <span className={m.shade} />
    </span>
  );
}

/** What stands where a token's chart does: something to look at, on the chart's dots. */
export function Stage({ height = 276, glow, children }: { height?: number; glow?: string; children: ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => setWidth(box.current?.clientWidth ?? 0), []);
  return (
    <div ref={box} className={m.stage} style={{ height }}>
      <svg width={width} height={height} aria-hidden="true">
        <ChartGrid id={id} width={width} height={height} />
      </svg>
      {glow ? <span className={m.glow} style={{ background: `radial-gradient(closest-side, rgba(${glow}, 0.26), rgba(${glow}, 0))` }} /> : null}
      {children}
    </div>
  );
}

/** A collection's picture, or a piece's: its own, or the figure a sample is drawn as. */
export function ArtTile({ face, imageUrl, chain = null, size }: { face: Face; imageUrl?: string | null; chain?: DexChain | null; size: number }) {
  return (
    <span className={m.art} style={{ width: size, height: size }}>
      <span className={m.artTile} style={{ borderRadius: corner(size) }}>
        <Art face={face} imageUrl={imageUrl} />
      </span>
      <ChainCorner chain={chain} size={Math.round(size * 0.44)} />
    </span>
  );
}

export function Art({ face, imageUrl }: { face: Face; imageUrl?: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (imageUrl) return <img src={imageUrl} alt="" className={m.artImg} />;
  const { ground, wash, disc, skin, hat, torso, tie, kind, eyes } = face;
  return (
    <svg viewBox="0 0 48 48" className={m.artImg} aria-hidden="true">
      <rect width="48" height="48" fill={ground} />
      <circle cx="6" cy="44" r="27" fill={wash[0]} />
      <circle cx="44" cy="5" r="21" fill={wash[1]} />
      <circle cx="33" cy="17" r="12" fill={disc} opacity=".85" />
      {kind === "card" ? (
        <g transform="rotate(-9 24 24)">
          <rect x="13" y="8" width="22" height="32" rx="3" fill={torso} />
          <rect x="15" y="10" width="18" height="17" rx="1.6" fill={disc} />
          <circle cx="24" cy="18.5" r="5.4" fill={tie} />
          <rect x="15.4" y="30" width="12" height="2.2" rx="1.1" fill={tie} opacity=".8" />
          <rect x="15.4" y="34" width="8" height="2.2" rx="1.1" fill={tie} opacity=".45" />
        </g>
      ) : kind === "waves" ? (
        <g>
          <path d="M0 30c8-6 14-6 22 0s18 6 26-1v19H0z" fill={torso} />
          <path d="M0 37c7-5 15-4 23 0s17 4 25-1v12H0z" fill={disc} opacity=".7" />
          <path d="M0 43c9-3 16-3 24 0s16 2 24-1v6H0z" fill={tie} opacity=".75" />
        </g>
      ) : (
        <g transform="translate(5 6) scale(1.6)" shapeRendering="crispEdges">
          {hat === "none" ? null : kind === "crown" ? (
            <path d="M6 8V3h2v2h3V2h2v3h3V3h2v5z" fill={hat} />
          ) : kind === "hood" ? (
            <path d="M4 5h2V3h12v2h2v14H4z" fill={hat} />
          ) : (
            <path d="M6 5h12v3h3v1H6z" fill={hat} />
          )}
          <rect x="6" y="8" width="12" height="11" fill={skin} />
          {eyes === "shades" ? (
            <path d="M5 11h14v3h-5v-2h-4v2H5z" fill="#0b0b10" />
          ) : eyes === "beam" ? (
            <>
              <rect x="8" y="12" width="2" height="2" fill="#fff" />
              <rect x="14" y="12" width="13" height="2" fill={tie} />
            </>
          ) : (
            <>
              <rect x="8" y="12" width="2" height="2" fill="#15131f" />
              <rect x="14" y="12" width="2" height="2" fill="#15131f" />
            </>
          )}
          <rect x="9" y="16" width="6" height="1" fill="#7a4b2e" />
          <rect x="5" y="19" width="14" height="8" fill={torso} />
          <rect x="11" y="19" width="2" height="8" fill={tie} />
        </g>
      )}
    </svg>
  );
}

/** The time, by the second; 0 until the page is up, which the server's is not. */
export function useNow(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "2d 4h", "4h 12m", "9:12". */
export function untilText(at: number, now: number): string {
  if (now === 0) return "\u00a0";
  const s = Math.max(0, Math.floor((at - now) / 1000));
  if (s >= 86_400) return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "2m", "3h", "1d". */
export function agoText(at: number, now: number): string {
  if (now === 0) return "\u00a0";
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)}d`;
}
