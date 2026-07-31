// ParachuteGlyph — the airdrop parachute, as an inline SVG.
//
// WHY IT IS NOT A LUCIDE IMPORT: lucide-react 0.451.0 (this repo's pin)
// ships NO parachute icon — verified against dist/lucide-react.d.ts.
// `import { Parachute } from "lucide-react"` is a TYPE ERROR and an
// undefined component at runtime, so every surface that wants one draws
// it. It is authored in lucide's own conventions (24×24 viewBox,
// currentColor stroke, strokeWidth 2, round caps and joins) so it sits in
// a tile next to Camera / Clock without looking like a different family.
//
// WHY IT LIVES HERE: the Diamond Leaderboard had already grown two
// identical local copies (the page and its loading fallback), and the
// dock/modal twin of that board needed a third. Two is a coincidence,
// three is a fork waiting to happen — so the glyph moves to the house
// glyph shelf next to DiamondGlyph / DecksGlyph / SigmaMark, which is
// where a mark with more than one caller belongs.
//
// Paths are byte-identical to the copies it replaces, so adopting it
// changes nothing visually.

interface ParachuteGlyphProps {
  size?: number;
  className?: string;
}

export function ParachuteGlyph({ size = 15, className }: ParachuteGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      focusable="false"
    >
      {/* Canopy dome, two ribs, then the shrouds converging on the load. */}
      <path d="M2 12a10 10 0 0 1 20 0" />
      <path d="M12 2v10" />
      <path d="M7.6 2.8 5.4 12" />
      <path d="M16.4 2.8 18.6 12" />
      <path d="M2 12 12 22 22 12" />
    </svg>
  );
}
