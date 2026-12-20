// Sigma's logo mark: the four-block mark. The founder retired the Σ glyph
// ("the old Sigma logo") on 2026-12-20.
//
// Four blocks with gaps between them, in the logo's own cyan: a top bar,
// two chevron blocks and a bottom bar. The geometry is the founder's file
// (viewBox 0 0 164 321; the blocks span x 2–160 and y 3–319), the same
// vector the sign-in canvas draws.
//
// The props are the ones this component had when it drew the Σ, so every
// call site renders the new mark unchanged:
//
//   - No colour props: the logo itself, in its four cyan tones, no frame.
//   - Fill and stroke both clear ("transparent" or "none"): the mark alone,
//     all four blocks in `glyphFill`, so state tints and inline
//     `currentColor` icons keep working.
//   - Any visible fill or stroke: the rounded-square frame the Σ sat in
//     (fill still defaults to black and stroke to white once a colour prop
//     is set), with the mark inside it.
//
// The mark is portrait (about 1 : 2), so it is centred in the square box by
// height: 84% of the box as the logo, 72% as a tinted icon, 62% in a frame
// (the frame's inner edge sits at 7.5% on each side).
import { cn } from "@/lib/utils";

interface SigmaMarkProps {
  size?: number;
  className?: string;
  title?: string;
  /** Rounded-square frame fill. Leave all three colour props out for the
   *  logo itself. Once any colour prop is set this defaults to "#000";
   *  "transparent" together with a transparent stroke drops the frame. */
  fill?: string;
  /** Rounded-square frame stroke. Defaults to "#fff" once any colour prop
   *  is set. */
  stroke?: string;
  /** One colour for all four blocks (a state tint or "currentColor").
   *  Leave it out for the logo's own cyan. */
  glyphFill?: string;
}

// The four blocks in the founder's 164 × 321 coordinates, each with its hex
// colour and the Display P3 value that browsers supporting it render.
const BARS = [
  { y: 3, height: 62, hex: "#00d4f3", p3: "color(display-p3 0.376 0.820 0.937)" },
  { y: 255, height: 64, hex: "#00c9eb", p3: "color(display-p3 0.349 0.776 0.906)" },
] as const;
const CHEVRONS = [
  { points: "5,88 72,88 134,150 64,150", hex: "#55e6fd", p3: "color(display-p3 0.502 0.890 0.980)" },
  { points: "64,170 133,170 73,234 5,234", hex: "#44e1fd", p3: "color(display-p3 0.463 0.871 0.976)" },
] as const;

const isClear = (c: string) => c === "transparent" || c === "none";

export function SigmaMark({
  size = 32,
  className,
  title = "Sigma",
  fill,
  stroke,
  glyphFill,
}: SigmaMarkProps) {
  const custom = fill !== undefined || stroke !== undefined || glyphFill !== undefined;
  const frameFill = fill ?? "#000";
  const frameStroke = stroke ?? "#fff";
  const framed = custom && !(isClear(frameFill) && isClear(frameStroke));
  const height = framed ? 62 : glyphFill ? 72 : 84;
  // Centre the blocks (their middle is x 81, y 161) on the box's middle.
  const transform = `translate(50 50) scale(${height / 316}) translate(-81 -161)`;

  return (
    <span
      className={cn(
        "inline-flex items-center justify-center align-middle select-none",
        className
      )}
      style={{ width: size, height: size, lineHeight: 0 }}
      aria-label={title}
      title={title}
    >
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="geometricPrecision"
        aria-hidden
        // `display: block` kills the inline-baseline gap that would
        // otherwise nudge the SVG a couple of pixels inside its
        // parent's text rhythm.
        style={{ display: "block" }}
      >
        {framed && (
          // 5-unit stroke at a 5-unit inset: the inner edge runs from 7.5
          // to 92.5, centred on (50, 50).
          <rect
            x="5"
            y="5"
            width="90"
            height="90"
            rx="22"
            ry="22"
            fill={frameFill}
            stroke={frameStroke}
            strokeWidth="5"
          />
        )}
        <g transform={transform}>
          {BARS.map((b) => (
            <rect
              key={b.y}
              x="2"
              y={b.y}
              width="158"
              height={b.height}
              rx="6"
              fill={glyphFill ?? b.hex}
              style={glyphFill ? undefined : { fill: b.p3 }}
            />
          ))}
          {CHEVRONS.map((c) => (
            <polygon
              key={c.points}
              points={c.points}
              fill={glyphFill ?? c.hex}
              style={glyphFill ? undefined : { fill: c.p3 }}
            />
          ))}
        </g>
      </svg>
    </span>
  );
}
