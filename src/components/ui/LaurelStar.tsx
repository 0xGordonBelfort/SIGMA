const NUMERAL = {
  1: "M12.60 8.60 L16.90 5.60 L16.90 19.60",
  2: "M12.3 9.1 A3.8 3.7 0 0 1 19.8 9.4 C19.8 12 16.4 14.6 12.3 19.4 H20.2",
  3: "M12.4 6 H19.6 L15.7 11.1 A4.25 4.25 0 1 1 12 17.6",
} as const;

/** Leaderboards: a star between two laurel branches. The branches stand at its
 *  left and right like brackets and stay apart at the foot (founder,
 *  2026-12-22: "a bigger star with feathers wrapping left and right sides, not
 *  a V at the bottom"). One side is drawn; the other is its mirror. The bottom
 *  bar's, and the mark of a profile that is among the first hundred. `first`: a 1 in
 *  the star's place, for whoever leads the board; `place`: a 1, a 2 or a 3. */
export function LaurelStar({ first = false, place = first ? 1 : null }: { first?: boolean; place?: 1 | 2 | 3 | null }) {
  const side = (
    <>
      <path d="M9.35 22.77A11.90 11.90 0 0 1 9.35 3.03" fill="none" strokeWidth="1.35" strokeLinecap="round" />
      <ellipse cx="6.12" cy="21.8" rx="1.4" ry="2.5" transform="rotate(-72 6.12 21.8)" />
      <ellipse cx="3.35" cy="17.01" rx="1.4" ry="2.5" transform="rotate(-48 3.35 17.01)" />
      <ellipse cx="2.77" cy="11.51" rx="1.4" ry="2.5" transform="rotate(-24 2.77 11.51)" />
      <ellipse cx="4.48" cy="6.25" rx="1.4" ry="2.5" transform="rotate(0 4.48 6.25)" />
      <ellipse cx="9.23" cy="2.87" rx="1.29" ry="2.38" transform="rotate(50 9.23 2.87)" />
    </>
  );
  return (
    <svg
      width="32"
      height="26"
      viewBox="0 0 32 26"
      aria-hidden="true"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="0"
    >
      {place ? (
        <path d={NUMERAL[place]} fill="none" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      ) : (
        <path d="M16.00 4.90 L18.00 10.15 L23.61 10.43 L19.23 13.95 L20.70 19.37 L16.00 16.30 L11.30 19.37 L12.77 13.95 L8.39 10.43 L14.00 10.15z" strokeWidth="0.9" strokeLinejoin="round" />
      )}
      <g>{side}</g>
      <g transform="matrix(-1 0 0 1 32 0)">{side}</g>
    </svg>
  );
}
