"use client";

// Bag Work — retro LED countdown that heats green → amber (<1h) → red (<5m)
// as the fuse burns down, with a blinking colon over a faint 88 ghost layer.
//   size="bare" — no container, just a small alarm-clock glyph + glowing
//                 digits; sits inline on the card's bottom row (default here).
//   size="sm"   — the compact chip (dark screen).
//   size="lg"   — the tall bomb-timer panel with a "TIME LEFT" eyebrow.

import { useEffect, useState } from "react";
import { AlarmClock } from "lucide-react";
import { cn } from "@/lib/utils";

const GHOST = "rgba(255,255,255,0.06)";
const pad = (n: number) => String(n).padStart(2, "0");
const BLINK = `@keyframes bwSeg{50%{opacity:.25}}.bw-seg{animation:bwSeg 1.05s steps(1) infinite}@media (prefers-reduced-motion:reduce){.bw-seg{animation:none}}`;

function renderDigits(display: string) {
  return display
    .split("")
    .map((ch, i) => (ch === ":" ? <span key={i} className="bw-seg">:</span> : <span key={i}>{ch}</span>));
}

export function DigitalClock({
  deadlineIso,
  size = "bare",
  className,
}: {
  deadlineIso: string;
  size?: "bare" | "sm" | "lg";
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const ms = Math.max(0, new Date(deadlineIso).getTime() - now);
  const done = ms <= 0;
  const critical = !done && ms < 5 * 60_000;
  const urgent = !done && ms < 3_600_000;

  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;

  const color = done ? "#6b7681" : critical ? "#ff5f56" : urgent ? "#fbbf24" : "#86efac";
  const glow = critical ? "rgba(255,95,86,0.85)" : urgent ? "rgba(251,191,36,0.8)" : "rgba(74,222,128,0.8)";

  // ≤5-char readout; MM:SS ticks like a fuse under an hour.
  const compact = d > 0 ? `${d}d ${pad(h)}h` : h > 0 ? `${pad(h)}:${pad(m)}` : `${pad(m)}:${pad(s)}`;
  const ghost = compact.replace(/[0-9]/g, "8");

  if (size === "bare") {
    return (
      <span
        role="timer"
        aria-label={`Time left: ${compact}`}
        title="Work window remaining"
        className={cn(
          "inline-flex shrink-0 select-none items-center gap-1 font-mono text-[15px] font-black leading-none tabular-nums",
          className
        )}
        style={{ letterSpacing: "0.04em", color }}
      >
        <style>{BLINK}</style>
        <AlarmClock size={12} strokeWidth={2.5} className="shrink-0" />
        <span className="relative inline-grid">
          <span aria-hidden className="col-start-1 row-start-1" style={{ color: GHOST }}>{ghost}</span>
          <span className="col-start-1 row-start-1" style={{ textShadow: done ? "none" : `0 0 8px ${glow}` }}>
            {renderDigits(compact)}
          </span>
        </span>
      </span>
    );
  }

  if (size === "sm") {
    const display = d > 0 ? `${d}d ${pad(h)}:${pad(m)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
    return (
      <span
        role="timer"
        aria-label={`Time left: ${display}`}
        title="Work window remaining"
        className={cn(
          "relative inline-grid select-none rounded-md bg-black/55 px-2 py-1 font-mono text-[12px] font-bold leading-none tabular-nums ring-1 ring-inset ring-white/10",
          className
        )}
        style={{ letterSpacing: "0.14em" }}
      >
        <style>{BLINK}</style>
        <span aria-hidden className="col-start-1 row-start-1" style={{ color: GHOST }}>{display.replace(/[0-9]/g, "8")}</span>
        <span className="col-start-1 row-start-1" style={{ color, textShadow: done ? "none" : `0 0 6px ${glow}` }}>
          {renderDigits(display)}
        </span>
      </span>
    );
  }

  // lg — tall bomb/alarm panel.
  const pulse = !done && (urgent || critical);
  const style = {
    "--bw-glow": glow,
    animationDuration: pulse ? (critical ? "0.7s" : "1.4s") : undefined,
  } as React.CSSProperties;

  return (
    <span
      role="timer"
      aria-label={`Time left: ${compact}`}
      title="Work window remaining"
      className={cn(
        "relative inline-flex flex-col items-center rounded-lg bg-black/70 px-3 py-2",
        !pulse && "ring-1 ring-inset ring-white/12",
        pulse && "bw-bomb",
        className
      )}
      style={style}
    >
      <style>{`@keyframes bwSeg{50%{opacity:.22}}.bw-seg{animation:bwSeg 1.05s steps(1) infinite}@keyframes bwBomb{0%,100%{box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}50%{box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),0 0 18px 1px var(--bw-glow)}}.bw-bomb{animation:bwBomb 1.3s ease-in-out infinite}@media (prefers-reduced-motion:reduce){.bw-seg,.bw-bomb{animation:none}}`}</style>
      <span
        className="mb-0.5 inline-flex items-center gap-1 font-mono text-[8.5px] font-extrabold uppercase leading-none tracking-[0.2em]"
        style={{ color, opacity: 0.85 }}
      >
        <AlarmClock size={9} strokeWidth={2.5} />
        {critical ? "Hurry" : "Time left"}
      </span>
      <span className="relative inline-grid select-none font-mono text-[24px] font-black leading-none tabular-nums" style={{ letterSpacing: "0.05em" }}>
        <span aria-hidden className="col-start-1 row-start-1" style={{ color: GHOST }}>{ghost}</span>
        <span className="col-start-1 row-start-1" style={{ color, textShadow: done ? "none" : `0 0 10px ${glow}, 0 0 22px ${glow}` }}>
          {renderDigits(compact)}
        </span>
      </span>
    </span>
  );
}
