// Is a token's picture a ROUND logo on a transparent ground?
//
// Token art is drawn as a square with rounded corners, never a circle (the
// house's square-branding rule). Most coin logos, though, are round discs
// with transparent corners, and such a picture in a square tile shows as a
// circle sitting inside a square. Founder, 2026-12-23: "make sure all token
// graphics or any picture graphic are square with rounded corners. I just
// seen a Solana logo that was round inside a square and it looked funny."
//
// The cure makes the tile's own rounded corners the picture's, one of two
// ways. artCover reads a small square copy of the picture (side × side,
// RGBA) and answers which:
//   • `fill`: the disc's outer band is one colour (Solana's black, USDC's
//     blue, a white coin). The tile's corners are painted that colour and the
//     picture keeps its size, so nothing of the logo is cut off.
//   • `scale` alone: the band is not one colour (a gradient, a border ring),
//     so the picture is enlarged until its disc covers the tile.
// It answers null when the picture is not a centred, solid disc on a
// transparent ground (square art, a rounded square, a bare glyph, a ring).
// Null means "draw it as it is": nothing is guessed.
//
// Pure and shared: the browser runs it on a canvas for a picture it is
// allowed to read, and /api/market-tokens/art-shape runs it for the board's
// vendor pictures and the perps venue's own icons, which no browser may read
// (neither host sends a cross-origin permission; measured 2026-12-23 and
// 2026-12-24).

/** Bump when artCover's answers change, so cached answers are asked again. */
export const ART_SHAPE_VERSION = 2;

/** The side the picture is sampled at. */
export const ART_SAMPLE = 48;

/** Alpha at or above this is the picture; below ALPHA_CLEAR is the ground. */
const ALPHA_SOLID = 128;
const ALPHA_CLEAR = 40;

/** The disc is enlarged a hair past exact cover, for its soft rim. */
const RIM = 1.03;
/** A disc smaller than this share of the tile is a glyph with a margin, not
 *  a logo that fills its tile. */
const MIN_RADIUS = 0.36;

/** The board's vendor serves its token pictures as
 *  https://cdn.dexscreener.com/cms/images/<id>?…; this is the <id>. */
export function cmsImageId(url: string): string | null {
  const m = /^https:\/\/cdn\.dexscreener\.com\/cms\/images\/([A-Za-z0-9_-]{6,96})(?:[?#]|$)/.exec(url);
  return m ? m[1] : null;
}

export function isCmsImageId(id: string): boolean {
  return /^[A-Za-z0-9_-]{6,96}$/.test(id);
}

/** The perps venue's icon of a market is at
 *  https://app.hyperliquid.xyz/coins/<name>.svg (features/perps/marketNames
 *  venueIconUrl); this is the <name>. */
export function venueIconName(url: string): string | null {
  const m = /^https:\/\/app\.hyperliquid\.xyz\/coins\/([^/?#]+)\.svg$/.exec(url);
  return m && isVenueIconName(m[1]) ? m[1] : null;
}

export function isVenueIconName(name: string): boolean {
  return /^(?:[a-z0-9]{1,16}:)?[A-Za-z0-9]{1,32}$/.test(name);
}

/** What /api/market-tokens/art-shape is asked about a picture. Null: it does
 *  not answer for that one. */
export function artShapeQuery(url: string): string | null {
  const id = cmsImageId(url);
  if (id) return `id=${id}`;
  const name = venueIconName(url);
  return name ? `perp=${encodeURIComponent(name)}` : null;
}

export interface ArtCover {
  /** The enlargement that brings the disc out to the tile's corners. */
  scale: number;
  /** The disc's outer band, when it is one colour ("#rrggbb"): paint the
   *  tile's corners with it and leave the picture its size. Null: enlarge. */
  fill: string | null;
}

/** How many points round the disc are read for its band's colour, how close
 *  to one colour they must be, and how many may differ (a glyph that reaches
 *  the rim, as WETH's wordmark does). */
const BAND_POINTS = 24;
const BAND_NEAR = 26;
const BAND_OUTER_MIN = 20;
const BAND_INNER_MIN = 16;

/** How a round logo is made to fill its square tile; null when the picture
 *  is not a round logo on a transparent ground. */
export function artCover(rgba: ArrayLike<number>, side: number): ArtCover | null {
  if (side < 16 || rgba.length < side * side * 4) return null;
  const alpha = (x: number, y: number) => rgba[(y * side + x) * 4 + 3];
  const far = side - 1;
  // Square art reaches its corners; a round logo leaves all four clear.
  if (
    alpha(0, 0) >= ALPHA_CLEAR ||
    alpha(far, 0) >= ALPHA_CLEAR ||
    alpha(0, far) >= ALPHA_CLEAR ||
    alpha(far, far) >= ALPHA_CLEAR
  )
    return null;

  const mid = Math.floor(side / 2);
  // The picture's reach along the middle row and the middle column.
  let x0 = -1;
  let x1 = -1;
  let y0 = -1;
  let y1 = -1;
  for (let i = 0; i < side; i++) {
    if (alpha(i, mid) >= ALPHA_SOLID) {
      if (x0 < 0) x0 = i;
      x1 = i;
    }
    if (alpha(mid, i) >= ALPHA_SOLID) {
      if (y0 < 0) y0 = i;
      y1 = i;
    }
  }
  if (x0 < 0 || y0 < 0) return null;
  const rx = (x1 - x0 + 1) / 2;
  const ry = (y1 - y0 + 1) / 2;
  const cx = (x0 + x1 + 1) / 2;
  const cy = (y0 + y1 + 1) / 2;
  const r = Math.min(rx, ry);
  // As wide as tall, centred, and filling its tile.
  if (Math.abs(rx - ry) > side * 0.05) return null;
  if (Math.abs(cx - side / 2) > side * 0.06 || Math.abs(cy - side / 2) > side * 0.06) return null;
  if (r < side * MIN_RADIUS) return null;

  const solid = (x: number, y: number) => {
    const px = Math.round(x - 0.5);
    const py = Math.round(y - 0.5);
    if (px < 0 || py < 0 || px > far || py > far) return false;
    return alpha(px, py) >= ALPHA_SOLID;
  };
  // A disc reaches as far along a diagonal as along the middle row: a square
  // reaches 1.41× as far, a rounded square about 1.2×, a diamond 0.71×.
  for (const [dx, dy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    const inside = 0.86 * r * Math.SQRT1_2;
    const outside = 1.12 * r * Math.SQRT1_2;
    if (!solid(cx + dx * inside, cy + dy * inside)) return null;
    if (solid(cx + dx * outside, cy + dy * outside)) return null;
  }
  // Solid through: a ring, or a glyph drawn in an outline, is not a disc.
  if (!solid(cx, cy)) return null;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4 + Math.PI / 8;
    if (!solid(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7)) return null;
  }
  // The tile's corner is √2 half-sides from its centre: the disc's edge is
  // brought out to it.
  const scale = Math.round(Math.min(((side / 2) * Math.SQRT2 * RIM) / r, 2.1) * 1000) / 1000;

  // The disc's outer band: one colour all the way round, and not just a thin
  // border ring (the same colour a quarter of the way in)?
  const at = (x: number, y: number): [number, number, number] | null => {
    const px = Math.round(x - 0.5);
    const py = Math.round(y - 0.5);
    if (px < 0 || py < 0 || px > far || py > far) return null;
    const i = (py * side + px) * 4;
    return rgba[i + 3] >= ALPHA_SOLID ? [rgba[i], rgba[i + 1], rgba[i + 2]] : null;
  };
  const outer: [number, number, number][] = [];
  const inner: [number, number, number][] = [];
  for (let k = 0; k < BAND_POINTS; k++) {
    const a = ((k + 0.5) * 2 * Math.PI) / BAND_POINTS;
    const o = at(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9);
    const n = at(cx + Math.cos(a) * r * 0.74, cy + Math.sin(a) * r * 0.74);
    if (o) outer.push(o);
    if (n) inner.push(n);
  }
  let fill: string | null = null;
  if (outer.length >= BAND_OUTER_MIN) {
    const median = (ch: 0 | 1 | 2) => outer.map((c) => c[ch]).sort((p, q) => p - q)[Math.floor(outer.length / 2)];
    const ref: [number, number, number] = [median(0), median(1), median(2)];
    const near = (c: [number, number, number]) =>
      Math.max(Math.abs(c[0] - ref[0]), Math.abs(c[1] - ref[1]), Math.abs(c[2] - ref[2])) <= BAND_NEAR;
    if (outer.filter(near).length >= BAND_OUTER_MIN && inner.filter(near).length >= BAND_INNER_MIN)
      fill = `#${ref.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }
  return { scale, fill };
}
