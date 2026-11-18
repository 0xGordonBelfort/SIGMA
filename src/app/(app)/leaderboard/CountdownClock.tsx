"use client";

// Doomsday digital clock counting down to the airdrop.
// Black-and-white aesthetic — fixed-width digits, hairline border boxes.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

// April 13, 2028 at 7 PM Eastern.
// In April, US Eastern is on EDT (UTC-4), so 7 PM EDT = 23:00 UTC.
const TARGET = new Date(Date.UTC(2028, 3, 13, 23, 0, 0));

interface Parts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  done: boolean;
}

function diff(now: Date): Parts {
  let ms = TARGET.getTime() - now.getTime();
  if (ms <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, done: true };
  }
  const days = Math.floor(ms / (1000 * 60 * 60 * 24));
  ms -= days * 1000 * 60 * 60 * 24;
  const hours = Math.floor(ms / (1000 * 60 * 60));
  ms -= hours * 1000 * 60 * 60;
  const minutes = Math.floor(ms / (1000 * 60));
  ms -= minutes * 1000 * 60;
  const seconds = Math.floor(ms / 1000);
  return { days, hours, minutes, seconds, done: false };
}

/** Design width (px) of the md clock: four cells wide enough for the 3-digit
 *  day count at 36px and the SECONDS label at 10px tracking-widest. At or
 *  above it the grid stays fluid (up to max-w-md) exactly as before. */
const MD_DESIGN_W = 420;
/** The sm clock's design width — same rule, its own smaller cells. */
const SM_DESIGN_W = 300;

/** ONE scale factor for the whole clock (app-wide responsive rule: the same
 *  design, smaller — never a re-flow). Below the design width the grid keeps
 *  its design width and zooms by k = w / designW, so the digits, labels,
 *  gaps, padding, radii and the cell height all shrink together and nothing
 *  spills past a cell border. `--hair` divides the 1px cell border back by k
 *  so the hairline stays 1px. */
function useClockZoom(designW: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const next = w > 0 && w < designW ? Math.max(0.5, w / designW) : 1;
      setK((prev) => (Math.abs(prev - next) > 0.001 ? next : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [designW]);
  const style: CSSProperties | undefined =
    k < 1
      ? ({ width: designW, zoom: k, "--hair": `${1 / k}px` } as CSSProperties)
      : undefined;
  return { ref, style };
}

export function CountdownClock({
  variant = "bitcoin",
  size = "md",
}: {
  /** Visual treatment.
   *  • "bitcoin" — green digits + green border + green glow on each
   *    cell. The "bitcoin" name preserves the halving cultural tie-in
   *    in the codebase, but colors are Sigma-green to match the rest
   *    of the app's points theme (the airdrop is points-based, after
   *    all — green is the points color).
   *  • "neutral" — original white-on-black look. Opt-out for
   *    surfaces that want the plain version. */
  variant?: "bitcoin" | "neutral" | "outline";
  /** Cell size. "md" is the original full-width treatment; "sm"
   *  shrinks the cells (smaller digits, less padding, tighter gap)
   *  so the countdown can sit inside a compact card next to other
   *  same-height cards. */
  size?: "md" | "sm";
} = {}) {
  const [parts, setParts] = useState<Parts>(() => diff(new Date()));
  const fit = useClockZoom(size === "sm" ? SM_DESIGN_W : MD_DESIGN_W);

  useEffect(() => {
    const id = setInterval(() => setParts(diff(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  if (parts.done) {
    return (
      <div className="text-center py-6">
        <div
          className={
            variant === "bitcoin"
              ? "text-3xl font-bold tracking-tight text-green-400"
              : "text-3xl font-bold tracking-tight"
          }
          style={
            variant === "bitcoin"
              ? {
                  textShadow:
                    "0 0 12px rgba(74, 222, 128, 0.85), 0 0 28px rgba(74, 222, 128, 0.5)",
                }
              : undefined
          }
        >
          Airdrop live
        </div>
        <div className="text-sm text-ink-300 mt-1">Claim window open.</div>
      </div>
    );
  }

  return (
    // Measuring box: the grid inside may be zoomed, so the available width
    // is read from this unzoomed wrapper.
    <div ref={fit.ref} className="max-w-md mx-auto">
    <div
      style={fit.style}
      className={
        size === "sm"
          ? "grid grid-cols-4 gap-1.5"
          : "grid grid-cols-4 gap-3"
      }
    >
      <Cell
        value={parts.days}
        label="Days"
        pad={3}
        variant={variant}
        size={size}
      />
      <Cell
        value={parts.hours}
        label="Hours"
        variant={variant}
        size={size}
      />
      <Cell
        value={parts.minutes}
        label="Minutes"
        variant={variant}
        size={size}
      />
      <Cell
        value={parts.seconds}
        label="Seconds"
        variant={variant}
        size={size}
      />
    </div>
    </div>
  );
}

function Cell({
  value,
  label,
  pad = 2,
  variant = "neutral",
  size = "md",
}: {
  value: number;
  label: string;
  pad?: number;
  variant?: "bitcoin" | "neutral" | "outline";
  size?: "md" | "sm";
}) {
  const isBitcoin = variant === "bitcoin";
  // "outline" = the green cell border WITHOUT the bitcoin halo. It exists
  // because the dock/modal panel wants each cell rimmed green while the
  // digits stay white — previously done by reaching into this component's
  // DOM from a caller (`[&>div>div]:!border-…`), which would have broken
  // silently the moment this markup gained a wrapper. Outline must fall on
  // the NON-bitcoin side of every other branch below (no box-shadow, no
  // green digits, no text-shadow), so it is only ever consulted here.
  const isOutline = variant === "outline";
  const isSm = size === "sm";
  return (
    <div
      className={
        (isBitcoin
          ? "rounded-xl border border-green-500/70 bg-ink-800 text-center"
          : isOutline
            ? "rounded-xl border border-green-500/60 bg-ink-800 text-center"
            : "rounded-xl border border-ink-400 bg-ink-800 text-center") +
        (isSm ? " px-1.5 py-2" : " p-3 rounded-2xl") +
        // 1px at any zoom (the clock sets --hair = 1/k when it scales).
        " [border-width:var(--hair,1px)]"
      }
      style={
        isBitcoin
          ? {
              boxShadow: isSm
                ? "0 0 10px rgba(74, 222, 128, 0.30), inset 0 0 10px rgba(74, 222, 128, 0.10)"
                : "0 0 12px rgba(74, 222, 128, 0.30), inset 0 0 12px rgba(74, 222, 128, 0.10)",
            }
          : undefined
      }
    >
      <div
        // The digits are seeded from diff(new Date()) during SSR and
        // recomputed at hydration — a second boundary can tick between
        // the two, so the server/client first paints may disagree by
        // one digit. That's expected (the 1s interval corrects it
        // immediately), so suppress the hydration warning rather than
        // flash a placeholder on every load.
        suppressHydrationWarning
        className={
          "font-extrabold tabular-nums tracking-wider " +
          // One design size; phones get it through the clock's zoom, not a
          // breakpoint hop (was text-3xl sm:text-4xl).
          // leading-10 on md: the old sm:text-4xl's 40px line box beat
          // leading-none from its media query, so 40px IS the design height.
          (isSm ? "text-2xl leading-none" : "text-4xl leading-10") +
          " " +
          (isBitcoin ? "text-green-400" : "text-white")
        }
        style={{
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          textShadow: isBitcoin
            ? isSm
              ? "0 0 8px rgba(74, 222, 128, 0.85), 0 0 16px rgba(74, 222, 128, 0.45)"
              : "0 0 8px rgba(74, 222, 128, 0.85), 0 0 18px rgba(74, 222, 128, 0.4)"
            : undefined,
        }}
      >
        {String(value).padStart(pad, "0")}
      </div>
      <div
        className={
          (isSm ? "mt-1 text-[9px]" : "mt-1 text-[10px]") +
          " uppercase tracking-widest font-bold " +
          (isBitcoin ? "text-green-300/85" : "text-ink-300")
        }
      >
        {label}
      </div>
    </div>
  );
}
