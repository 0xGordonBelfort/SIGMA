"use client";

// SuperChatCelebration — the diamond-reward beat fired when a Super Chat is
// sent. FRAME-SCOPED (absolute inset-0, NOT portaled to document.body) so the
// burst erupts over the bonding curve / top of the phone frame instead of the
// whole browser window. Replicates the old room's SuperChatCelebration
// (radial green glow + neon-diamond burst + a big center number) using the
// shared `sigma-celebrate-*` keyframes already defined in globals.css. Each
// new award remounts a fresh burst; it auto-clears after ~6s.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Gem } from "lucide-react";

export interface SuperChatAward {
  /** Monotonic id — bump it on every send so a fresh burst mounts. */
  key: number;
  /** Diamonds awarded to EACH side (sender + creator get this same amount). */
  diamonds: number;
  senderUsername: string;
  creatorUsername: string;
}

type Particle = {
  tx: number;
  ty: number;
  rot: number;
  scale: number;
  delay: number;
  duration: number;
  size: number;
};

// 36 diamonds fanning out along random angles — the old room's
// buildDiamondParticles(), scaled a touch by intensity so a bigger tip throws
// a bigger burst. Math.random is fine: this only builds on the client after a
// send (the component renders null until then), so there's no SSR mismatch.
function buildParticles(intensity: number): Particle[] {
  const count = Math.round(36 * intensity);
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = 130 + Math.random() * 240 * intensity;
    out.push({
      tx: Math.cos(angle) * distance,
      ty: Math.sin(angle) * distance,
      rot: (Math.random() - 0.5) * 540,
      scale: 0.6 + Math.random() * 1.2,
      delay: Math.random() * 320,
      duration: 5000 + Math.random() * 1000,
      size: 20 + Math.random() * 24,
    });
  }
  return out;
}

export function SuperChatCelebration({
  award,
}: {
  award: SuperChatAward | null;
}) {
  const [active, setActive] = useState<SuperChatAward | null>(null);

  useEffect(() => {
    if (!award) return;
    setActive(award);
    const t = setTimeout(() => setActive(null), 6000);
    return () => clearTimeout(t);
  }, [award]);

  const particles = useMemo(() => {
    if (!active) return [];
    const intensity = Math.min(1.8, 1 + active.diamonds / 400);
    return buildParticles(intensity);
  }, [active]);

  if (!active) return null;

  return (
    <div
      className="absolute inset-0 z-[90] pointer-events-none overflow-hidden"
      aria-live="polite"
      aria-label={`Super Chat diamonds from @${active.senderUsername}`}
    >
      {/* Radial green glow, biased toward the top (over the bonding curve). */}
      <div
        className="absolute inset-0 sigma-celebrate-glow"
        aria-hidden
        style={{
          background:
            "radial-gradient(circle at 50% 40%, rgba(34,197,94,0.42) 0%, rgba(34,197,94,0.14) 34%, transparent 62%)",
        }}
      />

      {/* Diamond field — origin near the top of the frame over the bonding
          curve; each gem drifts outward, holds, then fades with the number. */}
      {particles.map((p, i) => (
        <span
          key={i}
          className="absolute sigma-celebrate-diamond select-none text-green-400"
          aria-hidden
          style={
            {
              left: "50%",
              top: "40%",
              "--tx": `${p.tx}px`,
              "--ty": `${p.ty}px`,
              "--rot": `${p.rot}deg`,
              "--scale": `${p.scale}`,
              animationDelay: `${p.delay}ms`,
              animationDuration: `${p.duration}ms`,
              filter: "drop-shadow(0 0 8px rgba(74,222,128,0.6))",
            } as CSSProperties
          }
        >
          <Gem size={p.size} fill="currentColor" />
        </span>
      ))}

      {/* Center readout — the big diamond number + the 1:1 caption. */}
      <div
        className="absolute inset-0 flex flex-col items-center justify-center sigma-celebrate-center"
        style={{ marginTop: "-6%" }}
        aria-hidden
      >
        <div
          className="flex items-center gap-2 font-black tabular-nums text-green-400 leading-none"
          style={{
            fontSize: 72,
            textShadow:
              "0 0 18px rgba(74,222,128,0.95), 0 0 38px rgba(74,222,128,0.7), 0 0 70px rgba(34,197,94,0.45)",
            letterSpacing: "-0.02em",
          }}
        >
          <Gem size={44} fill="currentColor" />
          {active.diamonds.toLocaleString()}
        </div>
        <div className="mt-3 text-[12px] font-extrabold uppercase tracking-widest text-green-200/90">
          @{active.senderUsername} &amp; @{active.creatorUsername} each earned
        </div>
      </div>
    </div>
  );
}
