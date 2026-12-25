// Self-check for the round-logo reader (artShape.ts).
// Run:
//   npx tsx src/lib/marketTokens/artShape.check.ts
// Pure: fetches nothing, stores nothing. The pictures are drawn here.
import { venueIconUrl } from "@/features/perps/marketNames";
import { ART_SAMPLE, artCover, artShapeQuery, cmsImageId, isCmsImageId, isVenueIconName, venueIconName } from "./artShape";

/** The enlargement alone, as the first cases read it. */
const coverScale = (rgba: ArrayLike<number>, side: number) => artCover(rgba, side)?.scale ?? null;

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL  ${name}\n      got: ${JSON.stringify(got)}`);
  }
}

/** A side × side picture whose alpha at each pixel centre is `inside`. */
function picture(side: number, inside: (x: number, y: number) => boolean): Uint8ClampedArray {
  const px = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const on = inside(x + 0.5, y + 0.5);
      const i = (y * side + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = on ? 200 : 0;
      px[i + 3] = on ? 255 : 0;
    }
  return px;
}

const S = ART_SAMPLE;
const C = S / 2;
const disc = (r: number, cx = C, cy = C) => picture(S, (x, y) => Math.hypot(x - cx, y - cy) <= r);

// ── Round logos ────────────────────────────────────────────────────────
const full = coverScale(disc(C), S);
check("a disc that fills its tile is enlarged to cover the corners", full !== null && full > 1.41 && full < 1.52, full);
const inset = coverScale(disc(C * 0.88), S);
check("a disc with a margin is enlarged more", inset !== null && full !== null && inset > full && inset < 1.75, inset);
check(
  "the enlarged disc reaches the tile's corner",
  full !== null && C * full >= C * Math.SQRT2 && inset !== null && C * 0.88 * inset >= C * Math.SQRT2 * 0.98,
  [full, inset]
);
check("a larger sample reads the same disc the same way", Math.abs((coverScale(picture(96, (x, y) => Math.hypot(x - 48, y - 48) <= 48), 96) ?? 0) - (full ?? 9)) < 0.04, coverScale(picture(96, (x, y) => Math.hypot(x - 48, y - 48) <= 48), 96));

// ── One colour round the edge: the corners are painted, nothing is cut ──
/** A picture whose colour at each pixel centre is `paint` (null: clear). */
function painted2(side: number, paint: (x: number, y: number) => [number, number, number] | null): Uint8ClampedArray {
  const px = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const c = paint(x + 0.5, y + 0.5);
      const i = (y * side + x) * 4;
      if (c) {
        px[i] = c[0];
        px[i + 1] = c[1];
        px[i + 2] = c[2];
        px[i + 3] = 255;
      }
    }
  return px;
}
const inDisc = (x: number, y: number, r = C) => Math.hypot(x - C, y - C) <= r;
const black = painted2(S, (x, y) => (inDisc(x, y) ? [0, 0, 0] : null));
check("a black disc paints its tile's corners black", artCover(black, S)?.fill === "#000000", artCover(black, S));
// Solana's shape: a dark disc with three bright bars across its middle.
const bars = painted2(S, (x, y) => {
  if (!inDisc(x, y)) return null;
  const inBar = Math.abs(x - C) < C * 0.62 && [-0.34, 0, 0.34].some((k) => Math.abs(y - C - k * C) < C * 0.1);
  return inBar ? [120, 220, 200] : [8, 8, 10];
});
check("a glyph in the middle does not change the corners' colour", artCover(bars, S)?.fill === "#08080a", artCover(bars, S));
// WETH's shape: a white disc whose mark reaches the rim on one side.
const reach = painted2(S, (x, y) => {
  if (!inDisc(x, y)) return null;
  const a = Math.atan2(y - C, x - C);
  return a > -2.9 && a < -2.5 && Math.hypot(x - C, y - C) > C * 0.6 ? [230, 30, 90] : [255, 255, 255];
});
check("a mark that touches the rim in one place still paints the corners", artCover(reach, S)?.fill === "#ffffff", artCover(reach, S));
const halves = painted2(S, (x, y) => (inDisc(x, y) ? (x < C ? [20, 90, 240] : [240, 60, 160]) : null));
check("a two-colour disc is enlarged instead", artCover(halves, S) !== null && artCover(halves, S)?.fill === null, artCover(halves, S));
const bordered = painted2(S, (x, y) => (inDisc(x, y) ? (inDisc(x, y, C * 0.86) ? [30, 110, 250] : [255, 255, 255]) : null));
check("a thin border ring is not the disc's colour: enlarged instead", artCover(bordered, S) !== null && artCover(bordered, S)?.fill === null, artCover(bordered, S));
const sweep = painted2(S, (x, y) => (inDisc(x, y) ? [Math.round((x / S) * 255), 40, Math.round((y / S) * 255)] : null));
check("a gradient disc is enlarged instead", artCover(sweep, S) !== null && artCover(sweep, S)?.fill === null, artCover(sweep, S));

// ── Everything else is drawn as it is ──────────────────────────────────
check("square art is left alone", coverScale(picture(S, () => true), S) === null, coverScale(picture(S, () => true), S));
const rounded = picture(S, (x, y) => {
  const cr = S * 0.22;
  const dx = Math.max(Math.abs(x - C) - (C - cr), 0);
  const dy = Math.max(Math.abs(y - C) - (C - cr), 0);
  return Math.hypot(dx, dy) <= cr;
});
check("a rounded square is left alone", coverScale(rounded, S) === null, coverScale(rounded, S));
const diamond = picture(S, (x, y) => Math.abs(x - C) + Math.abs(y - C) <= C);
check("a diamond glyph on a clear ground is left alone", coverScale(diamond, S) === null, coverScale(diamond, S));
const ring = picture(S, (x, y) => {
  const d = Math.hypot(x - C, y - C);
  return d <= C && d >= C * 0.8;
});
check("a ring with a clear middle is left alone", coverScale(ring, S) === null, coverScale(ring, S));
check("a small glyph with a wide margin is left alone", coverScale(disc(C * 0.5), S) === null, coverScale(disc(C * 0.5), S));
check("a disc off to one side is left alone", coverScale(disc(C * 0.7, C * 0.7, C), S) === null, coverScale(disc(C * 0.7, C * 0.7, C), S));
const oval = picture(S, (x, y) => ((x - C) / C) ** 2 + ((y - C) / (C * 0.6)) ** 2 <= 1);
check("an oval is left alone", coverScale(oval, S) === null, coverScale(oval, S));
check("an empty picture is left alone", coverScale(picture(S, () => false), S) === null, coverScale(picture(S, () => false), S));
check("a picture too small to read, or cut short, is left alone", coverScale(disc(C).slice(0, 100), S) === null && coverScale(new Uint8ClampedArray(8 * 8 * 4), 8) === null, null);
// A disc on a painted (opaque) ground is already a square picture.
const painted = picture(S, () => true);
check("a disc painted on a solid ground is left alone", coverScale(painted, S) === null, coverScale(painted, S));

// ── The vendor's picture ids ───────────────────────────────────────────
check(
  "the id is read from the vendor's picture address",
  cmsImageId("https://cdn.dexscreener.com/cms/images/O4kbXNT1mfLYZTF8?width=800&height=800&quality=95&format=auto") === "O4kbXNT1mfLYZTF8" &&
    cmsImageId("https://cdn.dexscreener.com/cms/images/fcfb87378d3198fe753ca08ba51a5552a84f34cf48cd09d83971aa195bdf00d2") ===
      "fcfb87378d3198fe753ca08ba51a5552a84f34cf48cd09d83971aa195bdf00d2",
  cmsImageId("https://cdn.dexscreener.com/cms/images/O4kbXNT1mfLYZTF8?width=800")
);
check(
  "no other address gives an id",
  cmsImageId("https://evil.example/cms/images/abcdefgh") === null &&
    cmsImageId("http://cdn.dexscreener.com/cms/images/abcdefgh") === null &&
    cmsImageId("https://cdn.dexscreener.com.evil.example/cms/images/abcdefgh") === null &&
    cmsImageId("https://cdn.dexscreener.com/cms/images/../../etc") === null &&
    cmsImageId("https://cdn.dexscreener.com/other/abcdefgh") === null &&
    cmsImageId("/chains/solana.jpg") === null,
  null
);
check(
  "an id is letters, digits, dashes and underscores only",
  isCmsImageId("O4kbXNT1mfLYZTF8") && !isCmsImageId("a/b") && !isCmsImageId("abc?x=1") && !isCmsImageId("") && !isCmsImageId("ab") && !isCmsImageId("a".repeat(97)),
  null
);


// ── The perps venue's icons ────────────────────────────────────────────
check(
  "a market's name is read from the address its icon is given",
  ["SOL", "kPEPE", "xyz:NVDA"].map((coin) => venueIconName(venueIconUrl(coin) ?? "")).join() === "SOL,PEPE,xyz:NVDA",
  ["SOL", "kPEPE", "xyz:NVDA"].map((coin) => venueIconUrl(coin))
);
check(
  "no other address gives a name",
  venueIconName("https://evil.example/coins/SOL.svg") === null &&
    venueIconName("http://app.hyperliquid.xyz/coins/SOL.svg") === null &&
    venueIconName("https://app.hyperliquid.xyz.evil.example/coins/SOL.svg") === null &&
    venueIconName("https://app.hyperliquid.xyz/coins/../info.svg") === null &&
    venueIconName("https://app.hyperliquid.xyz/coins/SOL.svg?x=1") === null &&
    venueIconName("https://app.hyperliquid.xyz/other/SOL.svg") === null,
  null
);
check(
  "a name is a market's: letters and digits, with a venue before a colon",
  isVenueIconName("SOL") && isVenueIconName("xyz:NVDA") && !isVenueIconName("") && !isVenueIconName("a/b") && !isVenueIconName("..") && !isVenueIconName("SOL.svg") && !isVenueIconName("a:b:c"),
  null
);
check(
  "the server is asked about a vendor's picture and a market's icon, and no other",
  artShapeQuery("https://cdn.dexscreener.com/cms/images/O4kbXNT1mfLYZTF8?width=800") === "id=O4kbXNT1mfLYZTF8" &&
    artShapeQuery("https://app.hyperliquid.xyz/coins/xyz:NVDA.svg") === "perp=xyz%3ANVDA" &&
    artShapeQuery("https://example.com/a.png") === null,
  artShapeQuery("https://app.hyperliquid.xyz/coins/xyz:NVDA.svg")
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
