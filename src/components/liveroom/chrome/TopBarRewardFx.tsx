"use client";

// TopBarRewardFx — the heart-spam feedback layer that sits over the top bar.
// Three beats, all replicated from the old room's reward system:
//   • a TikTok-style "+N" that accumulates near the heart counter while you
//     spam, then floats away when you stop (sigma-bond-reward keyframe);
//   • every 25 hearts, a GREEN DIAMOND EXPLOSION near the top (the old
//     sigma-celebrate-diamond particle burst);
//   • ONE diamond flutters from the burst to the diamond counter (double-rAF
//     CSS transform transition, like DiamondRewards' FlyingDiamondFx), then the
//     counter ticks up (onDiamondLanded) with a "+1" pop.
//
// Everything is positioned relative to the top-bar root (measured live via
// getBoundingClientRect) and is pointer-events-none. Mock/preview only.

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Gem } from "lucide-react";

const FLY_DURATION = 1500;
const FLY_EASING = "cubic-bezier(0.45, 0, 0.2, 1)";

type Pt = { x: number; y: number };

type Particle = {
  tx: number;
  ty: number;
  rot: number;
  scale: number;
  size: number;
  delay: number;
  duration: number;
};

// A compact green diamond fan (the old sigma-celebrate-diamond burst).
function buildParticles(): Particle[] {
  const count = 16;
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
    const dist = 55 + Math.random() * 95;
    out.push({
      tx: Math.cos(angle) * dist,
      ty: Math.sin(angle) * dist - 8,
      rot: (Math.random() - 0.5) * 300,
      scale: 0.65 + Math.random() * 0.9,
      size: 13 + Math.round(Math.random() * 13),
      delay: Math.random() * 120,
      duration: 900 + Math.random() * 500,
    });
  }
  return out;
}

interface Award {
  key: number;
  origin: Pt;
  target: Pt;
}

export function TopBarRewardFx({
  heartTotal,
  diamondAwardKey,
  heartRef,
  diamondRef,
  rootRef,
  onDiamondLanded,
}: {
  heartTotal: number;
  /** Bumps each time a 25-heart milestone awards a diamond. */
  diamondAwardKey: number;
  heartRef: RefObject<HTMLElement | null>;
  diamondRef: RefObject<HTMLElement | null>;
  rootRef: RefObject<HTMLElement | null>;
  /** Called when the flying diamond lands → the parent ticks the counter. */
  onDiamondLanded: () => void;
}) {
  // ── Heart "+N" burst ──────────────────────────────────────────────────
  const [burst, setBurst] = useState<{ n: number; key: number; at: Pt } | null>(
    null
  );
  const prevHeart = useRef(heartTotal);
  const burstAccum = useRef(0);
  const burstKey = useRef(0);
  const burstTimer = useRef<number | null>(null);

  useEffect(() => {
    const delta = heartTotal - prevHeart.current;
    prevHeart.current = heartTotal;
    if (delta <= 0) return;
    burstAccum.current += delta;
    burstKey.current += 1;
    // Phone widths hide the heart counter (diamonds stand for hearts at
    // 25:1). With no count on screen there is nothing for "+N" to add to —
    // drawn over the diamond counter instead, it sat on the green "+1"
    // diamond pop and read as "+N diamonds". The sender still sees their
    // own reaction, and every 25th heart still pays out the diamond burst.
    const hrt = heartRef.current;
    if (!hrt || hrt.getClientRects().length === 0) return;
    const root = rootRef.current;
    let at: Pt = { x: 0, y: 0 };
    if (root && hrt) {
      const r = root.getBoundingClientRect();
      const h = hrt.getBoundingClientRect();
      // Effective render scale — the docked room is transform-scaled, so
      // gBCR deltas are in scaled px but these land as unscaled left/top.
      const s = root.offsetWidth ? r.width / root.offsetWidth : 1;
      at = {
        x: (h.left + h.width / 2 - r.left) / s,
        y: (h.top - r.top) / s,
      };
    }
    setBurst({ n: burstAccum.current, key: burstKey.current, at });
    if (burstTimer.current) window.clearTimeout(burstTimer.current);
    // Idle → the "+N" floats away and the tally resets.
    burstTimer.current = window.setTimeout(() => {
      setBurst(null);
      burstAccum.current = 0;
    }, 850);
  }, [heartTotal, heartRef, rootRef]);

  // ── Diamond explosion + fly-to-counter (every 25 hearts) ──────────────
  const [award, setAward] = useState<Award | null>(null);
  const [pop, setPop] = useState<{ key: number; at: Pt } | null>(null);
  const particles = useMemo(() => (award ? buildParticles() : []), [award]);
  // Keep the landing callback in a ref so the effect fires ONLY on a NEW
  // diamondAwardKey — never on the parent re-rendering a fresh callback (which
  // would otherwise re-explode on every heart tap).
  const onLandedRef = useRef(onDiamondLanded);
  onLandedRef.current = onDiamondLanded;
  const popTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!diamondAwardKey) return;
    const root = rootRef.current;
    const dmd = diamondRef.current;
    if (!root || !dmd) return;
    const r = root.getBoundingClientRect();
    const d = dmd.getBoundingClientRect();
    // Same scale correction as the "+N" burst above (docked-room transform).
    const s = root.offsetWidth ? r.width / root.offsetWidth : 1;
    const target: Pt = {
      x: (d.left + d.width / 2 - r.left) / s,
      y: (d.top + d.height / 2 - r.top) / s,
    };
    // Explosion origin — high + toward the counters, so a diamond flutters
    // DOWN onto the counter. Local (unscaled) space, hence offsetWidth.
    const origin: Pt = { x: root.offsetWidth * 0.52, y: 22 };
    setAward({ key: diamondAwardKey, origin, target });

    const landT = window.setTimeout(() => {
      onLandedRef.current();
      setPop({ key: diamondAwardKey, at: target });
      popTimerRef.current = window.setTimeout(() => setPop(null), 2400);
    }, FLY_DURATION);
    const clearT = window.setTimeout(
      () => setAward((a) => (a?.key === diamondAwardKey ? null : a)),
      2100
    );
    return () => {
      window.clearTimeout(landT);
      window.clearTimeout(clearT);
      if (popTimerRef.current) window.clearTimeout(popTimerRef.current);
    };
    // Refs are stable; depend ONLY on diamondAwardKey so this runs once per
    // milestone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diamondAwardKey]);

  return (
    <div
      className="pointer-events-none absolute inset-0 z-50 overflow-visible"
      aria-hidden
    >
      {burst && (
        <span
          key={burst.key}
          className="sigma-bond-reward absolute -translate-x-1/2 text-[13px] font-extrabold tabular-nums text-pink-300"
          style={{
            left: burst.at.x,
            top: burst.at.y - 6,
            textShadow: "0 0 6px rgba(244,114,182,0.65)",
          }}
        >
          +{burst.n}
        </span>
      )}

      {award && (
        <Explosion
          key={award.key}
          origin={award.origin}
          target={award.target}
          particles={particles}
        />
      )}

      {pop && (
        <span
          key={`pop-${pop.key}`}
          className="sigma-bond-reward absolute -translate-x-1/2 text-[13px] font-extrabold tabular-nums text-green-300"
          style={{
            left: pop.at.x,
            top: pop.at.y - 12,
            textShadow: "0 0 6px rgba(74,222,128,0.7)",
          }}
        >
          +1
        </span>
      )}
    </div>
  );
}

function Explosion({
  origin,
  target,
  particles,
}: {
  origin: Pt;
  target: Pt;
  particles: Particle[];
}) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []);
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  return (
    <>
      {particles.map((p, i) => (
        <span
          key={i}
          className="sigma-celebrate-diamond absolute text-green-400"
          style={
            {
              left: origin.x,
              top: origin.y,
              "--tx": `${p.tx}px`,
              "--ty": `${p.ty}px`,
              "--rot": `${p.rot}deg`,
              "--scale": `${p.scale}`,
              animationDelay: `${p.delay}ms`,
              animationDuration: `${p.duration}ms`,
              filter: "drop-shadow(0 0 6px rgba(74,222,128,0.8))",
            } as React.CSSProperties
          }
        >
          <Gem size={p.size} fill="currentColor" />
        </span>
      ))}
      {/* The one diamond that flutters to the counter. */}
      <span
        className="absolute text-green-300"
        style={{
          left: origin.x,
          top: origin.y,
          transform: go
            ? `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.7) rotate(200deg)`
            : "translate(-50%, -50%) scale(1.1) rotate(0deg)",
          opacity: go ? 0.45 : 1,
          transition: go
            ? `transform ${FLY_DURATION}ms ${FLY_EASING}, opacity ${FLY_DURATION}ms ease-in`
            : "none",
          filter: "drop-shadow(0 0 8px rgba(74,222,128,0.9))",
        }}
      >
        <Gem size={24} fill="currentColor" />
      </span>
    </>
  );
}
