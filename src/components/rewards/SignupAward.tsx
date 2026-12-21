"use client";

// The signup award: the founder's approved canvas boards "10 · 1,000 Diamonds
// on signup" (Reward, 390×844) and Web-Reward (1280×800), 2026-12-20. One
// component: the phone layout below 768 px (content 120 px down at 844 tall,
// Start trading pinned to the bottom), the web layout from 768 (the lockup top
// right, one centred column). In between, the stack's sizes grow with the
// window from the phone values to the web ones (the canvas draws the web
// award at 1.1 times the phone one); only the mark steps, at 768.
//
// THE GRANT COMES FIRST (founder rule D10: the counter moves only on recorded
// points). On mount the award asks POST /api/me/grants/signup, once more if
// that fails, and celebrates only once the server says the grant is recorded
// ("paid", or "already" when it was paid before). Until then the mark and
// Start trading show and the words wait, their space kept. If both attempts
// fail, nothing claims the grant: the heading, a short error line and Start
// trading; the feed then retries quietly (SignupGrantRetry).
//
// THE FOUNDER'S RULES HERE: the four-block mark is the logo, bare, with its
// cyan halo and glow and no tile, ring or outline; "Start trading" and the
// mark stay exactly as the canvas draws them (this board does not take the
// Punch card treatment); green only on the amount and the button; no helper
// lines under the button. Reduced motion shows the finished picture: no
// confetti, no sparks, no pops, +1,000 at once.
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { inter } from "@/lib/fonts/inter";
import { PRIMARY_CLASS } from "@/components/signin/tokens";
import { SigninLockup } from "@/components/signin/SigninLockup";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";

const GRANT_URL = "/api/me/grants/signup";
/** Each attempt gives up after this long, so a hung request still ends. */
const REQUEST_TIMEOUT_MS = 8000;
const RETRY_AFTER_MS = 800;
/** The counter's run: 0 to the amount, ease-out cubic (the canvas's script). */
const COUNT_MS = 1500;

// SigmaMark draws its image at this share of `size` (HEIGHT_RATIO in
// SigmaMark.tsx). These sizes give the canvas's mark heights: 117 px on the
// phone and 129 on the web. (The web lockup is the shared SigninLockup.)
const MARK_RATIO = (0.84 * 296) / 290;
const PHONE_MARK = 117 / MARK_RATIO;
const WEB_MARK = 129 / MARK_RATIO;

/** A length that grows with the window from its phone value (a 390 px
 *  window) to its web value (1280 px and wider). */
const fluid = (phone: number, web: number) =>
  `clamp(${phone}px, calc(${phone}px + ${web - phone} * (100vw - 390px) / 890), ${web}px)`;

const HERO_W = fluid(220, 235);
const HERO_H = fluid(190, 205);

const ERROR_LINE =
  "We couldn\u2019t add your diamonds yet. We\u2019ll try again on your home screen.";

const AWARD_CSS = `
@keyframes awFall{0%{transform:translateY(-900px);opacity:1}62%{transform:translateY(0);opacity:1}100%{transform:translateY(620px);opacity:0}}
@keyframes awSpin{from{transform:rotate(calc(var(--r) - 540deg))}}
@keyframes awGemPop{from{transform:scale(.55)}70%{transform:scale(1.12)}}
@keyframes awBurst{from{transform:translate(0,0) scale(.5);opacity:1}}
@keyframes awAmtPop{from{transform:scale(.7)}60%{transform:scale(1.08)}}
@keyframes awFade{from{opacity:0}}
.aw-cf{opacity:0;animation:awFall 3.2s cubic-bezier(.25,.55,.5,1) both}
.aw-cf>i{display:block;animation:awSpin 2.6s ease-out both}
.aw-gem{animation:awGemPop .6s cubic-bezier(.2,.9,.3,1.2) .15s both}
.aw-pt{animation:awBurst 1.1s cubic-bezier(.15,.7,.3,1) .25s both}
.aw-amt{animation:awAmtPop .6s cubic-bezier(.2,.9,.3,1.2) .35s both}
.aw-fade{animation:awFade .4s ease-out}
.aw-ripple{transition:opacity .5s ease-out}
@media (prefers-reduced-motion: reduce){.aw-cf,.aw-cf>i,.aw-gem,.aw-pt,.aw-amt,.aw-fade{animation:none}.aw-cf{display:none}.aw-ripple{transition:none}}
`;

// ── The grant ────────────────────────────────────────────────────────────

type Phase = "pending" | "won" | "failed";

/** Records the signup grant: "won" once the server has it on the account. */
async function claimSignupGrant(): Promise<Exclude<Phase, "pending">> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, RETRY_AFTER_MS));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(GRANT_URL, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        signal: ctrl.signal,
      });
      const body: unknown = await res.json().catch(() => null);
      const status =
        body && typeof body === "object"
          ? (body as { status?: unknown }).status
          : undefined;
      if (res.ok && (status === "paid" || status === "already")) return "won";
      // Answers another attempt cannot change: signed out, or not owed.
      if (res.status === 401 || status === "ineligible") return "failed";
    } catch {
      // The network, or the timeout: ask once more.
    } finally {
      clearTimeout(timer);
    }
  }
  return "failed";
}

// ── Reduced motion ───────────────────────────────────────────────────────

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReduced(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(REDUCED_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const reducedNow = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia(REDUCED_QUERY).matches;
const reducedOnServer = () => false;

// ── The counter ──────────────────────────────────────────────────────────

/** "+0" … "+1,000" over 1.5 s, ease-out cubic, from when it mounts (the
 *  moment the grant is recorded). Reduced motion: the amount at once. Its own
 *  component, so the count re-renders only this text. */
function CountUp({ to, reduced }: { to: number; reduced: boolean }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.max(0, Math.min(1, (now - t0) / COUNT_MS));
      setN(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{`+${(reduced ? to : n).toLocaleString("en-US")}`}</>;
}

// ── The dot ripple (the canvas's ripple.py, drawn on a <canvas>) ─────────

interface RippleSpec {
  w: number;
  h: number;
  cx: number;
  cy: number;
  R: number;
  lam: number;
  squash: number;
  edge: number;
  fadeTop: readonly [number, number];
  fadeBottom: readonly [number, number];
}

// RIPPLE_M at 390×640 (centre 195, 250) and RIPPLE_W at 1000×620 (centre
// 500, 250), as the Reward and Web-Reward boards draw them.
const PHONE_RIPPLE: RippleSpec = {
  w: 390, h: 640, cx: 195, cy: 250, R: 190, lam: 90, squash: 1.22, edge: 70,
  fadeTop: [0, 70], fadeBottom: [470, 620],
};
const WEB_RIPPLE: RippleSpec = {
  w: 1000, h: 620, cx: 500, cy: 250, R: 280, lam: 110, squash: 1.2, edge: 170,
  fadeTop: [40, 200], fadeBottom: [460, 600],
};
/** How far below the mark's centre each board puts the ripple's centre (px):
 *  35 on Reward, 49 on Web-Reward at 1280×800. The ripple hangs from the
 *  hero, so it stays with the mark at every window height. */
const PHONE_RIPPLE_DROP = 35;
const WEB_RIPPLE_DROP = 49;
const DOT_SPACING = 10;
const DOT_R = 1.5;
const RING_AMT = 0.28;
const GAIN = 0.16;
const BASE = 0.03;
const MIN_OPACITY = 0.04;

const smoothstep = (e0: number, e1: number, x: number) => {
  if (e1 === e0) return x >= e1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function drawRipple(canvas: HTMLCanvasElement, s: RippleSpec) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(s.w * dpr);
  canvas.height = Math.round(s.h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, s.w, s.h);
  ctx.fillStyle = "#ffffff";
  const nx = Math.floor(s.w / DOT_SPACING) + 1;
  const ny = Math.floor(s.h / DOT_SPACING) + 1;
  const x0 = (s.w - (nx - 1) * DOT_SPACING) / 2;
  const y0 = DOT_SPACING / 2;
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * DOT_SPACING;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * DOT_SPACING;
      const d = Math.hypot(x - s.cx, (y - s.cy) * s.squash);
      const fall = Math.exp(-((d / s.R) ** 2));
      const ring = 0.5 + 0.5 * Math.cos((2 * Math.PI * d) / s.lam);
      const v =
        smoothstep(0, s.edge, x) *
        smoothstep(0, s.edge, s.w - x) *
        smoothstep(s.fadeTop[0], s.fadeTop[1], y) *
        (1 - smoothstep(s.fadeBottom[0], s.fadeBottom[1], y));
      const b = fall * (1 - RING_AMT + RING_AMT * ring * ring) * v;
      const opacity = BASE * v + GAIN * b;
      if (opacity < MIN_OPACITY) continue;
      ctx.globalAlpha = Math.min(opacity, 0.9);
      ctx.beginPath();
      ctx.arc(x, y, DOT_R, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function RippleField({ spec }: { spec: RippleSpec }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    drawRipple(ref.current, spec);
    setDrawn(true);
  }, [spec]);
  return (
    <canvas
      ref={ref}
      className={cn("aw-ripple block", drawn ? "opacity-100" : "opacity-0")}
      style={{ width: spec.w, height: spec.h, filter: "blur(0.3px)" }}
    />
  );
}

// ── Sparks and confetti ──────────────────────────────────────────────────

/** The 24 white sparks that fly out from behind the mark (px from its centre;
 *  the same on the web board). */
const SPARKS: readonly (readonly [number, number])[] = [
  [141, -9], [142, 33], [93, 58], [127, 100], [66, 101], [19, 135],
  [-11, 137], [-34, 110], [-86, 139], [-110, 109], [-97, 51], [-142, 29],
  [-107, 5], [-129, -47], [-138, -90], [-112, -124], [-83, -136], [-46, -162],
  [10, -111], [21, -118], [80, -108], [91, -86], [114, -65], [138, -42],
];

const SPARK_PATH =
  "M12 1.5 C12.9 8.4 15.6 11.1 22.5 12 C15.6 12.9 12.9 15.6 12 22.5 C11.1 15.6 8.4 12.9 1.5 12 C8.4 11.1 11.1 8.4 12 1.5 Z";

/** A small seeded generator, so the confetti is the same on every visit. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONFETTI_COLOURS = [
  "#ffffff", "#ffffff", "#e4e4e7", "#a1a1aa", "#fbbf24", "#fcd34d", "#ffffff",
] as const;
/** The phone board drops 70 pieces, the web board 120. */
const PHONE_PIECES = 70;
const WEB_PIECES = 120;

interface Piece {
  /** Where it rests: x as a share of the width inside a 4 px / 12 px margin,
   *  y as a share of the height (the top 78%). */
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  colour: string;
  rotate: number;
  duration: number;
  delay: number;
}

/** The canvas's confetti recipe: squares, bars, diamonds and dots. */
const CONFETTI: readonly Piece[] = (() => {
  const rnd = mulberry32(7);
  const between = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  return Array.from({ length: WEB_PIECES }, () => {
    const x = rnd();
    const y = between(0, 0.78);
    const kind = Math.floor(rnd() * 4); // 0 square, 1 bar, 2 diamond, 3 dot
    const colour = CONFETTI_COLOURS[Math.floor(rnd() * CONFETTI_COLOURS.length)];
    const sz = between(5, 9);
    const [w, h, radius] =
      kind === 0 ? [sz, sz, 1.5]
      : kind === 1 ? [sz * 0.55, sz * 1.6, 1]
      : kind === 2 ? [sz, sz, 1]
      : [sz * 0.8, sz * 0.8, sz];
    const rotate = between(0, 360) + (kind === 2 ? 45 : 0);
    return { x, y, w, h, radius, colour, rotate, duration: between(2.1, 3.4), delay: between(0, 0.7) };
  });
})();

function Confetti() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {CONFETTI.map((p, k) => {
        const timing = {
          animationDuration: `${p.duration.toFixed(2)}s`,
          animationDelay: `${p.delay.toFixed(2)}s`,
        };
        return (
          <span
            key={k}
            className={cn("aw-cf absolute", k >= PHONE_PIECES && "max-md:hidden")}
            style={{
              left: `calc(4px + ${p.x.toFixed(4)} * (100% - 16px))`,
              top: `${(p.y * 100).toFixed(2)}%`,
              ...timing,
            }}
          >
            <i
              style={
                {
                  "--r": `${p.rotate.toFixed(0)}deg`,
                  width: `${p.w.toFixed(1)}px`,
                  height: `${p.h.toFixed(1)}px`,
                  borderRadius: `${p.radius.toFixed(1)}px`,
                  background: p.colour,
                  transform: `rotate(${p.rotate.toFixed(0)}deg)`,
                  ...timing,
                } as CSSProperties
              }
            />
          </span>
        );
      })}
    </div>
  );
}

// ── The lockup (web header) ──────────────────────────────────────────────


// ── The award ────────────────────────────────────────────────────────────

export function SignupAward({ amount, next }: { amount: number; next: string }) {
  const [phase, setPhase] = useState<Phase>("pending");
  const asked = useRef(false);
  const reduced = useSyncExternalStore(subscribeReduced, reducedNow, reducedOnServer);

  useEffect(() => {
    // One claim per mount, Strict Mode's second effect run included.
    if (asked.current) return;
    asked.current = true;
    void claimSignupGrant().then(setPhase);
  }, []);

  const won = phase === "won";
  const shown = amount.toLocaleString("en-US");

  return (
    <div
      className={cn(
        inter.className,
        "relative isolate flex min-h-[100dvh] flex-col overflow-hidden bg-black text-white antialiased"
      )}
    >
      <style>{AWARD_CSS}</style>

      <header className="hidden justify-end px-[26px] py-[18px] md:flex">
        <SigninLockup height={40} />
      </header>

      <main className="flex flex-1 flex-col items-center px-6 pt-[clamp(40px,14.22dvh,150px)] md:justify-center md:pb-14 md:pt-0">
        <div className="flex w-full max-w-[440px] flex-1 flex-col md:flex-none md:gap-8">
          <div className="flex flex-col items-center text-center">
            {/* The hero: the mark with its cyan halo and glow, the sparks
                behind it, and the dot ripple behind everything. */}
            <div
              className="relative flex flex-none items-center justify-center"
              style={{ width: HERO_W, height: HERO_H }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 -z-10 md:hidden"
                style={{
                  top: `calc(${HERO_H} / 2 - ${PHONE_RIPPLE.cy - PHONE_RIPPLE_DROP}px)`,
                  marginLeft: -PHONE_RIPPLE.w / 2,
                }}
              >
                <RippleField spec={PHONE_RIPPLE} />
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 -z-10 hidden md:block"
                style={{
                  top: `calc(${HERO_H} / 2 - ${WEB_RIPPLE.cy - WEB_RIPPLE_DROP}px)`,
                  marginLeft: -WEB_RIPPLE.w / 2,
                }}
              >
                <RippleField spec={WEB_RIPPLE} />
              </div>
              <span
                aria-hidden="true"
                className="absolute -inset-10"
                style={{
                  background:
                    "radial-gradient(closest-side, rgba(0,212,243,0.14), rgba(0,212,243,0) 72%)",
                }}
              />
              {won && (
                <span aria-hidden="true" className="absolute inset-0">
                  {SPARKS.map(([dx, dy], k) => (
                    <span
                      key={k}
                      className="aw-pt absolute left-1/2 top-1/2 -ml-[7px] -mt-[7px] opacity-0"
                      style={{ transform: `translate(${dx}px, ${dy}px) scale(1)` }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" className="block">
                        <path d={SPARK_PATH} fill="#ffffff" fillOpacity="0.92" />
                      </svg>
                    </span>
                  ))}
                </span>
              )}
              <span
                role="img"
                aria-label="Sigma"
                className="aw-gem relative flex items-center justify-center"
                style={{ filter: "drop-shadow(0 0 16px rgba(0,212,243,0.32))" }}
              >
                <SigmaMark size={PHONE_MARK} title="" className="md:hidden" />
                <SigmaMark size={WEB_MARK} title="" className="hidden md:inline-flex" />
              </span>
            </div>

            {/* What the grant says, shown once the server has recorded it. */}
            <div
              className={cn(
                "flex flex-col items-center",
                phase === "pending" ? "invisible" : "aw-fade"
              )}
            >
              {phase !== "failed" && (
                <>
                  <div
                    aria-hidden="true"
                    className={cn(
                      "text-[#4ade80] font-extrabold leading-none tracking-[-0.02em] tabular-nums",
                      won && "aw-amt"
                    )}
                    style={{
                      marginTop: fluid(14, 15),
                      fontSize: fluid(56, 62),
                      textShadow:
                        "0 0 18px rgba(74,222,128,0.55), 0 0 38px rgba(74,222,128,0.32), 0 0 70px rgba(74,222,128,0.18)",
                    }}
                  >
                    {won ? <CountUp to={amount} reduced={reduced} /> : "+0"}
                  </div>
                  <span className="sr-only">{`+${shown}`}</span>
                  <div className="mt-[10px] text-[13px] font-bold uppercase leading-[normal] tracking-[0.14em] text-[#c4c4cc]">
                    Diamonds
                  </div>
                </>
              )}
              <h1
                className="text-balance font-bold leading-[1.2] tracking-[-0.015em] text-white"
                style={{ marginTop: fluid(26, 29), fontSize: fluid(26, 29) }}
              >
                Welcome to Sigma
              </h1>
              {phase === "failed" ? (
                <p
                  role="alert"
                  className="mt-[10px] max-w-[320px] text-balance text-[16px] font-normal leading-6 text-[#fca5a5]"
                >
                  {ERROR_LINE}
                </p>
              ) : (
                <p className="mt-[10px] max-w-[320px] text-balance text-[16px] font-normal leading-6 text-[#c4c4cc]">
                  {`Your first ${shown} diamonds are in. Take the tour from your home screen for ${shown} more.`}
                </p>
              )}
            </div>
          </div>

          <div className="mt-auto pb-[calc(34px+env(safe-area-inset-bottom))] pt-8 md:mt-0 md:p-0">
            {/* A full page load, as after every sign-in, so the wallets start. */}
            <a href={next} className={PRIMARY_CLASS}>
              Start trading
            </a>
          </div>
        </div>
      </main>

      {won && <Confetti />}
    </div>
  );
}
