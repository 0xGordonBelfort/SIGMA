// How is a token's picture made to fill its square tile?
//
// Token art is drawn as a square with rounded corners, never a circle (the
// house's square-branding rule). Founder, 2026-12-23: "make sure all token
// graphics or any picture graphic are square with rounded corners. I just
// seen a Solana logo that was round inside a square and it looked funny", and
// again on 2026-12-24: "make sure all token graphics are square with rounded
// corners." But the pictures come from everywhere: most coin logos are round
// discs, many are a bare mark with nothing behind it, and a black one is not
// seen as a square at all on this app's black page.
//
// So artCover reads a small square copy of the picture (side × side, RGBA)
// and answers how it is drawn so that its tile is a full rounded square:
//   • a ROUND LOGO whose edge is one colour (Solana's black, Bitcoin's
//     orange): the tile's corners take that colour (`fill`) and the picture
//     keeps its size, so nothing of the logo is cut off. A letter cut out of
//     the disc (Zcash's Z, Litecoin's Ł) shows `under`, a ground it can be
//     read on;
//   • one with a BORDER RING round a disc of one colour (Coinbase's wrapped
//     coins): the ring is left out (`clip`) and the disc's colour fills the
//     tile;
//   • one of MANY COLOURS (Bonk, Jupiter): enlarged until its disc covers the
//     tile (`scale`);
//   • a bare MARK (Ethereum's diamond): the tile gives it a ground (`mark`),
//     white when the mark itself is dark;
//   • a picture that is BLACK at its edge: its black is lifted to the tile's
//     own dark grey (`lift`), so the tile is seen without a line round it
//     ("there shouldn't be a border around any tokens", 2026-12-23).
// It answers null for a picture that is a square already: it is drawn as it
// is. Nothing here is a list of names, so a token listed tomorrow is treated
// the same way.
//
// Pure and shared: the browser runs it on a canvas for a picture it is
// allowed to read, and /api/market-tokens/art-shape runs it for the board's
// vendor pictures, CoinGecko's and the perps venue's own icons, which no page
// may read (most of those hosts send no cross-origin permission; measured
// 2026-12-23 and 2026-12-24).

/** Bump when artCover's answers change, so cached answers are asked again. */
export const ART_SHAPE_VERSION = 3;

/** The side the picture is sampled at. */
export const ART_SAMPLE = 48;

/** The token page's own dark tile. */
export const ART_TILE = "#1b1e1b";
const TILE_LEVEL = 27;

/** Alpha at or above this is the picture; below ALPHA_CLEAR is the ground. */
const ALPHA_SOLID = 128;
const ALPHA_CLEAR = 40;

/** Two colours this near (the most any channel differs) are one. */
const NEAR = 26;
/** A picture's ground is black up to here; its tile is lifted up to DIM (a
 *  lighter one is seen on the black page as it is). */
const BLACK = 30;
const DIM = 22;

/** The disc is enlarged a hair past exact cover, for its soft rim. */
const RIM = 1.03;
/** A disc smaller than this share of the half side is a glyph with a margin,
 *  not a logo that fills its tile. On a painted black ground, larger. */
const MIN_RADIUS = 0.72;
const MIN_RADIUS_BLACK = 0.84;

/** How many rays find the disc's edge, and how many points read a band. */
const RAYS = 48;
const POINTS = 24;

/** The board's vendor serves its token pictures as
 *  https://cdn.dexscreener.com/cms/images/<id>?…; this is the <id>. */
export function cmsImageId(url: string): string | null {
  const m = /^https:\/\/cdn\.dexscreener\.com\/cms\/images\/([A-Za-z0-9_-]{6,96})(?:[?#]|$)/.exec(url);
  return m ? m[1] : null;
}

export function isCmsImageId(id: string): boolean {
  return /^[A-Za-z0-9_-]{6,96}$/.test(id);
}

/** The same vendor's picture of a token by its address:
 *  https://cdn.dexscreener.com/tokens/<chain>/<address>.png; this is
 *  "<chain>/<address>". */
export function tokenImageKey(url: string): string | null {
  const m = /^https:\/\/cdn\.dexscreener\.com\/tokens\/([^?#]+)\.png(?:[?#]|$)/.exec(url);
  return m && isTokenImageKey(m[1]) ? m[1] : null;
}

export function isTokenImageKey(key: string): boolean {
  return /^[a-z0-9]{2,20}\/[A-Za-z0-9]{20,64}$/.test(key);
}

/** CoinGecko's picture of a coin is at
 *  https://coin-images.coingecko.com/coins/images/<number>/<size>/<file>, and
 *  the board's vendor passes some of them on under its own address
 *  (…/cms/images/https%3A%2F%2Fcoin-images…). This is "<number>/<file>". */
export function coinImageKey(url: string): string | null {
  const wrapped = /^https:\/\/cdn\.dexscreener\.com\/cms\/images\/(https%3A%2F%2F[^?#/]+)(?:[?#]|$)/i.exec(url);
  let inner = url;
  if (wrapped) {
    try {
      inner = decodeURIComponent(wrapped[1]);
    } catch {
      return null;
    }
  }
  const m = /^https:\/\/coin-images\.coingecko\.com\/coins\/images\/(\d{1,9})\/[a-z]{1,12}\/([^/?#]+)(?:[?#]|$)/.exec(inner);
  const key = m ? `${m[1]}/${m[2]}` : "";
  return isCoinImageKey(key) ? key : null;
}

export function isCoinImageKey(key: string): boolean {
  return /^\d{1,9}\/[A-Za-z0-9_%-][A-Za-z0-9._%()+@,!~-]{0,159}$/.test(key) && !/%2f|%5c|\.\./i.test(key);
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
  const token = tokenImageKey(url);
  if (token) return `token=${encodeURIComponent(token)}`;
  const coin = coinImageKey(url);
  if (coin) return `coin=${encodeURIComponent(coin)}`;
  const name = venueIconName(url);
  return name ? `perp=${encodeURIComponent(name)}` : null;
}

export interface ArtCover {
  /** How much the picture is enlarged; 1 keeps its size. */
  scale: number;
  /** The tile's colour round the picture ("#rrggbb"); null paints none. */
  fill: string | null;
  /** The picture is drawn only out to this share of the tile's half side
   *  (measured before `scale`), and `fill` is over the rest. Null: all of it. */
  clip: number | null;
  /** What is seen through the picture's clear parts, where that is not
   *  `fill`: a letter cut out of a disc. */
  under: string | null;
  /** How far the picture's black is lifted (0 to 255; 0 leaves it). */
  lift: number;
  /** The picture is a bare mark and `fill` a ground the tile gives it. A
   *  surface with a ground of its own (the homepage's banner) leaves it. */
  mark: boolean;
}

type Rgb = [number, number, number];
/** The colour at a point, or null where the picture is clear. */
type Seen = Rgb | null;

const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const apart = (a: Rgb, b: Rgb) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const top = (c: Rgb) => Math.max(c[0], c[1], c[2]);
const luma = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const three = (v: number) => Math.round(v * 1000) / 1000;
const seen = (list: readonly Seen[]) => list.filter((c): c is Rgb => c !== null);
/** Each channel's middle value. */
function middle(list: readonly Rgb[]): Rgb {
  const of = (ch: 0 | 1 | 2) => list.map((c) => c[ch]).sort((p, q) => p - q)[Math.floor(list.length / 2)] ?? 0;
  return [of(0), of(1), of(2)];
}
const near = (list: readonly Seen[], c: Rgb) => list.filter((p) => p !== null && apart(p, c) <= NEAR).length;
/** How far a ground this dark is lifted to be seen on the black page. */
const liftOf = (level: number) => (level <= DIM ? Math.round(TILE_LEVEL - level) : 0);
/** A ground something of this colour is read on. */
const groundFor = (c: Rgb) => (luma(c) > 100 ? ART_TILE : "#ffffff");

const AS_IS: ArtCover = { scale: 1, fill: null, clip: null, under: null, lift: 0, mark: false };

/** How a picture is made to fill its square tile; null when it does already. */
export function artCover(rgba: ArrayLike<number>, side: number): ArtCover | null {
  if (side < 16 || rgba.length < side * side * 4) return null;
  const far = side - 1;
  const half = side / 2;
  const alphaAt = (x: number, y: number) => rgba[(y * side + x) * 4 + 3];
  const colourAt = (x: number, y: number): Rgb => {
    const i = (y * side + x) * 4;
    return [rgba[i], rgba[i + 1], rgba[i + 2]];
  };
  const at = (x: number, y: number): Seen => {
    const px = Math.round(x - 0.5);
    const py = Math.round(y - 0.5);
    if (px < 0 || py < 0 || px > far || py > far || alphaAt(px, py) < ALPHA_SOLID) return null;
    return colourAt(px, py);
  };

  // ── Its edge (a pixel in): clear, black, or a picture ──
  let clear = 0;
  const dim: number[] = [];
  for (let i = 0; i < side; i++)
    for (const [x, y] of [
      [i, 1],
      [i, far - 1],
      [1, i],
      [far - 1, i],
    ]) {
      if (alphaAt(x, y) < ALPHA_SOLID) clear += 1;
      else if (top(colourAt(x, y)) <= DIM) dim.push(top(colourAt(x, y)));
    }
  const edge = side * 4;

  // ── A round logo ──
  // What it stands on, from its four corners: nothing, or black or white
  // paper. On any other ground the picture is somebody's square already.
  const corners = [
    [0, 0],
    [far, 0],
    [0, far],
    [far, far],
  ] as const;
  const onClear = corners.every(([x, y]) => alphaAt(x, y) < ALPHA_CLEAR);
  const paper = corners.every(([x, y]) => alphaAt(x, y) >= ALPHA_SOLID) ? middle(corners.map(([x, y]) => colourAt(x, y))) : null;
  const flat = paper !== null && corners.every(([x, y]) => apart(colourAt(x, y), paper) <= 12);
  const onBlack = flat && top(paper) <= BLACK;
  const onWhite = flat && Math.min(...paper) >= 245;
  if (onClear || onBlack || onWhite) {
    const solid = (c: Seen) => c !== null && (onClear || apart(c, paper!) > 24);
    // The circle that the most rays from its middle end on, wherever a hat or
    // a notch interrupts it.
    let disc = { hits: -1, off: 9, cx: half, cy: half, r: 0 };
    const step = side / 48;
    for (let oy = -3; oy <= 3; oy++)
      for (let ox = -3; ox <= 3; ox++) {
        const cx = half + ox * step;
        const cy = half + oy * step;
        const ends: number[] = [];
        for (let k = 0; k < RAYS; k++) {
          const a = (k * 2 * Math.PI) / RAYS;
          let r = half * 1.42;
          while (r > 0 && !solid(at(cx + Math.cos(a) * r, cy + Math.sin(a) * r))) r -= 0.5;
          ends.push(r);
        }
        const r = [...ends].sort((p, q) => p - q)[RAYS / 2];
        const hits = ends.filter((v) => Math.abs(v - r) <= r * 0.05).length;
        const off = Math.hypot(ox, oy);
        if (hits > disc.hits || (hits === disc.hits && off < disc.off)) disc = { hits, off, cx, cy, r };
      }
    const { cx, cy, r } = disc;
    /** The colours round the disc at this share of its radius. */
    const ring = (k: number): Seen[] =>
      Array.from({ length: POINTS }, (_, i) => {
        const a = ((i + 0.5) * 2 * Math.PI) / POINTS;
        return at(cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k);
      });
    const body = (k: number) => ring(k).filter(solid).length / POINTS;
    // Round, about as large as its tile, and with a body to it: a thin ring
    // is a mark. (A thin gap inside the rim, as Jito's, is no matter.)
    const isDisc =
      disc.hits >= RAYS * (onBlack ? 0.9 : 0.72) &&
      r >= half * (onBlack ? MIN_RADIUS_BLACK : MIN_RADIUS) &&
      body(0.9) >= 0.8 &&
      (body(0.8) >= 0.8 || body(0.7) >= 0.8);
    if (isDisc) {
      const centred = disc.off <= 1.5;
      // Is anything cut out of it?
      let holes = 0;
      let all = 0;
      for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
          if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r * 0.9) continue;
          all += 1;
          if (alphaAt(x, y) < ALPHA_SOLID) holes += 1;
        }
      const cut = holes > all * 0.02;
      const under = (c: Rgb) => (cut ? groundFor(c) : null);
      /** The one colour at least `least` of a ring's points have. */
      const one = (k: number, least: number): Rgb | null => {
        const pts = seen(ring(k));
        const m = middle(pts);
        return pts.length >= least && near(pts, m) >= least ? m : null;
      };
      const rim = one(0.965, 19);
      const outer = one(0.9, 19);
      const inside = seen(ring(0.9));
      // One colour from its edge a quarter of the way in: the tile takes it.
      // A line round its rim, and the paper it is painted on, are left out.
      if (rim && outer && near(ring(0.74), outer) >= (cut ? 12 : 16)) {
        const lined = apart(rim, outer) > NEAR;
        const clip = !onClear || lined || cut ? three(((lined ? 0.92 : 0.96) * r) / half) : null;
        if (clip === null || centred) return { ...AS_IS, fill: hex(outer), clip, under: under(outer), lift: liftOf(top(outer)) };
      }
      // A drawing on a disc whose very edge is one colour (WETH's roll on
      // white): the tile takes that. A dark edge is an outline, not a ground.
      if (rim && !outer && top(rim) > 48 && near(inside, rim) >= 8 && centred)
        return { ...AS_IS, fill: hex(rim), clip: onClear && !cut ? null : three((0.96 * r) / half), under: under(rim) };
      // A border ring round a disc of one colour: the ring is left out.
      if (centred)
        for (let k = 0.92; k >= 0.72; k -= 0.02) {
          const c = one(k, 19);
          if (!c || near(ring(k - 0.06), c) < 17 || near(ring(k - 0.14), c) < 14) continue;
          const face = middle(seen(ring(k - 0.06)).filter((p) => apart(p, c) <= NEAR));
          return { ...AS_IS, scale: three(Math.min(0.98 / k, 1.12)), fill: hex(face), clip: three(((k - 0.01) * r) / half), under: under(face), lift: liftOf(top(face)) };
        }
      // Many colours: enlarged until it covers the tile (the tile's corner is
      // √2 half sides from its middle). A smaller disc on white paper would
      // lose too much, and is a square picture as it is.
      if (!(onWhite && r < half * 0.84)) return { ...AS_IS, scale: three(Math.min((half * Math.SQRT2 * RIM) / r, 2.1)), under: under(middle(inside)) };
    }
  }

  // ── A bare mark: clear at its edge, and no disc ──
  if (clear >= edge * 0.12) {
    let count = 0;
    let sum = 0;
    let bright = 0;
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        if (alphaAt(x, y) < ALPHA_SOLID) continue;
        const c = colourAt(x, y);
        count += 1;
        sum += luma(c);
        if (top(c) > 90) bright += 1;
      }
    if (count === 0) return null;
    // Not a mark but a square with rounded corners of its own: its colour
    // goes on into the tile's.
    const d = half * 0.72;
    const plate = seen([at(half - d, half - d), at(half + d, half - d), at(half - d, half + d), at(half + d, half + d)]);
    if (plate.length === 4 && count > side * side * 0.84) {
      const c = middle(plate);
      return { ...AS_IS, fill: hex(c), lift: liftOf(top(c)) };
    }
    const dark = sum / count < 60 && bright < count * 0.25;
    return { ...AS_IS, fill: dark ? "#ffffff" : ART_TILE, mark: true };
  }

  // ── A square picture: only its black is lifted ──
  if (dim.length < edge * 0.6) return null;
  return { ...AS_IS, lift: liftOf(dim.sort((p, q) => p - q)[Math.floor(dim.length / 2)]) };
}
