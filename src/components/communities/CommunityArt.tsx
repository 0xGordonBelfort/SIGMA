"use client";

// CommunityArt — the 1:1 art layer inside trending tiles + grid thumbs.
// Real token graphic when the launch has one (same vignette treatment so
// overlay text stays legible); otherwise the locked v9 mockup's seeded
// procedural canvas painters (deterministic per ticker — identical art on
// every load). Pure presentational; parents own borders/overlays/zoom.

import { useEffect, useRef } from "react";
import { mulberry32, seedFrom } from "@/lib/communities/demo";

interface ArtSpec {
  ticker: string;
  motif: string;
  hue: number;
}

function paintArt(canvas: HTMLCanvasElement, c: ArtSpec, tag: string) {
  const W = (canvas.width = 480);
  const H = (canvas.height = 480);
  const g = canvas.getContext("2d");
  if (!g) return;
  const rnd = mulberry32(seedFrom(`${c.ticker}-${tag}`));
  const hue = c.hue;
  const col = (s: number, l: number, a: number) => `hsla(${hue},${s}%,${l}%,${a})`;

  const base = g.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, `hsl(${hue},14%,9%)`);
  base.addColorStop(1, `hsl(${hue},10%,5%)`);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.5, H * 0.42, 10, W * 0.5, H * 0.42, W * 0.55);
  glow.addColorStop(0, col(70, 50, 0.14));
  glow.addColorStop(1, "transparent");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  if (c.motif === "grid") {
    g.strokeStyle = col(80, 55, 0.5);
    g.lineWidth = 1.4;
    const hor = H * 0.46;
    for (let i = 0; i <= 14; i++) {
      const x = W * 0.5 + (i - 7) * (W / 7);
      g.beginPath();
      g.moveTo(W * 0.5 + (i - 7) * 16, hor);
      g.lineTo(x, H);
      g.stroke();
    }
    for (let j = 0; j < 9; j++) {
      const y = hor + Math.pow(j / 8, 1.8) * (H - hor);
      g.globalAlpha = 0.25 + j * 0.08;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }
    g.globalAlpha = 1;
    const sun = g.createLinearGradient(0, hor - 90, 0, hor);
    sun.addColorStop(0, col(85, 65, 0.9));
    sun.addColorStop(1, col(85, 45, 0.15));
    g.fillStyle = sun;
    g.beginPath();
    g.arc(W * 0.5, hor, 76, Math.PI, 0);
    g.fill();
    g.fillStyle = `hsl(${hue},14%,7%)`;
    for (let s = 0; s < 4; s++) g.fillRect(W * 0.5 - 80, hor - 14 - s * 18, 160, 6 + s);
  } else if (c.motif === "candles") {
    const n = 11;
    const cw = W / n;
    let y = H * 0.66;
    for (let i = 0; i < n; i++) {
      const up = rnd() > 0.28;
      const bh = 26 + rnd() * 95;
      const x = i * cw + cw * 0.5;
      y += (up ? -1 : 1) * (8 + rnd() * 26);
      y = Math.max(H * 0.18, Math.min(H * 0.82, y));
      g.strokeStyle = up ? col(75, 60, 0.85) : "hsla(350,80%,64%,.8)";
      g.lineWidth = 2.4;
      g.beginPath();
      g.moveTo(x, y - bh * 0.5 - 16 - rnd() * 20);
      g.lineTo(x, y + bh * 0.5 + 16 + rnd() * 20);
      g.stroke();
      g.fillStyle = up ? col(75, 52, 0.9) : "hsla(350,75%,58%,.85)";
      g.shadowColor = up ? col(80, 60, 0.8) : "hsla(350,80%,60%,.6)";
      g.shadowBlur = 12;
      g.fillRect(x - cw * 0.27, y - bh * 0.5, cw * 0.54, bh);
      g.shadowBlur = 0;
    }
  } else if (c.motif === "gems") {
    const gem = (cx: number, cy: number, s: number, a: number, rot: number) => {
      g.save();
      g.translate(cx, cy);
      g.rotate(rot || 0);
      g.strokeStyle = col(80, 62, a);
      g.lineWidth = Math.max(1.4, s * 0.09);
      g.shadowColor = col(85, 60, a * 0.9);
      g.shadowBlur = s * 0.5;
      g.beginPath();
      g.moveTo(0, -s);
      g.lineTo(s * 0.75, -s * 0.33);
      g.lineTo(0, s * 0.83);
      g.lineTo(-s * 0.75, -s * 0.33);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(-s * 0.75, -s * 0.33);
      g.lineTo(s * 0.75, -s * 0.33);
      g.stroke();
      g.globalAlpha = a * 0.7;
      g.beginPath();
      g.moveTo(-s * 0.75, -s * 0.33);
      g.lineTo(0, s * 0.83);
      g.moveTo(s * 0.75, -s * 0.33);
      g.lineTo(0, s * 0.83);
      g.stroke();
      g.globalAlpha = 1;
      g.restore();
    };
    gem(W * 0.5, H * 0.46, 86, 0.95, 0);
    for (let i = 0; i < 9; i++)
      gem(rnd() * W, rnd() * H, 12 + rnd() * 30, 0.2 + rnd() * 0.4, (rnd() - 0.5) * 1.2);
  } else if (c.motif === "rings") {
    g.strokeStyle = col(75, 58, 0.5);
    for (let r = 30; r < W * 0.62; r += 40) {
      g.lineWidth = r % 80 < 40 ? 1.2 : 1.8;
      g.globalAlpha = 0.16 + 0.5 * (1 - r / (W * 0.62));
      g.beginPath();
      g.arc(W * 0.5, H * 0.5, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
    if (g.createConicGradient) {
      const wedge = g.createConicGradient(rnd() * 6, W * 0.5, H * 0.5);
      wedge.addColorStop(0, col(80, 60, 0.35));
      wedge.addColorStop(0.12, "rgba(0,0,0,0)");
      wedge.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = wedge;
      g.beginPath();
      g.arc(W * 0.5, H * 0.5, W * 0.62, 0, Math.PI * 2);
      g.fill();
    }
    for (let b = 0; b < 6; b++) {
      const a = rnd() * Math.PI * 2;
      const d = 50 + rnd() * 150;
      g.fillStyle = col(85, 68, 0.9);
      g.shadowColor = col(85, 65, 0.9);
      g.shadowBlur = 9;
      g.beginPath();
      g.arc(W * 0.5 + Math.cos(a) * d, H * 0.5 + Math.sin(a) * d, 3, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
    }
  } else if (c.motif === "wave") {
    for (let w = 0; w < 4; w++) {
      g.strokeStyle = col(78, 60, 0.22 + w * 0.18);
      g.lineWidth = 1.6 + w * 0.6;
      g.shadowColor = col(85, 60, 0.5);
      g.shadowBlur = w === 3 ? 9 : 0;
      g.beginPath();
      const amp = 20 + w * 18;
      const ph = rnd() * 6;
      const yb = H * (0.28 + w * 0.15);
      for (let x = 0; x <= W; x += 6) {
        const y = yb + Math.sin(x / 62 + ph) * amp + Math.sin(x / 24 + ph * 2) * amp * 0.3;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.shadowBlur = 0;
    }
  } else if (c.motif === "pixels") {
    const cell = 20;
    for (let y = 0; y < H; y += cell)
      for (let x = 0; x < W; x += cell) {
        const r = rnd();
        if (r > 0.82) {
          g.fillStyle = col(70, 18 + rnd() * 20, 0.8);
          g.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        }
        if (r > 0.965) {
          g.fillStyle = col(85, 60, 0.95);
          g.shadowColor = col(85, 60, 0.9);
          g.shadowBlur = 12;
          g.fillRect(x + 1, y + 1, cell - 2, cell - 2);
          g.shadowBlur = 0;
        }
      }
  } else {
    // sigma
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.strokeStyle = col(75, 55, 0.18);
    g.lineWidth = 3;
    g.font = `900 ${H * 1.05}px Inter,system-ui,sans-serif`;
    g.strokeText("Σ", W * 0.76, H * 0.56);
    g.fillStyle = col(80, 58, 0.9);
    g.shadowColor = col(85, 60, 0.8);
    g.shadowBlur = 30;
    g.font = `900 ${H * 0.62}px Inter,system-ui,sans-serif`;
    g.fillText("Σ", W * 0.38, H * 0.54);
    g.shadowBlur = 0;
    g.fillStyle = col(70, 50, 0.25);
    g.font = "700 26px ui-monospace,Menlo,monospace";
    for (let i = 0; i < 8; i++) g.fillText("Σ", rnd() * W, rnd() * H);
  }

  // Film grain + vignette (shared finish across every motif).
  for (let i = 0; i < 170; i++) {
    g.fillStyle = `rgba(255,255,255,${rnd() * 0.06})`;
    g.fillRect(rnd() * W, rnd() * H, 1.6, 1.6);
  }
  const vg = g.createRadialGradient(W * 0.5, H * 0.5, H * 0.34, W * 0.5, H * 0.5, W * 0.7);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, "rgba(0,0,0,.48)");
  g.fillStyle = vg;
  g.fillRect(0, 0, W, H);
}

export function CommunityArt({
  ticker,
  motif,
  hue,
  imageUrl,
  tag,
  className,
  loading = "lazy",
}: ArtSpec & {
  /** Real token graphic — used instead of procedural art when present. */
  imageUrl: string | null;
  /** Distinct seed per surface ("tile" vs "thumb") like the mockup. */
  tag: string;
  className?: string;
  /** "eager" for art that is on screen at first paint (a grid's first row),
   *  so it keeps the server-render preload; everything else waits until it
   *  is about to scroll in. */
  loading?: "lazy" | "eager";
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (imageUrl) return; // real art path renders an <img> instead
    const canvas = ref.current;
    if (canvas) paintArt(canvas, { ticker, motif, hue }, tag);
  }, [ticker, motif, hue, tag, imageUrl]);

  if (imageUrl) {
    return (
      <>
        {/* LAZY BY DEFAULT + ASYNC DECODE (2026-11-24, the Creators load
            investigation): these are the uploads' full-size originals (up
            to 15 MB, never resized), so every card's art was fetched and
            decoded on the main thread at mount, off-screen rows and the
            hidden dock views included. Off-screen art now waits until it is
            about to scroll in, and decoding stays off the main thread. A
            grid's FIRST ROW passes loading="eager": lazy turns off React's
            server-render preload for an image, and that row's art is the
            page's largest paint. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt=""
          aria-hidden
          loading={loading}
          decoding="async"
          className={className ?? "absolute inset-0 h-full w-full object-cover"}
        />
        {/* Same vignette finish as the painted art so overlays stay legible. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.48) 100%)",
          }}
        />
      </>
    );
  }

  return (
    <canvas
      ref={ref}
      aria-hidden
      className={className ?? "absolute inset-0 h-full w-full"}
    />
  );
}
