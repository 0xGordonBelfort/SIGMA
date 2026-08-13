"use client";

// SuperChatCelebration — the diamond-reward beat fired when a Super Chat is
// sent. FRAME-SCOPED (absolute inset-0, NOT portaled to document.body) so the
// burst erupts over the bonding curve / top of the phone frame instead of the
// whole browser window. Replicates the old room's SuperChatCelebration
// (radial green glow + neon-diamond burst + a big center number) using the
// shared `sigma-celebrate-*` keyframes already defined in globals.css. Each
// new award remounts a fresh burst; it auto-clears after ~6s.
//
// The burst itself now lives in CelebrationBurst below so a SECOND room beat —
// the Fast Buy bolt's confirmed-purchase celebration — can reuse the exact
// same particle field, glow and timing instead of growing a near-copy of it.
// Super Chat's own markup, classes and copy are unchanged; it just passes its
// headline + caption in.
//
// ⚠️ THE TWO BEATS NOW ERUPT FROM DIFFERENT PLACES (founder 2026-08-13: the
// bolt's burst must come "from the button area"). That is expressed as ONE
// optional `origin` prop on the shared burst, defaulting to the frame point
// Super Chat has always used. Super Chat passes nothing, so its glow and its
// diamond field are byte-for-byte the same firing they were; only the bolt
// supplies an origin, and only the bolt's burst moves.

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Gem, Zap } from "lucide-react";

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

/* ── Where a burst erupts from ─────────────────────────────────────────
 *
 * ⚠️ PERCENTAGES OF THE FRAME, NEVER VIEWPORT PIXELS. The live room is one
 * uniformly SCALED composition (authored 520 / 550 / 910, transform-scaled to
 * whatever surface it is on), so an origin in screen px would drift the moment
 * the scale moved. A percentage of the burst's own frame is measured in the
 * authored composition's own terms and survives every scale unchanged — see
 * boltBurstOrigin() in NewLiveRoomPreview, which derives it from the button's
 * rect divided by the frame's rect, so the scale cancels on both axes. */
export interface BurstOrigin {
  /** 0–100, across the frame. */
  xPct: number;
  /** 0–100, down the frame. */
  yPct: number;
}

/** Super Chat's origin since this component existed: the top of the frame,
 *  over the bonding curve. The DEFAULT, so any beat that doesn't ask for an
 *  origin fires exactly where it always did. */
const DEFAULT_ORIGIN: BurstOrigin = { xPct: 50, yPct: 40 };

/* ── The shared burst ─────────────────────────────────────────────────
 * Glow + diamond field + a big centre readout, frame-scoped, auto-clearing.
 * `id` is the monotonic trigger (a NEW value re-fires); `headline` and
 * `caption` are whatever the calling beat is truthfully announcing. */
function CelebrationBurst({
  id,
  intensity,
  ariaLabel,
  headline,
  caption,
  holdMs = 6000,
  origin,
}: {
  id: number | null;
  intensity: number;
  ariaLabel: string;
  headline: ReactNode;
  caption: ReactNode;
  holdMs?: number;
  /** Where the glow + diamond field erupt from. Omitted → DEFAULT_ORIGIN,
   *  i.e. Super Chat's unchanged top-of-frame burst. */
  origin?: BurstOrigin | null;
}) {
  const [activeId, setActiveId] = useState<number | null>(null);

  useEffect(() => {
    if (id == null) return;
    setActiveId(id);
    const t = setTimeout(() => setActiveId(null), holdMs);
    return () => clearTimeout(t);
  }, [id, holdMs]);

  const particles = useMemo(() => {
    if (activeId == null) return [];
    return buildParticles(intensity);
    // Rebuilt per burst, not per intensity change — the field belongs to the
    // firing, and re-randomising mid-animation would restart every gem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  if (activeId == null) return null;

  // Resolved once per render so the glow and every gem read the SAME point —
  // a mismatch between them would look like two overlapping bursts.
  const from = origin ?? DEFAULT_ORIGIN;

  return (
    <div
      className="absolute inset-0 z-[90] pointer-events-none overflow-hidden"
      aria-live="polite"
      aria-label={ariaLabel}
      data-testid="liveroom-celebration"
      data-origin-x={from.xPct.toFixed(2)}
      data-origin-y={from.yPct.toFixed(2)}
    >
      {/* Radial green glow, centred on the origin — the top of the frame (over
          the bonding curve) for Super Chat, the bolt itself for a Fast Buy. */}
      <div
        className="absolute inset-0 sigma-celebrate-glow"
        aria-hidden
        style={{
          background: `radial-gradient(circle at ${from.xPct}% ${from.yPct}%, rgba(34,197,94,0.42) 0%, rgba(34,197,94,0.14) 34%, transparent 62%)`,
        }}
      />

      {/* Diamond field — every gem starts AT the origin and drifts outward,
          holds, then fades with the number. The travel vectors are authored
          px (this element lives inside the scaled composition, so they scale
          with it); only the starting point moves per beat. */}
      {particles.map((p, i) => (
        <span
          key={i}
          className="absolute sigma-celebrate-diamond select-none text-green-400"
          aria-hidden
          style={
            {
              left: `${from.xPct}%`,
              top: `${from.yPct}%`,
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

      {/* Center readout — the big number + its caption. */}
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
          {headline}
        </div>
        <div className="mt-3 text-[12px] font-extrabold uppercase tracking-widest text-green-200/90">
          {caption}
        </div>
      </div>
    </div>
  );
}

export function SuperChatCelebration({
  award,
}: {
  award: SuperChatAward | null;
}) {
  // The award object carries the copy, so it has to survive the 6s hold even
  // if the parent clears it — mirror it here and let the burst own the timer.
  const [active, setActive] = useState<SuperChatAward | null>(null);
  useEffect(() => {
    if (!award) return;
    setActive(award);
    const t = setTimeout(() => setActive(null), 6000);
    return () => clearTimeout(t);
  }, [award]);

  if (!active) return null;

  return (
    <CelebrationBurst
      id={active.key}
      intensity={Math.min(1.8, 1 + active.diamonds / 400)}
      ariaLabel={`Super Chat diamonds from @${active.senderUsername}`}
      headline={
        <>
          <Gem size={44} fill="currentColor" />
          {active.diamonds.toLocaleString()}
        </>
      }
      caption={
        <>
          @{active.senderUsername} &amp; @{active.creatorUsername} each earned
        </>
      }
    />
  );
}

/* ── Fast Buy celebration ─────────────────────────────────────────────
 *
 * ⚠️ CONFIRMED FILLS ONLY. This is fired by the bottom-bar bolt and ONLY
 * after `sigma.buy` / `dex.swap` has RESOLVED — i.e. the transaction was
 * signed, submitted AND confirmed on-chain, and we hold its signature. A
 * failed, rejected, unconfigured or demo-fixture tap must never reach here:
 * a celebration is a claim that money moved, and this app already has one
 * surface that fakes a purchase success. Don't make it two.
 *
 * The copy states only what the chain confirms — the SOL that went in and the
 * signature. It deliberately does NOT print a fill price, a token amount or a
 * position: the buy path doesn't read those back, so any figure here would be
 * invented. */
export interface FastBuyFill {
  /** Monotonic id — bump per confirmed fill so a fresh burst mounts. */
  key: number;
  /** Ticker of the token that was bought. */
  ticker: string;
  /** SOL that went IN. The one number the submitted transaction guarantees. */
  solIn: number;
  /** Confirmed transaction signature. */
  signature: string;
  /** Where the burst erupts from, as a % of the room frame — measured off the
   *  BOLT at fire time (founder 2026-08-13: the explosion comes from the
   *  button area, not the middle of the room). Absent → the shared default,
   *  which is the only thing a missing measurement can safely fall back to. */
  origin?: BurstOrigin | null;
}

export function FastBuyCelebration({ fill }: { fill: FastBuyFill | null }) {
  const [active, setActive] = useState<FastBuyFill | null>(null);
  useEffect(() => {
    if (!fill) return;
    setActive(fill);
    const t = setTimeout(() => setActive(null), 6000);
    return () => clearTimeout(t);
  }, [fill]);

  if (!active) return null;

  return (
    <CelebrationBurst
      id={active.key}
      // THE BOLT'S OWN POSITION, carried on the fill so the burst that plays
      // is anchored to the button that fired it. Super Chat passes no origin
      // and is unaffected.
      origin={active.origin ?? null}
      // Same curve shape as the tip burst, keyed off the spend instead of the
      // diamonds: 0.1 SOL throws a modest field, 5 SOL throws the full one.
      intensity={Math.min(1.8, 1 + active.solIn / 4)}
      ariaLabel={`Buy confirmed — ${active.solIn} SOL of $${active.ticker}`}
      headline={
        <>
          <Zap size={44} fill="currentColor" />
          {String(Number(active.solIn.toFixed(4)))}
        </>
      }
      caption={<>SOL bought of ${active.ticker} — confirmed on-chain</>}
    />
  );
}
