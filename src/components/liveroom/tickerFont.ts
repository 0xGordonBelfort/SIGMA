// The Live Room ticker font: Orbitron, served from this repo.
//
// A wide, thick, techy face whose `$` sits at cap-height, so `$SIGMA` needs no
// per-glyph sizing. LiveTopBar's $ticker reads it through the `--font-ticker`
// CSS variable: a route puts `tickerFont.variable` on a wrapper around the
// room to get the ticker in Orbitron. Without the variable the ticker draws
// in the font it inherits.
//
// The file is local on purpose. `next/font/google` fetches the font from
// Google while the app BUILDS, and `next/font` crashed on what Google sent
// back in the first Vercel build of three pull requests in a row (109, 110,
// 111); a re-run of the same commit passed each time. A font in the repo
// needs no network at build time.
//
// fonts/Orbitron-latin.woff2 is byte for byte the file Google Fonts serves
// for the family's latin subset (Orbitron 2.001, one variable file, weight
// axis 400–900), so the glyphs are the ones these routes already drew. The
// weight range repeats what the Google import asked for: 700 and 800, and
// nothing lighter or heavier. License: SIL Open Font License 1.1, in
// fonts/OFL.txt.

import localFont from "next/font/local";

export const tickerFont = localFont({
  src: "./fonts/Orbitron-latin.woff2",
  weight: "700 800",
  style: "normal",
  variable: "--font-ticker",
  display: "swap",
});
