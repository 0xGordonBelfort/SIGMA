"use client";

// Max AI — the awakening visual: orbiting particle → chaos.
//
// Max's flagship visual presence at the center of the AI modal.
// A single glowing green particle orbits an imaginary sphere at
// the modal center, going from a brief slow intro into permanent
// multi-plane chaos over ~3 s. The trail it paints onto a canvas
// is the dense wireframe of light the user sees. The same
// canvas, the same particle, the same trail persist forever —
// during the awakening AND afterward as the steady visual —
// so there is no visual "swap" between the orb during the
// awakening and the orb afterward.
//
// Visual layers (back to front):
//
//   1. HAZE — wide atmospheric green glow extending well past
//      the body. Always rendered.
//
//   2. PARTICLE — canvas with the orbiting particle + its trail.
//      Always rendered (no awakening gate). Renders the ring at
//      all times: during the awakening it builds up out of the
//      chaotic motion, and post-awakening it stays in steady
//      glow equilibrium between the particle's continuous
//      repaint and the canvas's gentle trail fade. The wrapper
//      carries the green drop-shadow halo and the
//      breathe / voice-pulse CSS animations (which scale the
//      whole canvas as a unit). See `ParticleLayer` below for
//      the full timeline (intro ramp + steady-state behavior).
//
//   3. VOICE RIPPLES — three concentric expanding rings during
//      speech, layered on top.
//
// State props:
//   • `awakening` — plays the awakening intro ramp (slow orbit
//                   → erratic multi-plane chaos) over ~3 s.
//                   Captured once at mount inside `ParticleLayer`
//                   so the 'powering' → 'done' flip in
//                   `MaxAIModal` doesn't restart the canvas.
//   • `talking`   — ring pulses with the voice cadence + voice
//                   ripples emanate outward.
//   • `breathing` — subtle 5 s ring breathing when neither
//                   talking nor awakening.

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface MaxOrbProps {
  size?: number;
  glow?: boolean;
  breathing?: boolean;
  talking?: boolean;
  awakening?: boolean;
  live?: boolean;
  /** Static snapshot mode — paint the fully formed steady-state
   *  shell ONCE and never start the per-instance rAF loop. Used
   *  for the small per-message avatars in the Max chat (every
   *  bubble mounts its own orb; N live canvas loops would degrade
   *  the whole app as the conversation grows). CSS wrapper
   *  animations (breathe / voice-pulse) still apply. */
  frozen?: boolean;
  /** No rings go out from it while he talks: what stands round it shows that
   *  (the phone's drawer, whose dots do). */
  bare?: boolean;
  className?: string;
}

export function MaxOrb({
  size = 220,
  glow = false,
  breathing = false,
  talking = false,
  awakening = false,
  live = false,
  frozen = false,
  bare = false,
  className,
}: MaxOrbProps) {
  return (
    <div
      className={cn(
        "relative inline-flex items-center justify-center shrink-0",
        className
      )}
      style={{ width: size, height: size }}
      aria-label="Maxx AI"
      role="img"
    >
      {/* Wide atmospheric haze — extends past the body */}
      <Haze size={size} glow={glow} />

      {/* The orbiting particle + its glowing ring. Always
          rendered — drives the awakening sequence AND remains
          as the steady-state visual. The wrapper carries the
          halo + breathe/voice-pulse animations. */}
      <ParticleLayer
        size={size}
        glow={glow}
        awakening={awakening}
        breathing={breathing}
        talking={talking}
        frozen={frozen}
      />

      {/* Voice ripples — outward expanding rings during speech */}
      {talking && !bare && <VoiceRipples size={size} />}

      {live && (
        <span
          className="absolute -bottom-0.5 -right-0.5 block rounded-full bg-green-400 ring-2 ring-black animate-max-status-pulse"
          style={{
            width: Math.max(8, Math.round(size * 0.22)),
            height: Math.max(8, Math.round(size * 0.22)),
          }}
          aria-label="Online"
        />
      )}
    </div>
  );
}

/* ─── Particle layer ────────────────────────────────────────────
 * The single source of truth for the orb's visual at ALL times —
 * during the awakening AND afterward. A small glowing green
 * particle orbits an imaginary sphere at the modal center; the
 * trail it paints onto the canvas is the glowing green ring the
 * user sees. The same canvas, the same particle, the same trail
 * persist forever — there is no separate SVG element that fades
 * in or takes over. This eliminates the visual "swap" between
 * the trail-built ring and a static disc/ring at the end of the
 * awakening: the ring is the same object throughout.
 *
 * Two entry modes, decided once at mount:
 *
 *   • `awakening = true` at mount  →  Runs the brief awakening
 *     intro (slow orbit → multi-plane chaos ramp, ~3 s) and
 *     then continues into the same chaotic state forever.
 *
 *   • `awakening = false` at mount (returning user — the awakening
 *     was already played in a previous session)  →  Pre-paints a
 *     fully formed ring on the canvas and starts the rAF loop
 *     directly in steady state, so the user sees the ring
 *     immediately when the modal opens.
 *
 * The initial value is captured in a ref and never restarts the
 * canvas on subsequent prop changes — when `MaxAIModal` flips
 * 'powering' → 'done' (and thus `awakening` true → false) at
 * 12.3 s, the canvas is already past T_END and in steady state.
 * Only the wrapper's CSS animation class (breathe / voice-pulse)
 * needs to react, which it does naturally on each render.
 *
 * Steady state (t ≥ T_ACCEL_END):
 *   • Particle stays at PEAK_REVS (~7 rev/s) — no deceleration.
 *   • Plane variation stays at FULL (1.0) — the orbital plane
 *     keeps swinging through wide beta/gamma ranges on every
 *     revolution.
 *   • Erraticness stays at FULL (1.0) — the high-frequency plane
 *     noise and XY position jitter remain active so the motion
 *     reads as unpredictable rather than mechanically oscillating.
 *   • Trail fade alpha stays low (0.025) so the dense multi-plane
 *     trails persist as a wireframe-of-light sphere rather than
 *     fading toward a single ring.
 *   • The wrapper applies `animate-max-disc-breathe` when
 *     `breathing` is true (slow 5 s scale + opacity pulse) or
 *     `animate-max-voice-pulse` when `talking` is true (faster
 *     pulse synced to the voice cadence) — gently modulating the
 *     overall scale + opacity of the chaotic visual.
 *
 * Awakening intro (visual ramp from rest to chaos):
 *
 *    0.0 – 1.0 s   Slow orbit. One clear path around the sphere.
 *    1.0 – 3.0 s   Acceleration: speed ramps 0.5 → PEAK_REVS,
 *                   plane variation 0 → 1, erraticness 0 → 1.
 *                   Off-plane trails accumulate into a wireframe.
 *    3.0 s+        Steady state — peak chaos forever. There is no
 *                   ring-formation / settle / deceleration phase;
 *                   the dense multi-plane wireframe IS the final
 *                   visual. T_END (~5.5 s) is only a marker used
 *                   by MaxAIModal's 'powering' → 'done' flip and
 *                   by the SKIP_AWAKENING pre-paint — the visual
 *                   is identical on either side of it.
 *
 * Geometry / shape:
 *   • `ORBIT_FRAC = 0.30` of `size` (orbit radius)
 *   • `BASE_TILT  = 1.0` rad (~57°), giving a ring on screen
 *     ~84 % as tall as wide while preserving ~54 % of orbit-
 *     radius depth for the 3D wrap during chaos.
 *
 * Implementation notes:
 *   • The canvas is fully cleared (`clearRect`) every frame; the
 *     trail is drawn fresh from an explicit circular history
 *     buffer of recent particle samples. There is no
 *     accumulated canvas residue — anywhere the trail buffer
 *     isn't drawing, the canvas composites as fully transparent
 *     over the modal background.
 *   • Each sample is rendered with a single `drawImage` of a
 *     pre-rendered glow sprite (built once at mount), so 12
 *     sub-frame samples × ~50 frames of history is cheap.
 *   • Sub-frame sampling (12 substeps between rAF frames)
 *     prevents a "dashed" trail at peak speed.
 *   • Plane angles (beta around X, gamma around Y) combine slow
 *     sinusoidal precession (gated by `planeVariation`) with
 *     high-frequency noise (gated by `erraticness`); position
 *     also receives small XY jitter scaled by `erraticness`.
 *   • Occlusion fades the particle to 0 alpha when it's on the
 *     back half of its current orbital plane. */
function ParticleLayer({
  size,
  glow,
  awakening,
  breathing,
  talking,
  frozen,
}: {
  size: number;
  glow: boolean;
  awakening: boolean;
  breathing: boolean;
  talking: boolean;
  frozen: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // On-screen gate for the particle loop. Every mounted orb otherwise runs a
  // full 60fps canvas loop (up to ~1000 drawImage calls/frame) forever — and
  // the app mounts dozens (chat bubbles, tiles, avatars). While the orb is
  // scrolled OUT OF VIEW the rAF loop is stopped outright (it used to keep
  // ticking a do-nothing frame); the virtual clock is shifted by the paused
  // duration on restart, so the animation's timeline never jumps. An orb that
  // is on screen draws exactly as before — no visual change. Mirrored into a
  // ref purely so the current answer is readable outside the effect.
  const onScreenRef = useRef(true);
  // Captured once at mount. Subsequent prop changes (e.g. the
  // 'powering' → 'done' flip) MUST NOT restart the canvas — it's
  // already in steady state by then. Wrapper CSS state still
  // reacts to props on every render.
  const initialAwakeningRef = useRef(awakening);

  // The wrapper's drop-shadow filter has a non-trivial first-time
  // setup cost (the browser allocates a filter buffer for the
  // wrapper's compositing layer). We defer enabling it by two
  // rAF ticks so that cost doesn't land in the same frame as the
  // modal's heavy initial paint. While the filter is "none" there
  // is no content yet to be filtered, so the transition to the
  // real filter is invisible.
  const [filterReady, setFilterReady] = useState(false);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setFilterReady(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // `desynchronized: true` lets the browser skip some
    // composite synchronization for this canvas, reducing the
    // first-frame latency. Falls back gracefully if unsupported.
    // (Measured 2026-08-12: removing it changes in-room hover
    // presentation delay by less than the run-to-run noise, so it
    // stays for its first-frame benefit.)
    const ctx = canvas.getContext("2d", {
      desynchronized: true,
    } as CanvasRenderingContext2DSettings);
    if (!ctx) return;

    // Cap DPR at 1.5 (was 2). Halves canvas pixel count vs DPR=2
    // (1.5² / 2² = 0.5625 ≈ 56% of pixels), which proportionally
    // reduces both the per-frame compositing cost AND the GPU
    // memory footprint allocated on first paint. The visual
    // difference for the glowy trail is imperceptible.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(size * dpr);
    canvas.height = Math.floor(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;

    const W = canvas.width;
    const H = canvas.height;
    const CX = W / 2;
    const CY = H / 2;

    // The "awakening" is a short intro ramp — past T_ACCEL_END
    // the system stays at peak speed AND peak plane variation AND
    // peak erraticness FOREVER. The dense multi-plane trails ARE
    // the steady-state visual. The intro is tuned to ~3 s so the
    // orb's energy peak coincides with the greeting fade-in
    // (~3 s, see globals.css) — the modal's UI elements feel
    // like they're "powered up" by the orb rather than appearing
    // after a long buildup.
    const T_SLOW_END = 1.0;
    const T_ACCEL_END = 3.0;
    // T_END is a label for "the awakening intro is complete" —
    // used by SKIP_AWAKENING and by MaxAIModal's 'powering' →
    // 'done' transition. Visually nothing changes at T_END.
    const T_END = 5.5;

    const BASE_TILT = 1.0; // ~57°, ring ratio ≈ 0.84
    const ORBIT_FRAC = 0.3;
    const PEAK_REVS = 7.0; // peak orbital speed (rev/s)
    // After T_ACCEL_END every parameter stays at its peak value.
    // No deceleration, no plane settling — the visual is dense,
    // fast, multi-plane chaos forever.

    const TAU = Math.PI * 2;
    const clamp = (v: number, a: number, b: number) =>
      v < a ? a : v > b ? b : v;
    const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
    const smoothstep = (a: number, b: number, x: number) => {
      const tt = clamp((x - a) / (b - a), 0, 1);
      return tt * tt * (3 - 2 * tt);
    };
    const easeInOutCubic = (tt: number) =>
      tt < 0.5 ? 4 * tt * tt * tt : 1 - Math.pow(-2 * tt + 2, 3) / 2;

    // If we are NOT playing the awakening, skip directly to the
    // steady state. Captured once at mount. A frozen snapshot is
    // always steady-state (it pre-paints the formed shell below).
    const SKIP_AWAKENING = frozen || !initialAwakeningRef.current;

    // Orbital angular speed (revolutions per second). A short
    // SLOW → ACCEL ramp during the awakening intro; once at peak,
    // stays there indefinitely. No deceleration phase.
    const revsPerSec = (t: number): number => {
      if (t < T_SLOW_END) return 0.5;
      if (t < T_ACCEL_END) {
        const k = (t - T_SLOW_END) / (T_ACCEL_END - T_SLOW_END);
        return lerp(0.5, PEAK_REVS, easeInOutCubic(k));
      }
      return PEAK_REVS;
    };

    // Pre-integrate alpha(t) across the awakening intro window.
    // Past T_ACCEL_END speed is constant at PEAK_REVS, so the
    // analytical extension is trivial.
    const ALPHA_DT = 1 / 600;
    const N_A = Math.ceil(T_ACCEL_END / ALPHA_DT) + 2;
    const alphaTable = new Float64Array(N_A);
    {
      let a = 0;
      for (let i = 1; i < N_A; i++) {
        const ts = (i - 0.5) * ALPHA_DT;
        a += revsPerSec(ts) * ALPHA_DT * TAU;
        alphaTable[i] = a;
      }
    }
    const ALPHA_AT_ACCEL_END = alphaTable[N_A - 1];
    const alphaAt = (t: number): number => {
      if (t <= 0) return 0;
      if (t >= T_ACCEL_END) {
        return ALPHA_AT_ACCEL_END + (t - T_ACCEL_END) * PEAK_REVS * TAU;
      }
      const i = clamp(Math.floor(t / ALPHA_DT), 0, N_A - 2);
      const f = (t - i * ALPHA_DT) / ALPHA_DT;
      return alphaTable[i] * (1 - f) + alphaTable[i + 1] * f;
    };

    // Plane-variation envelope. Ramps from 0 to 1 across the
    // awakening intro, then stays at FULL variation forever. This
    // is what makes the orbital plane keep changing in steady
    // state — the multi-plane chaos is permanent.
    const planeVariation = (t: number): number => {
      if (t < T_SLOW_END) return 0;
      if (t < T_ACCEL_END)
        return smoothstep(T_SLOW_END, T_ACCEL_END, t);
      return 1;
    };

    // Erratic-motion envelope: ramps in during the awakening
    // intro, then stays at FULL erraticness forever (high-
    // frequency plane noise + XY position jitter, both active
    // indefinitely so the motion always reads as unpredictable).
    const erraticness = (t: number): number => {
      if (t < T_SLOW_END + 0.4) return 0;
      return smoothstep(T_SLOW_END + 0.4, T_ACCEL_END - 0.3, t);
    };

    const betaAt = (t: number): number => {
      const v = planeVariation(t);
      const er = erraticness(t);
      const phase = t - T_SLOW_END;
      const precess =
        v *
        (0.8 * Math.sin(phase * 2.0) +
          0.4 * Math.sin(phase * 4.3 + 1.3));
      const noise =
        er *
        (0.45 * Math.sin(phase * 5.3 + 0.8) +
          0.32 * Math.sin(phase * 9.7 - 0.5) +
          0.22 * Math.sin(phase * 17.1 + 2.1));
      return BASE_TILT + precess + noise;
    };
    const gammaAt = (t: number): number => {
      const v = planeVariation(t);
      const er = erraticness(t);
      const phase = t - T_SLOW_END;
      const precess =
        v *
        (1.1 * Math.sin(phase * 1.7 + 0.4) +
          0.55 * Math.sin(phase * 3.5 - 0.7));
      const noise =
        er *
        (0.5 * Math.sin(phase * 6.7 + 1.1) +
          0.3 * Math.sin(phase * 11.5 - 0.3) +
          0.2 * Math.sin(phase * 19.4 + 1.7));
      return precess + noise;
    };

    const jitterAt = (t: number): [number, number] => {
      const er = erraticness(t);
      if (er <= 0) return [0, 0];
      const amp = er * 7 * dpr;
      const jx =
        amp *
        (0.6 * Math.sin(t * 29.3) + 0.4 * Math.cos(t * 41.7 + 1.1));
      const jy =
        amp *
        (0.6 * Math.sin(t * 33.1 + 0.5) + 0.4 * Math.cos(t * 47.5));
      return [jx, jy];
    };

    // 3D rotation: rotateY(gamma) then rotateX(beta) applied to a
    // local orbit point on the XZ plane.
    const rotate = (
      x: number,
      y: number,
      z: number,
      beta: number,
      gamma: number
    ): [number, number, number] => {
      const cg = Math.cos(gamma);
      const sg = Math.sin(gamma);
      const x1 = x * cg + z * sg;
      const z1 = -x * sg + z * cg;
      const cb = Math.cos(beta);
      const sb = Math.sin(beta);
      const y2 = y * cb - z1 * sb;
      const z2 = y * sb + z1 * cb;
      return [x1, y2, z2];
    };

    const orbitR = size * ORBIT_FRAC * dpr;

    const GREEN_CORE: [number, number, number] = [220, 255, 200];
    const GREEN_GLOW: [number, number, number] = [120, 220, 80];
    const rgba = (c: [number, number, number], a: number) =>
      `rgba(${c[0]},${c[1]},${c[2]},${a})`;

    // ── Particle sprite (pre-rendered once) ────────────────────
    // We render each trail sample by drawImage'ing a pre-built
    // sprite — much faster than creating two radial gradients
    // per sample, and (crucially) it lets us draw the trail
    // FRESH each frame from a history buffer instead of fading
    // the canvas in place. The canvas can then truly clearRect
    // every frame, so it composites as fully transparent over
    // the modal background — no gray residue.
    const dotR = size * 0.0065 * dpr;
    const glowR = size * 0.028 * dpr;
    const SPRITE_SIZE = Math.ceil(glowR * 2.4);
    const sprite = document.createElement("canvas");
    sprite.width = SPRITE_SIZE;
    sprite.height = SPRITE_SIZE;
    const sctx = sprite.getContext("2d");
    if (sctx) {
      const sc = SPRITE_SIZE / 2;
      const gGlow = sctx.createRadialGradient(sc, sc, 0, sc, sc, glowR);
      gGlow.addColorStop(0, rgba(GREEN_GLOW, 0.55));
      gGlow.addColorStop(0.45, rgba(GREEN_GLOW, 0.22));
      gGlow.addColorStop(1, rgba(GREEN_GLOW, 0));
      sctx.fillStyle = gGlow;
      sctx.beginPath();
      sctx.arc(sc, sc, glowR, 0, TAU);
      sctx.fill();

      const gCore = sctx.createRadialGradient(sc, sc, 0, sc, sc, dotR);
      gCore.addColorStop(0, rgba(GREEN_CORE, 0.98));
      gCore.addColorStop(0.6, rgba(GREEN_CORE, 0.75));
      gCore.addColorStop(1, rgba(GREEN_CORE, 0));
      sctx.fillStyle = gCore;
      sctx.beginPath();
      sctx.arc(sc, sc, dotR, 0, TAU);
      sctx.fill();
    }

    // ── Trail history (circular Float32 buffer) ────────────────
    // Each entry: [x, y, brightness, scale]. Newest entries
    // appear bright; older entries get an age-based fade and
    // are eventually overwritten as the buffer wraps. The
    // visible canvas is rebuilt from this buffer every frame.
    const SUBSTEPS = 10;
    // ~1.7 s of trail — long enough that the rapidly-precessing orbit
    // accumulates into a visible molecular/wireframe SHELL at any instant,
    // not just a swinging ring. (Was 36 / ~0.6 s.)
    const TRAIL_FRAMES = 100;
    const BUFFER_LEN = TRAIL_FRAMES * SUBSTEPS; // 1000
    const FIELDS = 4;
    const trail = new Float32Array(BUFFER_LEN * FIELDS);
    let trailHead = 0;
    let trailCount = 0;

    const pushSample = (
      x: number,
      y: number,
      brightness: number,
      scale: number
    ) => {
      const base = trailHead * FIELDS;
      trail[base] = x;
      trail[base + 1] = y;
      trail[base + 2] = brightness;
      trail[base + 3] = scale;
      trailHead = (trailHead + 1) % BUFFER_LEN;
      if (trailCount < BUFFER_LEN) trailCount++;
    };

    // Compute the particle's screen position + brightness at
    // virtual time `t` and push it into the trail buffer.
    const sampleParticleAt = (t: number) => {
      if (t <= 0) return;
      const alpha = alphaAt(t);
      const beta = betaAt(t);
      const gamma = gammaAt(t);
      const [jx, jy] = jitterAt(t);
      const lx = orbitR * Math.cos(alpha);
      const lz = orbitR * Math.sin(alpha);
      const [x3d, y3d, z3d] = rotate(lx, 0, lz, beta, gamma);
      const zNorm = z3d / orbitR;
      const visibility = smoothstep(-0.06, 0.12, zNorm);
      if (visibility < 0.02) return;
      const persp = 1 + zNorm * 0.3;
      const depthBright = 0.7 + 0.3 * smoothstep(-1, 1, zNorm);
      const cx = CX + x3d + jx;
      const cy = CY + y3d + jy;
      pushSample(cx, cy, visibility * depthBright, persp);
    };

    // For returning users, pre-populate the trail buffer with
    // ~0.83 s of chaotic multi-plane motion so the modal opens
    // with a dense wireframe already present.
    if (SKIP_AWAKENING) {
      const sampleDt = 1 / (60 * SUBSTEPS);
      const samples = BUFFER_LEN;
      for (let i = 0; i < samples; i++) {
        const ts = T_END - (samples - i) * sampleDt;
        if (ts <= 0) continue;
        sampleParticleAt(ts);
      }
    }

    // Time origin. If we are SKIPPING the awakening, start our
    // virtual clock at T_END (any value past T_ACCEL_END would
    // work — `revsPerSec` / `planeVariation` / `erraticness` are
    // constant in that regime).
    const T_OFFSET = SKIP_AWAKENING ? T_END : 0;
    let lastT = T_OFFSET;

    // Sample new sub-frame positions and push them into the trail
    // buffer (oldest entries get overwritten as we wrap). Split out
    // from the painting below so a HIDDEN orb can keep its trail
    // buffer current for a few pennies of trig while doing none of
    // the expensive canvas work — it then resumes with a correct
    // trail instead of a stale one.
    const advance = (dt: number) => {
      const stepDt = dt / SUBSTEPS;
      for (let s = 1; s <= SUBSTEPS; s++) {
        const ts = lastT + s * stepDt;
        sampleParticleAt(ts);
      }
    };

    const paint = (t: number) => {
      // Clear the canvas to fully transparent every frame. No
      // composite-out fade trick, no accumulated residue —
      // anywhere the trail buffer isn't being drawn, the
      // canvas is genuinely transparent and the dark modal
      // background shows through cleanly.
      ctx.clearRect(0, 0, W, H);

      if (trailCount === 0) return;

      // Intro fade-in. Multiplies every sprite's alpha for the
      // first ~250 ms after drawing actually begins, masking any
      // residual GPU / compositing jank on the first real drawing
      // frames. For SKIP_AWAKENING, T_OFFSET = T_END so t is
      // always well past this window and the multiplier is 1.
      const introFade = smoothstep(0, 0.25, t);
      if (introFade <= 0) return;

      // Iterate from OLDEST to NEWEST so the brightest (newest)
      // head paints on top of dimmer tail pixels. Age 0 = newest.
      const oldestIdx =
        (trailHead - trailCount + BUFFER_LEN) % BUFFER_LEN;
      const denom = Math.max(1, trailCount - 1);
      for (let k = 0; k < trailCount; k++) {
        const idx = (oldestIdx + k) % BUFFER_LEN;
        const base = idx * FIELDS;
        const x = trail[base];
        const y = trail[base + 1];
        const brightness = trail[base + 2];
        const scale = trail[base + 3];
        const age = (trailCount - 1 - k) / denom;
        // Smooth age curve — newest 1.0, ~midway 0.35, oldest 0.
        // Gentler age falloff (was 1.4) so the long trail stays lit along its
        // whole length — the accumulated shell reads solid, not a bright head
        // with a quick-fading tail.
        const ageAlpha = Math.pow(1 - age, 0.7);
        const finalAlpha = brightness * ageAlpha * introFade;
        if (finalAlpha < 0.008) continue;
        ctx.globalAlpha = finalAlpha;
        const drawSize = SPRITE_SIZE * scale;
        ctx.drawImage(
          sprite,
          x - drawSize / 2,
          y - drawSize / 2,
          drawSize,
          drawSize
        );
      }
      ctx.globalAlpha = 1;
    };

    const drawFrame = (t: number, dt: number) => {
      advance(dt);
      paint(t);
    };

    /* ── Is the orb actually SEEN? ──────────────────────────────
     * An IntersectionObserver answers "is it in the viewport", NOT
     * "is anything drawn on top of it". The live room slides
     * full-width opaque drawers (Chat / Decks) over the speaker
     * grid, so the co-host orb sits behind a solid panel while
     * still repainting its canvas on every frame.
     *
     * That repaint is NOT free even though nobody can see it: a
     * canvas whose contents change every frame keeps the
     * compositor in a continuously-animating pipeline, and that
     * pipeline presents input-driven updates ~2 frames late.
     * Measured on /liveroom-v2-preview 2026-08-12, hovering a deck
     * tab with the Decks drawer open (which fully covers the orb):
     *
     *   orb repainting  →  pointerover 56 ms, 41.6 ms of it
     *                      presentation delay (processing 0.2 ms)
     *   orb repaint off →  pointerover 16 ms, 1.3 ms presentation
     *
     * Nothing else moved that number: removing every
     * backdrop-filter, removing the orb's drop-shadow + brightness
     * filters, dropping the sprite count 4x, and dropping
     * `desynchronized` were all inside the noise.
     *
     * Hit-testing is the only way to detect occlusion here —
     * IntersectionObserver v2 (`trackVisibility`) reports any
     * filtered subtree as invisible, and this orb is wrapped in a
     * drop-shadow filter, so it would freeze a perfectly visible
     * orb.
     *
     * The test FAILS OPEN: anything ambiguous counts as visible,
     * so the worst case is exactly today's behaviour. Transparent
     * layers (the room's full-frame click-outside catcher sits
     * over the whole stage whenever a drawer is open) are looked
     * THROUGH — only something that actually paints an opaque
     * background counts as covering the orb. */
    const isUnoccluded = (): boolean => {
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return true;
      // Two probes down the orb's vertical centre, so a panel that
      // covers only part of the tile still leaves it "visible".
      const pts: Array<[number, number]> = [
        [r.left + r.width / 2, r.top + r.height * 0.32],
        [r.left + r.width / 2, r.top + r.height * 0.68],
      ];
      // True when nothing that actually PAINTS sits above the orb at
      // this point. Ambiguity resolves to true.
      const clearAt = (px: number, py: number): boolean => {
        const stack =
          typeof document.elementsFromPoint === "function"
            ? document.elementsFromPoint(px, py)
            : ([document.elementFromPoint(px, py)].filter(
                Boolean
              ) as Element[]);
        if (!stack.length) return true;
        for (const el of stack) {
          // Reached the orb (the wrapper is pointer-events:none, so
          // the hit is normally an ANCESTOR of the canvas) without
          // passing through anything solid → it is on show.
          if (el === canvas || el.contains(canvas) || canvas.contains(el))
            return true;
          const cs = window.getComputedStyle(el);
          // Only something effectively OPAQUE hides the orb. A tint,
          // a scrim or a translucent panel still lets it read
          // through, and freezing it under one would be a visible
          // regression — so the bar is deliberately high.
          const elemAlpha = parseFloat(cs.opacity);
          if (!(elemAlpha >= 0.9)) continue;
          const bg = cs.backgroundColor;
          const m = bg && /^rgba?\(([^)]+)\)/.exec(bg);
          const bgAlpha = m
            ? m[1].split(",").length > 3
              ? parseFloat(m[1].split(",")[3])
              : 1
            : 0;
          const paintsBg =
            bgAlpha >= 0.9 ||
            (!!cs.backgroundImage && cs.backgroundImage !== "none");
          if (paintsBg) return false; // something solid is on top
        }
        return true; // ran out of stack without hitting anything solid
      };

      let tested = 0;
      for (const [px, py] of pts) {
        if (
          px < 0 ||
          py < 0 ||
          px > window.innerWidth ||
          py > window.innerHeight
        )
          continue;
        tested++;
        // ANY clear probe means part of the orb is on show — keep
        // painting. Only when every probe we could take is blocked do
        // we call it covered.
        if (clearAt(px, py)) return true;
      }
      return tested === 0;
    };

    let rafId = 0;
    let loopStart = 0;
    let startTime = 0;
    let pausedAt = 0;
    let seen = true;
    // Primed so the FIRST drawn frame tests occlusion — an orb that
    // mounts already behind an open drawer never paints at all.
    let occlusionTick = Number.MAX_SAFE_INTEGER;
    // How often to re-test occlusion, in frames at ~75 Hz. The test
    // runs at rAF time, when layout is already clean from the frame
    // the browser just rendered, so it does not force a fresh
    // layout. Deliberately asymmetric:
    //
    //   • While the orb is ON SHOW the hit test is the only extra
    //     cost we add, so keep it rare (~0.6 s).
    //   • While it is COVERED we are already saving a full canvas
    //     repaint every frame, so we can afford to look much more
    //     often (~0.16 s) — that is what keeps the orb from sitting
    //     frozen for half a second after a drawer slides away.
    const OCCLUSION_EVERY_SEEN = 45;
    const OCCLUSION_EVERY_HIDDEN = 12;
    // Wall-clock delay before the particle does ANY work. For a
    // fresh awakening we hold the canvas completely blank /
    // transparent for ~900 ms so the browser can finish all the
    // initial modal layout + paint + CSS-animation registration
    // without the canvas competing for the main thread. The
    // particle's internal timeline (slow → accel → peak) is
    // unchanged — it just starts ~900 ms later. The CSS chrome
    // reveals (greeting at 3 s, chrome at 4.3 s) keep their
    // existing delays, so they appear as before.
    //
    // SKIP_AWAKENING (returning user with pre-painted ring) wants
    // the steady-state visual immediately, so no delay.
    const START_DELAY = SKIP_AWAKENING ? 0 : 0.9;
    const loop = (now: number) => {
      if (!loopStart) loopStart = now;
      const elapsed = (now - loopStart) / 1000;
      if (elapsed < START_DELAY) {
        // Still in the silent pre-roll. Don't even clearRect —
        // the canvas is already empty from the `canvas.width`
        // assignment, and a no-op rAF is the cheapest possible
        // frame.
        rafId = requestAnimationFrame(loop);
        return;
      }
      if (!startTime) startTime = now;
      const t = T_OFFSET + (now - startTime) / 1000;
      const dt = Math.min(0.05, Math.max(0.0001, t - lastT));
      // Re-test occlusion a few times a second rather than every
      // frame — the answer only changes when a drawer or modal
      // opens.
      if (
        occlusionTick++ >=
        (seen ? OCCLUSION_EVERY_SEEN : OCCLUSION_EVERY_HIDDEN)
      ) {
        occlusionTick = 0;
        seen = isUnoccluded();
      }
      // Always keep the trail buffer current (cheap trig); only
      // repaint the canvas when the orb is actually on show. An
      // orb behind an opaque drawer therefore resumes instantly
      // with a correct trail, having cost the compositor nothing
      // while it was hidden.
      //
      // Deliberately NOT gated on document.hidden: browsers already
      // suspend rAF in a hidden tab, and adding that check only
      // risks a blank orb on surfaces whose visibility state is
      // unusual (embedded panes, prerender).
      advance(dt);
      if (seen) paint(t);
      lastT = t;
      rafId = requestAnimationFrame(loop);
    };
    // Frozen snapshot mode: the trail buffer is already pre-
    // populated with the steady-state shell (SKIP_AWAKENING above),
    // so paint it exactly once and never start the rAF loop — a
    // chat full of bubble avatars costs zero per-frame work.
    if (frozen) {
      drawFrame(T_OFFSET + 0.0001, 0.0001);
      return;
    }

    // Scrolled out of view → stop the loop OUTRIGHT rather than
    // ticking a do-nothing rAF forever. Restarting shifts the time
    // base by exactly the paused duration, so the particle's
    // virtual clock (and therefore the visual) continues from where
    // it left off instead of jumping.
    const startLoop = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(function resume(now) {
        if (pausedAt) {
          const delta = now - pausedAt;
          if (loopStart) loopStart += delta;
          if (startTime) startTime += delta;
          pausedAt = 0;
        }
        loop(now);
      });
    };
    const stopLoop = () => {
      if (!rafId) return;
      cancelAnimationFrame(rafId);
      rafId = 0;
      pausedAt = performance.now();
    };

    startLoop();

    // rootMargin keeps an orb "live" slightly before it scrolls in, so it is
    // never caught mid-pop at the viewport edge.
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined" && canvas) {
      io = new IntersectionObserver(
        (entries) => {
          const on = entries.some((e) => e.isIntersecting);
          onScreenRef.current = on;
          if (on) {
            // Re-check occlusion on the very next frame so an orb
            // that scrolls back in doesn't wait out the tick.
            occlusionTick = Number.MAX_SAFE_INTEGER;
            startLoop();
          } else {
            stopLoop();
          }
        },
        { rootMargin: "120px" }
      );
      io.observe(canvas);
    }

    return () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      io?.disconnect();
    };
    // Intentionally only depend on `size` + `frozen`: we don't want
    // the 'powering' → 'done' flip (which changes `awakening`) to
    // restart the canvas. The captured ref handles initial mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, frozen]);

  // Wrapper animation class. During the awakening the canvas
  // handles its own internal animation, so the wrapper holds no
  // CSS animation. Post-awakening, breathing/talking apply to
  // the wrapper which transforms (scale + opacity) the whole
  // canvas as a unit.
  const wrapperAnim = awakening
    ? ""
    : talking
      ? "animate-max-voice-pulse"
      : breathing
        ? "animate-max-disc-breathe"
        : "";

  // Halo intensity around the ring. The wrapper drop-shadow
  // bleeds the ring's glow into the surrounding space — matches
  // the haze tone, brightens when speaking. Blur radii are kept
  // modest because the drop-shadow filter is per-frame: large
  // blurs (35–84px) caused noticeable stutter on lower-end
  // hardware during the busy mount window. The Haze layer behind
  // the canvas still carries the wide ambient glow.
  const haloNearOpacity = glow ? (talking ? 1 : 0.85) : 0.6;
  const haloFarOpacity = glow ? (talking ? 0.6 : 0.45) : 0.25;
  const haloNear = glow ? size * 0.07 : size * 0.045;
  const haloFar = glow ? size * 0.16 : size * 0.09;

  return (
    <div
      className={cn("absolute inset-0 pointer-events-none", wrapperAnim)}
      aria-hidden
      style={{
        filter: filterReady
          ? `drop-shadow(0 0 ${haloNear}px rgba(74, 222, 128, ${haloNearOpacity})) drop-shadow(0 0 ${haloFar}px rgba(74, 222, 128, ${haloFarOpacity}))`
          : "none",
        transformOrigin: "center",
        // GPU acceleration hint — keeps the filter / transform
        // compositing on its own layer so it doesn't fight with
        // the rest of the modal's mount work for the first few
        // frames.
        willChange: "transform, opacity, filter",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          display: "block",
        }}
      />
    </div>
  );
}

/* ─── Haze ───────────────────────────────────────────────────────
 * Wide atmospheric halo extending past the body. Gives the
 * sense of light shedding into the surrounding space. */
function Haze({ size, glow }: { size: number; glow: boolean }) {
  const hazeExtra = size * 0.55;
  const intensity = glow ? 1 : 0.65;
  return (
    <div
      aria-hidden
      className="absolute pointer-events-none"
      style={{
        inset: -hazeExtra,
        background: `radial-gradient(circle at 50% 50%,
          rgba(74, 222, 128, ${0.32 * intensity}) 0%,
          rgba(74, 222, 128, ${0.16 * intensity}) 28%,
          rgba(74, 222, 128, ${0.06 * intensity}) 52%,
          rgba(74, 222, 128, ${0.015 * intensity}) 75%,
          transparent 100%)`,
      }}
    />
  );
}

/* ─── Voice ripples ─────────────────────────────────────────────
 * Three concentric expanding rings while Max is speaking. */
function VoiceRipples({ size }: { size: number }) {
  const ringBorder = Math.max(1.5, size * 0.014);
  return (
    <>
      {[0, 600, 1200].map((delay) => (
        <span
          key={delay}
          aria-hidden
          className="absolute rounded-full pointer-events-none animate-max-voice-ripple"
          style={{
            width: size,
            height: size,
            top: "50%",
            left: "50%",
            marginLeft: -size / 2,
            marginTop: -size / 2,
            border: `${ringBorder}px solid rgba(74, 222, 128, 0.55)`,
            boxShadow:
              "0 0 8px rgba(74, 222, 128, 0.4), inset 0 0 6px rgba(74, 222, 128, 0.2)",
            animationDelay: `${delay}ms`,
          }}
        />
      ))}
    </>
  );
}
