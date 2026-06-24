"use client";

// DiamondExplosion — the reward beat after a confirmed purchase: a celebratory
// burst of gems flung outward from screen-center with a scatter of twinkling
// sparkles, then gone. Driven by a `trigger` counter (each increment fires a fresh
// burst); particle trajectories are randomized on the client so every buy feels
// alive. Honors prefers-reduced-motion (the CSS animations no-op).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Gem } from "lucide-react";

type Gemlet = {
  id: string;
  tx: number;
  ty: number;
  rot: number;
  sc: number;
  size: number;
  delay: number;
};
type Spark = {
  id: string;
  x: number;
  y: number;
  size: number;
  delay: number;
  green: boolean;
};

export function DiamondExplosion({
  trigger,
  colorRgb = "74,222,128",
  intensity = 1,
}: {
  trigger: number;
  /** Particle colour, "r,g,b". Defaults to Green Diamond green. */
  colorRgb?: string;
  /** Burst size multiplier (Gold wins fire a bigger one). */
  intensity?: number;
}) {
  const [gems, setGems] = useState<Gemlet[]>([]);
  const [sparks, setSparks] = useState<Spark[]>([]);
  const [burstColor, setBurstColor] = useState(colorRgb);
  // Read latest colour/intensity at trigger time without re-bursting on their change.
  const colorRef = useRef(colorRgb);
  colorRef.current = colorRgb;
  const intensityRef = useRef(intensity);
  intensityRef.current = intensity;

  useEffect(() => {
    if (!trigger) return;
    const mult = intensityRef.current;
    const gemN = Math.round(20 * mult);
    const sparkN = Math.round(14 * mult);
    // Gems fan out in a rough ring (even base angles + jitter), biased slightly up.
    const g: Gemlet[] = Array.from({ length: gemN }, (_, i) => {
      const angle = (Math.PI * 2 * i) / gemN + (Math.random() - 0.5) * 0.55;
      const dist = 140 + Math.random() * 230 * mult;
      return {
        id: `${trigger}-g${i}`,
        tx: Math.cos(angle) * dist,
        ty: Math.sin(angle) * dist - 30,
        rot: (Math.random() - 0.5) * 540,
        sc: 0.55 + Math.random() * 0.95,
        size: 16 + Math.round(Math.random() * 22),
        delay: Math.random() * 0.07,
      };
    });
    const s: Spark[] = Array.from({ length: sparkN }, (_, i) => {
      const angle = Math.random() * Math.PI * 2;
      const dist = 40 + Math.random() * 220;
      return {
        id: `${trigger}-s${i}`,
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist - 20,
        size: 5 + Math.round(Math.random() * 7),
        delay: Math.random() * 0.4,
        green: Math.random() > 0.5,
      };
    });
    setBurstColor(colorRef.current);
    setGems(g);
    setSparks(s);
    const t = setTimeout(() => {
      setGems([]);
      setSparks([]);
    }, 1600);
    return () => clearTimeout(t);
  }, [trigger]);

  if (!gems.length && !sparks.length) return null;

  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[400] grid place-items-center overflow-hidden"
    >
      {/* zero-size origin at screen center; particles position from here */}
      <div className="relative h-0 w-0">
        {gems.map((p) => {
          const style = {
            "--tx": `${p.tx}px`,
            "--ty": `${p.ty}px`,
            "--rot": `${p.rot}deg`,
            "--sc": p.sc,
            marginLeft: -p.size / 2,
            marginTop: -p.size / 2,
            animationDelay: `${p.delay}s`,
          } as CSSProperties;
          return (
            <span
              key={p.id}
              className="animate-sigma-diamond-burst absolute"
              style={{
                ...style,
                color: `rgb(${burstColor})`,
                filter: `drop-shadow(0 0 8px rgba(${burstColor},0.55))`,
              }}
            >
              <Gem size={p.size} fill="currentColor" />
            </span>
          );
        })}
        {sparks.map((s) => (
          <span
            key={s.id}
            className="animate-sigma-spark absolute rounded-full"
            style={{
              width: s.size,
              height: s.size,
              left: s.x,
              top: s.y,
              marginLeft: -s.size / 2,
              marginTop: -s.size / 2,
              background: s.green ? `rgb(${burstColor})` : "rgb(255,255,255)",
              boxShadow: s.green
                ? `0 0 10px 2px rgba(${burstColor},0.85)`
                : "0 0 10px 2px rgba(255,255,255,0.85)",
              animationDelay: `${s.delay}s`,
            }}
          />
        ))}
      </div>
    </div>,
    document.body
  );
}
