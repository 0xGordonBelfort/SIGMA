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
import {
  buildRewardBurst,
  RewardBurstParticle,
  type BurstDiamond,
} from "@/components/rewards/DiamondRewards";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";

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

/* ── Which particle field a beat throws ───────────────────────────────
 *
 * "gems"   — the ORIGINAL: 36 filled lucide <Gem/>s, 20–44px, hurled 130–400px
 *            in every direction over 5–6s, under a 72px centre number. A tip
 *            is a big public moment and it should read like one. Super Chat
 *            passes nothing and therefore keeps it, byte for byte.
 *
 * "reward" — THE APP'S REGULAR GREEN-DIAMOND BURST, imported wholesale from
 *            DiamondRewards: the same buildRewardBurst() geometry and the same
 *            RewardBurstParticle (DiamondGlyph, 18–32px, fanning up + out
 *            ±84px over ~2s) that a heart tap throws on every post and cue card
 *            in the product. Founder 2026-08-13: the bolt should fire "the
 *            regular diamond animation", small, from the button — not a
 *            room-filling explosion.
 *
 * ⚠️ What is NOT imported from DiamondRewards, deliberately: its ❤️/★ float
 * (there is no heart here), its document.body portal (the room clips its own
 * effects — see the header note), its two flying diamonds and its `bonus`
 * credit (the room cannot persist a diamond, so it must not animate one
 * landing in a balance). Only the field. */
type BurstField = "gems" | "reward";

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
  field = "gems",
  rewardCount = 8,
  readout = "hero",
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
  /** Which particle field to throw — see BurstField. Omitted → "gems", the
   *  original. Super Chat passes nothing. */
  field?: BurstField;
  /** field === "reward" only: how many diamonds. Passed through to
   *  buildRewardBurst, whose own default (8) is a heart tap's count. */
  rewardCount?: number;
  /** "hero" = the 72px centre number Super Chat has always shown, dead centre
   *  of the frame. "compact" = a small plate in the origin's own column,
   *  lifted clear of the burst, for a beat whose subject is a 52px button
   *  rather than the whole room. */
  readout?: "hero" | "compact";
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
    return field === "gems" ? buildParticles(intensity) : [];
    // Rebuilt per burst, not per intensity change — the field belongs to the
    // firing, and re-randomising mid-animation would restart every gem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // The regular reward field, built by DiamondRewards' own builder so the
  // vectors, sizes, spins and durations are literally the heart-tap burst's.
  // `from` is {0,0}: this mount positions each particle with the frame
  // PERCENTAGE below, so the builder's absolute spawn point is unused.
  const rewardParticles = useMemo<BurstDiamond[]>(() => {
    if (activeId == null || field !== "reward") return [];
    let n = 0;
    return buildRewardBurst({ x: 0, y: 0 }, () => `rb${(n += 1)}`, rewardCount);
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
          the bonding curve) for Super Chat, the bolt itself for a Fast Buy.
          The reward field gets a MUCH tighter, dimmer wash: at Super Chat's
          62% radius a burst anchored to a 52px button would tint most of the
          room green, which is exactly the "full-screen explosion" read the
          founder rejected. Same element, same keyframe, smaller stop set. */}
      <div
        className="absolute inset-0 sigma-celebrate-glow"
        aria-hidden
        style={{
          background:
            field === "reward"
              ? `radial-gradient(circle at ${from.xPct}% ${from.yPct}%, rgba(34,197,94,0.30) 0%, rgba(34,197,94,0.10) 12%, transparent 30%)`
              : `radial-gradient(circle at ${from.xPct}% ${from.yPct}%, rgba(34,197,94,0.42) 0%, rgba(34,197,94,0.14) 34%, transparent 62%)`,
          // The keyframe is authored against Super Chat's 6s window. A shorter
          // beat compresses the SAME arc into its own hold instead of being
          // cut off mid-glow when the component unmounts.
          animationDuration: holdMs === 6000 ? undefined : `${holdMs}ms`,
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

      {/* The REGULAR reward field — DiamondRewards' own particle component,
          positioned at the frame percentage instead of a viewport pixel. */}
      {rewardParticles.map((b) => (
        <RewardBurstParticle
          key={b.id}
          b={b}
          left={`${from.xPct}%`}
          top={`${from.yPct}%`}
        />
      ))}

      {/* Center readout — the big number + its caption. */}
      {readout === "hero" ? (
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
      ) : (
        /* COMPACT readout — a small plate in the origin's own column.
           translate(-50%, -100%) puts its BASE on the origin point; the lift
           raises it from there. Authored px inside the scaled composition,
           like every other measurement in the room, so it holds at every dock
           / modal / fullscreen scale.
           ⚠️ THE LIFT IS A MEASURED CLEARANCE, NOT A TASTE CALL. Measured on
           :3070 against the bolt (centre y 892 at 1×), three things live in
           this column and none may sit on another:
             · the diamond fan reaches ~99px above the origin (buildRewardBurst
               rises 26–96px and the biggest glyph adds ~16px of its own),
             · the bolt's own notice is pinned 98px off the frame's bottom and
               grows UPWARD with its line count — its top is ~108px above the
               origin at three lines,
             · this plate.
           At the first draft's 18px the opaque plate covered the ENTIRE burst
           (particles measured at y 793–875, plate at 808–873) and clipped the
           notice's bottom third. 150px clears the fan by ~51px and a four-line
           notice by ~25px, and still reads as one beat because it sits
           directly over the column the diamonds are climbing.
           ⚠️ TWO ELEMENTS, not one: `sigma-celebrate-center` animates
           `transform`, and an animation beats an inline style — putting both
           on the same node would throw the plate back to the origin's top-left
           corner the instant the keyframe took over. Outer node positions,
           inner node animates. */
        <div
          className="absolute"
          style={{
            left: `${from.xPct}%`,
            top: `${from.yPct}%`,
            transform: "translate(-50%, calc(-100% - 150px))",
          }}
          aria-hidden
        >
          <div
            className="sigma-celebrate-center flex flex-col items-center gap-1 rounded-2xl border border-white/10 bg-black/75 px-3 py-2 shadow-[0_6px_20px_rgba(0,0,0,0.65)] backdrop-blur-sm"
            style={{
              animationDuration: holdMs === 6000 ? undefined : `${holdMs}ms`,
            }}
          >
            {headline}
            {caption}
          </div>
        </div>
      )}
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
 * TWO KINDS OF FILL REACH THIS COMPONENT, AND THEY MUST NEVER LOOK ALIKE.
 *
 *   • REAL (`simulated` absent/false) — fired ONLY after `sigma.buy` /
 *     `dex.swap` has RESOLVED: signed, submitted, confirmed on-chain, and we
 *     hold the signature. The copy states only what the chain confirms — the
 *     SOL that went in and the signature. It deliberately does NOT print a
 *     fill price, a token amount or a position: the buy path doesn't read
 *     those back, so any figure there would be invented.
 *
 *   • SIMULATED (`simulated: true`) — the room's linked token is a FIXTURE, so
 *     no transaction is possible and none was attempted. It still plays,
 *     because otherwise the whole beat is invisible in every demo room, but it
 *     wears the app's existing honesty grammar: the amber ⚠️ SAMPLE chip the
 *     dock's procedural chart already uses, no signature, no diamonds, and the
 *     words "nothing was charged" on the face of it.
 *
 * ⚠️ THE DIFFERENCE IS STRUCTURAL, NOT JUST WORDING. A simulated fill has NO
 * `signature` field to print and NO `diamonds` figure to claim — the shape of
 * the object makes the honest render the only render. Do not add a fake
 * signature "so the layouts match". */
export interface FastBuyFill {
  /** Monotonic id — bump per fill so a fresh burst mounts. */
  key: number;
  /** Ticker of the token that was bought. */
  ticker: string;
  /** SOL that went IN. The one number the submitted transaction guarantees. */
  solIn: number;
  /** Confirmed transaction signature. REAL fills only — a simulated fill has
   *  none, and inventing one would be the exact lie this split prevents. */
  signature?: string;
  /** TRUE ⇒ nothing was submitted, nothing was charged, nothing was earned. */
  simulated?: boolean;
  /** Diamonds this buy earns under the app's shipped trading-reward rule
   *  (floor(SOL × live SOL/USD × TRADE_DIAMONDS_PER_USD) — see the bolt).
   *  `null` when the SOL/USD oracle has not answered: then NO figure prints
   *  at all, because a diamond count derived from a guessed price is a made-up
   *  number on a money surface. Never set on a simulated fill. */
  diamonds?: number | null;
  /** Where the burst erupts from, as a % of the room frame — measured off the
   *  BOLT at fire time (founder 2026-08-13: the explosion comes from the
   *  button area, not the middle of the room). Absent → the shared default,
   *  which is the only thing a missing measurement can safely fall back to. */
  origin?: BurstOrigin | null;
  /** USD-first (founder 2026-08-23): the figure the plate PRINTS — "$50",
   *  sized at fire time from the user's dollar amount. When present it
   *  replaces the SOL readout entirely; solIn stays for burst intensity
   *  and the diamonds rule. Absent → the legacy SOL readout (no caller
   *  should leave it absent any more). */
  amountText?: string;
}

/** How long the bolt's beat holds. The regular reward burst's own particles
 *  run 1.8–2.5s (buildRewardBurst), so this is that plus a beat to read the
 *  plate — a quarter of Super Chat's 6s, which is what "small" means in time
 *  as well as in size. */
const FAST_BUY_HOLD_MS = 3200;

/** Particle count for a spend. The BASE is DiamondRewards' own 8 — a heart
 *  tap's burst — scaled by the same `min(1.8, 1 + solIn/4)` curve this beat
 *  has always used for its intensity, so the field visibly correlates with
 *  the purchase: 0.1 SOL → 8, 0.5 → 9, 1 → 10, 2 → 12, 4+ → 14. Capped by
 *  that curve, deliberately: the REWARD scales without bound (1 diamond per
 *  $5), the ANIMATION must not, or a 5 SOL buy is back to a screenful. */
function rewardCountFor(solIn: number): number {
  return Math.round(8 * Math.min(1.8, 1 + solIn / 4));
}

export function FastBuyCelebration({ fill }: { fill: FastBuyFill | null }) {
  // A phone says "sample" nowhere (founder, 2026-12-27): there a sample's plate
  // looks like a real one's. It still has no diamond figure and claims no chain.
  const phone = usePhoneLayout();
  const [active, setActive] = useState<FastBuyFill | null>(null);
  useEffect(() => {
    if (!fill) return;
    setActive(fill);
    const t = setTimeout(() => setActive(null), FAST_BUY_HOLD_MS);
    return () => clearTimeout(t);
  }, [fill]);

  if (!active) return null;

  const sol = String(Number(active.solIn.toFixed(4)));
  // The printed figure: dollars when the fill carries them (every
  // USD-first caller does), the legacy SOL string otherwise.
  const spoken = active.amountText ?? `${sol} SOL`;
  const pretend = active.simulated === true;
  const simulated = pretend && phone !== true;
  // Only a REAL fill may show a diamond figure, and only when the oracle
  // actually priced it. Both conditions, not either.
  const diamonds =
    !pretend && typeof active.diamonds === "number" ? active.diamonds : null;

  return (
    <CelebrationBurst
      id={active.key}
      // THE BOLT'S OWN POSITION, carried on the fill so the burst that plays
      // is anchored to the button that fired it. Super Chat passes no origin
      // and is unaffected.
      origin={active.origin ?? null}
      // THE REGULAR GREEN-DIAMOND BURST — DiamondRewards' field, not the tip's
      // 36-gem explosion (founder 2026-08-13).
      field="reward"
      rewardCount={rewardCountFor(active.solIn)}
      readout="compact"
      holdMs={FAST_BUY_HOLD_MS}
      // Unused by the reward field (which sizes itself off rewardCount), but
      // the prop is required and the value is the honest one for this beat.
      intensity={Math.min(1.8, 1 + active.solIn / 4)}
      ariaLabel={
        simulated
          ? `Sample fill — ${spoken} of $${active.ticker}. Nothing was charged.`
          : `Buy confirmed — ${spoken} of $${active.ticker}`
      }
      headline={
        <div className="flex items-center gap-1.5">
          {simulated ? (
            /* ⚠️ SAMPLE — the SAME chip the dock's procedural chart wears for
               the same reason (DockSemiExpanded: "Sample shape — a procedural
               curve, not this token's indexed trade history"). Amber, not
               green: the green in this frame means money moved. */
            <span
              className="shrink-0 rounded border border-amber-400/40 bg-amber-500/15 px-1 py-px text-[8px] font-extrabold uppercase tracking-wider text-amber-300"
              title="Sample fill — a demo token, so no transaction was created and nothing was charged."
            >
              Sample
            </span>
          ) : (
            <Zap
              size={16}
              fill="currentColor"
              className="shrink-0 text-green-400"
            />
          )}
          <span
            className={
              "text-[17px] font-black leading-none tabular-nums " +
              (simulated ? "text-amber-100" : "text-green-300")
            }
          >
            {spoken}
          </span>
          <span className="text-[12px] font-extrabold leading-none text-white/70">
            ${active.ticker}
          </span>
          {/* The reward, on a REAL confirmed fill that the oracle could price.
              Same glyph and same rule as the DEX trade feed's per-buy figure. */}
          {diamonds !== null && (
            <span className="ml-0.5 inline-flex items-center gap-1 rounded-full bg-green-500/15 px-1.5 py-[2px] text-[12px] font-extrabold leading-none tabular-nums text-green-300">
              <DiamondGlyph size={11} glow={false} />+
              {diamonds.toLocaleString()}
            </span>
          )}
        </div>
      }
      caption={
        <span
          className={
            "text-[8.5px] font-extrabold uppercase tracking-wider " +
            (simulated ? "text-amber-300/90" : "text-green-200/80")
          }
        >
          {simulated ? (
            <>Sample fill · nothing charged · no diamonds earned</>
          ) : pretend ? (
            <>Confirmed</>
          ) : diamonds !== null ? (
            <>Confirmed on-chain · diamonds credit once the trade indexes</>
          ) : (
            <>Confirmed on-chain</>
          )}
        </span>
      }
    />
  );
}
