"use client";

// One slide's picture, in the Punch card FRAME (gen.py tour_visual and
// tour_visual_w): a drawn chart, a capture, the vault clip, or the Connected
// apps marks. The frame sizes itself to the board's width at most, and to the
// room left above the card (see .frame in tour.module.css).
import Image from "next/image";
import { useCallback, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { XGlyph } from "@/components/onboarding/steps/icons";
import { APP_LOGO } from "@/lib/connected-apps/providers";
import s from "./tour.module.css";
import { FomoChart, GeoChart, ThesisGraph } from "./TourCharts";
import { VAULT_POSTER, VAULT_VIDEO, VISUALS, type SlideKey } from "./tourSlides";

const CHARTS = { trade: FomoChart, geo: GeoChart, thesis: ThesisGraph } as const;

/** The marks after X on the Connected apps picture, in the card's order. */
const APP_ART = ["chatgpt", "grok", "claude"] as const;

/** --max-w and --ratio, read by .frame. */
function frameVars(maxW: number, ratio: number): CSSProperties {
  return { "--max-w": `${maxW}px`, "--ratio": String(ratio) } as CSSProperties;
}

export function TourVisual({
  slideKey,
  wide,
  reducedMotion,
}: {
  slideKey: SlideKey;
  /** 600px and wider: the web board's sizes (the canvas's web tour). */
  wide: boolean;
  reducedMotion: boolean;
}) {
  const v = VISUALS[slideKey];

  if (v.kind === "chart") {
    const { w, h } = wide ? v.web : v.phone;
    const Chart = CHARTS[v.chart];
    return (
      <div className={s.frame} style={frameVars(w, w / h)}>
        <Chart w={w} h={h} />
      </div>
    );
  }

  if (v.kind === "apps") {
    // Connected apps: the four marks two by two, each in a large tile in the
    // perk icons' PUNCH_TILE treatment (.tile at the frame's scale), X first
    // as on the card. Square: 300 on phones, 400 from 600px. Decorative: the
    // card below names every app.
    const size = wide ? 400 : 300;
    return (
      <div className={cn(s.frame, s.frameFill)} style={frameVars(size, 1)} aria-hidden="true">
        <div className={s.appsArt}>
          <span className={s.appsArtTile}>
            <span className={s.appsArtMark}>
              <XGlyph />
            </span>
          </span>
          {APP_ART.map((id) => (
            <span key={id} className={s.appsArtTile}>
              <span className={s.appsArtMark}>
                <Image src={APP_LOGO[id].src} alt="" width={APP_LOGO[id].w} height={APP_LOGO[id].h} unoptimized />
              </span>
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (v.kind === "vault") {
    // FRAME with radius 28: 318 square on phones (the 358 column less 40),
    // 400 on the web. With reduced motion, the still.
    const size = wide ? 400 : 318;
    return (
      <div className={cn(s.frame, s.frameFill, s.frameVault)} style={frameVars(size, 1)}>
        {reducedMotion ? (
          <Image
            src={VAULT_POSTER}
            alt="The vault: a gold diamond"
            fill
            unoptimized
            className={s.fillMedia}
          />
        ) : (
          <VaultClip />
        )}
      </div>
    );
  }

  // A capture, whole, at its own aspect ratio: 358 wide on phones (300 for
  // MAXX AI), min(640, 440 × aspect) on the web.
  const ratio = v.w / v.h;
  const maxW = wide ? Math.min(640, Math.round(440 * ratio)) : v.phoneW;
  return (
    <div className={cn(s.frame, s.frameFill)} style={frameVars(maxW, ratio)}>
      <Image src={v.src} alt={v.alt} fill unoptimized className={s.fillMedia} />
    </div>
  );
}

/** The app's own vault clip (first 8 s of the gold scan): muted, looping and
 *  inline, so it may autoplay. The ref sets muted on the element itself, which
 *  iOS checks before it allows autoplay. */
function VaultClip() {
  const start = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return;
    el.muted = true;
    el.defaultMuted = true;
    const played = el.play();
    if (played) played.catch(() => {});
  }, []);
  return (
    <video
      ref={start}
      className={s.fillMedia}
      src={VAULT_VIDEO}
      poster={VAULT_POSTER}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      aria-label="The vault: a gold diamond turning"
    />
  );
}
