// Native chain logos rendered as inline SVGs so they scale cleanly at
// every size and pick up the parent's text color via `currentColor`.
// Each component takes the standard LogoProps `{ size?, className? }`
// shape used by the existing wallet logos.
//
// Designed to read consistently at the small sizes used in the profile
// wallet chip + dropdown (12–16px) — minimalist black/white silhouettes
// that match the app's aesthetic. Drop in anywhere a "this is X chain"
// indicator is needed.
//
// All logos use `currentColor` for fills so a parent with `text-white`
// renders white, `text-black` renders black, etc. This means a single
// component flips between dark/light surfaces without a second variant.

interface LogoProps {
  size?: number;
  className?: string;
}

/**
 * Solana — three angled parallelogram bars stacked vertically. The
 * iconic forward-leaning shape with a horizontal shear on each bar.
 */
export function SolanaChainLogo({ size = 14, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={Math.round(size * 0.8)}
      viewBox="0 0 100 80"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Solana"
      role="img"
    >
      {/* Top bar */}
      <path d="M8 6 H100 L92 22 H0 Z" fill="currentColor" />
      {/* Middle bar */}
      <path d="M8 32 H100 L92 48 H0 Z" fill="currentColor" />
      {/* Bottom bar */}
      <path d="M8 58 H100 L92 74 H0 Z" fill="currentColor" />
    </svg>
  );
}

/**
 * Ethereum — two stacked triangles forming the classic diamond mark.
 * The upper half is a solid filled silhouette, the lower half is split
 * into a darker bottom triangle by the horizontal break line at the
 * vertical midpoint. We render it as a single solid silhouette so it
 * stays legible at small sizes; consumers can place it on any color.
 */
export function EthereumChainLogo({ size = 14, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Ethereum"
      role="img"
    >
      {/* Top-half diamond — pointed top down to a horizontal ridge */}
      <path
        d="M32 4 L52 32 L32 42 L12 32 Z"
        fill="currentColor"
        opacity="0.95"
      />
      {/* Bottom-half diamond — ridge down to a pointed bottom */}
      <path
        d="M32 46 L52 36 L32 60 L12 36 Z"
        fill="currentColor"
        opacity="0.7"
      />
    </svg>
  );
}

/**
 * Bitcoin — capital "B" with two vertical strokes at the top and
 * bottom that protrude past the letter, the iconic ₿ glyph. Drawn as
 * paths so it stays sharp at every size without depending on the
 * loaded webfont.
 */
export function BitcoinChainLogo({ size = 14, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Bitcoin"
      role="img"
    >
      {/* Solid disc with the ₿ knocked out so the glyph reads on any
          parent color. */}
      <circle cx="32" cy="32" r="30" fill="currentColor" />
      {/* Letter cut out in the inverse via fillRule="evenodd" */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d={[
          // Outer disc again so the evenodd subtraction gives us a
          // disc with the letter cut out.
          "M32 2 a30 30 0 1 0 0 60 a30 30 0 1 0 0 -60 Z",
          // ₿ glyph — body of the B + two vertical strokes on top/bottom.
          // Vertical strokes (top + bottom protrusions)
          "M27 8 H31 V14 H27 Z",
          "M35 8 H39 V14 H35 Z",
          "M27 50 H31 V56 H27 Z",
          "M35 50 H39 V56 H35 Z",
          // Body of the B (rounded with two stacked bumps)
          "M22 14 H38 a8 8 0 0 1 0 16 H22 Z",
          "M22 30 H40 a8 8 0 0 1 0 16 H22 Z",
          // Inner cutouts for the bumps so the B reads clearly
          "M28 18 H36 a4 4 0 0 1 0 8 H28 Z",
          "M28 34 H38 a4 4 0 0 1 0 8 H28 Z",
        ].join(" ")}
        fill="#000"
        // Inverted via white background so we render solid currentColor
        // disc with a transparent letter. Using a mask is overkill; this
        // achieves the same result with one path.
        style={{ mixBlendMode: "destination-out" } as any}
      />
      {/* Fallback letter rendering — drawn on top in inverted color so
          even browsers that mishandle mix-blend keep a readable mark. */}
      <text
        x="32"
        y="42"
        textAnchor="middle"
        fontSize="36"
        fontWeight="900"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        fill="white"
      >
        ₿
      </text>
    </svg>
  );
}

/**
 * Dogecoin — capital "Ð" (Eth letter), the official Doge mark inside
 * a filled disc. Same disc-with-cutout treatment as the Bitcoin glyph
 * so the two read as a matched pair on the wallet dropdown.
 */
export function DogecoinChainLogo({ size = 14, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Dogecoin"
      role="img"
    >
      <circle cx="32" cy="32" r="30" fill="currentColor" />
      <text
        x="32"
        y="44"
        textAnchor="middle"
        fontSize="38"
        fontWeight="900"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        fill="white"
      >
        Ð
      </text>
    </svg>
  );
}
