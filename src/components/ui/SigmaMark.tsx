// Sigma's logo: the four-block mark, drawn one way everywhere. The founder
// retired the Σ glyph ("the old E mark") on 2026-12-20: "Use only the new
// four-block mark — blue gradient, no border, no outline — everywhere the
// Sigma logo appears."
//
// The vector follows the founder's logo file: a top bar, two chevrons and a
// bottom bar, with the file's gaps and soft chevron corners. It uses the file's
// own gradient: vivid cyan on the left to a deeper blue-cyan on the right, the
// chevrons lighter. The stops were sampled from the file in Display P3, with
// sRGB hex for other screens. The sign-in design canvas draws this same vector.
//
// It renders as an <img> of an inline SVG, so every instance keeps its own
// gradient ids. Inline <svg> gradients share one document-wide id space, and in
// some browsers a first copy inside a hidden (display: none) nav blanks the rest.
//
// `fill`, `stroke` and `glyphFill` are still accepted so existing call sites
// compile, and they are ignored: no frame, no outline, no tint. The mark is
// centred in the same square box as before, 84% of its height.
import { cn } from "@/lib/utils";

interface SigmaMarkProps {
  size?: number;
  className?: string;
  title?: string;
  /** Ignored: the logo has no frame (founder, 2026-12-20). */
  fill?: string;
  /** Ignored: the logo has no border or outline (founder, 2026-12-20). */
  stroke?: string;
  /** Ignored: the logo is always its own blue gradient (founder, 2026-12-20). */
  glyphFill?: string;
}

const MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 164 296"><defs><linearGradient id="a" x1="2" y1="0" x2="160" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#00eefc" style="stop-color:color(display-p3 0.427 0.902 0.969)"/><stop offset="0.5" stop-color="#00d4f5" style="stop-color:color(display-p3 0.376 0.820 0.937)"/><stop offset="1" stop-color="#08b0e0" style="stop-color:color(display-p3 0.302 0.675 0.863)"/></linearGradient><linearGradient id="b" x1="5" y1="79" x2="134" y2="141" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#89f1fe" style="stop-color:color(display-p3 0.635 0.933 0.988)"/><stop offset="0.5" stop-color="#5be6fe" style="stop-color:color(display-p3 0.510 0.886 0.984)"/><stop offset="1" stop-color="#1dcef8" style="stop-color:color(display-p3 0.376 0.780 0.949)"/></linearGradient><linearGradient id="c" x1="5" y1="217" x2="133" y2="153" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#5ae3ff" style="stop-color:color(display-p3 0.506 0.878 0.996)"/><stop offset="0.5" stop-color="#45dcfb" style="stop-color:color(display-p3 0.459 0.867 0.973)"/><stop offset="1" stop-color="#2fd0f6" style="stop-color:color(display-p3 0.412 0.812 0.969)"/></linearGradient><linearGradient id="d" x1="2" y1="0" x2="160" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#10e8fc" style="stop-color:color(display-p3 0.439 0.906 0.992)"/><stop offset="0.5" stop-color="#0bcff2" style="stop-color:color(display-p3 0.365 0.796 0.925)"/><stop offset="1" stop-color="#06aee3" style="stop-color:color(display-p3 0.294 0.655 0.847)"/></linearGradient></defs><rect x="2" y="3" width="158" height="62" rx="6" fill="url(#a)"/><path d="M7.76 81.90Q5 79 9.00 79.00L68.00 79.00Q72 79 74.83 81.83L131.17 138.17Q134 141 130.00 141.00L68.00 141.00Q64 141 61.24 138.10Z" fill="url(#b)"/><path d="M61.29 155.94Q64 153 68.00 153.00L129.00 153.00Q133 153 130.26 155.92L75.74 214.08Q73 217 69.00 217.00L9.00 217.00Q5 217 7.71 214.06Z" fill="url(#c)"/><rect x="2" y="229" width="158" height="64" rx="6" fill="url(#d)"/></svg>';
const MARK_SRC = `data:image/svg+xml,${encodeURIComponent(MARK_SVG)}`;

// The blocks span 290 of the viewBox's 296 units, so the image is drawn a
// little taller than 84% of the box to make the blocks themselves 84%.
const HEIGHT_RATIO = (0.84 * 296) / 290;
const ASPECT = 164 / 296;

export function SigmaMark({ size = 32, className, title = "Sigma" }: SigmaMarkProps) {
  const height = size * HEIGHT_RATIO;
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
      {/* An inline SVG data URI: next/image would add nothing here. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={MARK_SRC}
        alt=""
        aria-hidden
        draggable={false}
        style={{ display: "block", width: height * ASPECT, height }}
      />
    </span>
  );
}
