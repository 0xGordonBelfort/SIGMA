// The X mark, inline. currentColor so the tile that hosts it owns the colour
// (idle white, held green) the same way every lucide glyph in the profile
// action row does — no brand blue, no image request, no rounded anything.

interface XLogoProps {
  size?: number;
  className?: string;
}

export function XLogo({ size = 14, className }: XLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      className={className}
    >
      {/* The 2023 mark: two strokes, the descending one broken by the
          ascending one. Drawn as a single filled path so it stays crisp at
          14px where two stroked lines would alias into a blob. */}
      <path d="M17.53 3h3.03l-6.62 7.57L21.72 21h-6.1l-4.78-6.25L5.37 21H2.34l7.08-8.1L2 3h6.26l4.32 5.71L17.53 3Zm-1.06 16.2h1.68L7.6 4.7H5.8l10.67 14.5Z" />
    </svg>
  );
}
