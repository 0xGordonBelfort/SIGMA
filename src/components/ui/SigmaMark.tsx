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
// It renders as an <img> of a static SVG file, so every instance keeps its own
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

// The mark itself, a static file (public/sigma-mark.svg; public/sigma-logo.svg
// is the same drawing on a square). One cached request, instead of a 3 KB
// data URI repeated in the HTML for every instance on a long list.
const MARK_SRC = "/sigma-mark.svg";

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
      {/* A small static SVG: next/image would add nothing here. */}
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
