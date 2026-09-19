// 7-segment LCD — inline SVG, no font. LOCKED geometry (ported verbatim
// from the Live Room drawer's first implementation, liveroom/content/
// ContentSlot.tsx): 100-unit cell, 56-wide digits, pill segments (rx 7),
// ghost segments at .09 behind every digit, group skewX(-6).
//
// Extended for the buy-volume ticker per the V15 mockup's segSvg():
//   • "," / "." glyphs (13-wide, descend below the digit baseline)
//   • ghost=false renders lit segments only (the ticker's bright digits)

const LCD_SEGS: Record<string, [number, number, number, number]> = {
  A: [10, 0, 36, 14],
  B: [42, 8, 14, 38],
  C: [42, 54, 14, 38],
  D: [10, 86, 36, 14],
  E: [0, 54, 14, 38],
  F: [0, 8, 14, 38],
  G: [10, 43, 36, 14],
};
const LCD_DIGITS: Record<string, string> = {
  "0": "ABCDEF",
  "1": "BC",
  "2": "ABGED",
  "3": "ABCDG",
  "4": "FGBC",
  "5": "AFGCD",
  "6": "AFGEDC",
  "7": "ABC",
  "8": "ABCDEFG",
  "9": "ABCFGD",
};

const CHAR_W = 56;
const NARROW_W = 13; // "," and "."
const GAP = 14;
const PAD = 12; // headroom so the skew never clips the leftmost glyph

export function SevenSegLCD({
  value,
  color,
  height = 15,
  ghost = true,
}: {
  value: string;
  color: string;
  height?: number;
  /** false → no dim off-segments (the buy ticker's bright digits). */
  ghost?: boolean;
}) {
  const glyphs: { ch: string; x: number }[] = [];
  let x = 0;
  for (const ch of value.split("")) {
    glyphs.push({ ch, x });
    x += (ch === "," || ch === "." || ch === ":" ? NARROW_W : CHAR_W) + GAP;
  }
  const w = Math.max(1, x - GAP) + PAD * 2;
  return (
    <svg
      viewBox={`0 0 ${w} 100`}
      height={height}
      width={(height * w) / 100}
      aria-hidden
      // Commas/periods descend below the 100-unit cell (mockup geometry).
      style={{ display: "block", overflow: "visible" }}
    >
      <g transform={`translate(${PAD},0) skewX(-6)`}>
        {glyphs.map(({ ch, x }, i) => {
          if (ch === "%") {
            return (
              <g
                key={i}
                transform={`translate(${x},0)`}
                stroke={color}
                strokeWidth={10}
                fill="none"
              >
                <circle cx={13} cy={19} r={11} />
                <circle cx={43} cy={81} r={11} />
                <line x1={5} y1={94} x2={51} y2={6} strokeLinecap="round" />
              </g>
            );
          }
          if (ch === ":") {
            // Clock colon (dock semi Predictions countdown): two dots on the
            // digit's mid-lines, the narrow cell.
            return (
              <g key={i} fill={color}>
                <rect x={x} y={26} width={13} height={14} rx={6.5} />
                <rect x={x} y={60} width={13} height={14} rx={6.5} />
              </g>
            );
          }
          if (ch === ",") {
            return (
              <rect
                key={i}
                x={x}
                y={90}
                width={13}
                height={24}
                rx={6.5}
                fill={color}
              />
            );
          }
          if (ch === ".") {
            return (
              <rect
                key={i}
                x={x}
                y={100}
                width={13}
                height={14}
                rx={6.5}
                fill={color}
              />
            );
          }
          const on = LCD_DIGITS[ch] ?? "";
          return (
            <g key={i} transform={`translate(${x},0)`} fill={color}>
              {Object.entries(LCD_SEGS).map(([seg, [sx, sy, sw, sh]]) => {
                const lit = on.includes(seg);
                if (!lit && !ghost) return null;
                return (
                  <rect
                    key={seg}
                    x={sx}
                    y={sy}
                    width={sw}
                    height={sh}
                    rx={7}
                    opacity={lit ? 1 : 0.09}
                  />
                );
              })}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
