// Self-check for the token-picture reader (artShape.ts): what each kind of
// picture is given so that its tile is a full rounded square.
// Run:
//   npx tsx src/lib/marketTokens/artShape.check.ts
// Pure: fetches nothing, stores nothing. The pictures are drawn here.
import { venueIconUrl } from "@/features/perps/marketNames";
import {
  ART_SAMPLE,
  ART_TILE,
  artCover,
  artShapeQuery,
  cmsImageId,
  coinImageKey,
  isCmsImageId,
  isCoinImageKey,
  isTokenImageKey,
  isVenueIconName,
  tokenImageKey,
  venueIconName,
} from "./artShape";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL  ${name}\n      got: ${JSON.stringify(got)}`);
  }
}

type Rgb = [number, number, number];
/** A side × side picture whose colour at each pixel centre is `paint` (null:
 *  clear there). */
function picture(paint: (x: number, y: number) => Rgb | null, side = ART_SAMPLE): Uint8ClampedArray {
  const px = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const c = paint(x + 0.5, y + 0.5);
      if (c) px.set([...c, 255], (y * side + x) * 4);
    }
  return px;
}
const S = ART_SAMPLE;
const C = S / 2;
const read = (paint: (x: number, y: number) => Rgb | null) => artCover(picture(paint), S);
const from = (x: number, y: number, cx = C, cy = C) => Math.hypot(x - cx, y - cy);
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const ORANGE: Rgb = [247, 147, 26];
/** Many colours, everywhere: no edge of it is one colour. */
const many = (x: number, y: number): Rgb => [Math.round((x / S) * 255), 40, Math.round((y / S) * 255)];
const letter = (x: number, y: number) => Math.abs(x - C) < C * 0.16 && Math.abs(y - C) < C * 0.5;

// ── A round logo of one colour: the corners are painted, nothing is cut ──
const coin = read((x, y) => (from(x, y) <= C ? (letter(x, y) ? WHITE : ORANGE) : null));
check("a coin's corners are painted its own colour", coin?.fill === "#f7931a" && coin.scale === 1 && coin.clip === null && coin.lift === 0, coin);
const bars = read((x, y) => {
  if (from(x, y) > C) return null;
  const inBar = Math.abs(x - C) < C * 0.62 && [-0.34, 0, 0.34].some((k) => Math.abs(y - C - k * C) < C * 0.1);
  return inBar ? [120, 220, 200] : [8, 8, 10];
});
check("Solana's shape: black corners, lifted off the black page", bars?.fill === "#08080a" && bars.scale === 1 && bars.lift === 17, bars);
const reach = read((x, y) => {
  if (from(x, y) > C) return null;
  const a = Math.atan2(y - C, x - C);
  return a > -2.9 && a < -2.5 && from(x, y) > C * 0.6 ? [230, 30, 90] : WHITE;
});
check("a mark that touches the rim in one place still paints the corners", reach?.fill === "#ffffff" && reach.scale === 1, reach);
const small = read((x, y) => (from(x, y) <= C * 0.88 ? ORANGE : null));
check("a coin with a margin keeps its size too", small?.fill === "#f7931a" && small.scale === 1, small);
const nudged = read((x, y) => (from(x, y, C + 1, C) <= C - 1 ? ORANGE : null));
check("a coin a pixel off centre is still a coin", nudged?.fill === "#f7931a", nudged);
const notched = read((x, y) => (from(x, y) <= C && !(y < C * 0.4 && Math.abs(x - C) < C * 0.2) ? ORANGE : null));
check("a notch in its rim does not hide a coin", notched?.fill === "#f7931a" && !notched.mark, notched);
const twice = artCover(picture((x, y) => (Math.hypot(x - S, y - S) <= S ? ORANGE : null), S * 2), S * 2);
check("a larger sample is read the same way", twice?.fill === "#f7931a" && twice.scale === 1, twice);

// ── A letter cut out of the disc shows a ground it can be read on ──
const cutGold = read((x, y) => (from(x, y) <= C && !letter(x, y) ? [244, 183, 40] : null));
check("Zcash's shape: the letter is dark in a bright disc", cutGold?.fill === "#f4b728" && cutGold.under === ART_TILE && cutGold.clip !== null, cutGold);
const cutBlue = read((x, y) => (from(x, y) <= C && !letter(x, y) ? [40, 40, 110] : null));
check("and white in a dark one", cutBlue?.under === "#ffffff" && cutBlue.clip !== null, cutBlue);

// ── A border ring is left out ──
const bordered = read((x, y) => (from(x, y) <= C ? (from(x, y) <= C * 0.86 ? [30, 110, 250] : WHITE) : null));
check(
  "a ring round a disc of one colour is left out, and the disc's colour fills the tile",
  bordered?.fill === "#1e6efa" && bordered.clip !== null && bordered.clip <= 0.86 && bordered.scale >= 1 && bordered.scale <= 1.12,
  bordered
);

// ── A drawing on a disc whose very edge is one colour ──
const drawing = (edge: Rgb) =>
  read((x, y) => {
    const d = from(x, y);
    if (d > C) return null;
    if (d > C * 0.93) return edge;
    const slice = Math.floor(((Math.atan2(y - C, x - C) + Math.PI) / (2 * Math.PI)) * 24);
    return slice % 2 === 0 ? edge : ([[230, 30, 90], [20, 20, 20], [40, 160, 220]] as Rgb[])[slice % 3];
  });
const onWhite = drawing(WHITE);
check("WETH's shape: the tile takes its white edge, and nothing is cut", onWhite?.fill === "#ffffff" && onWhite.scale === 1 && onWhite.clip === null, onWhite);
const outlined = drawing([16, 16, 18]);
check("a dark edge is an outline, not a ground: enlarged instead", outlined !== null && outlined.fill === null && outlined.scale > 1.4, outlined);

// ── Many colours: enlarged until it covers the tile ──
const full = read((x, y) => (from(x, y) <= C ? many(x, y) : null));
const inset = read((x, y) => (from(x, y) <= C * 0.88 ? many(x, y) : null));
check("a disc of many colours is enlarged", full !== null && full.fill === null && full.scale > 1.41 && full.scale < 1.55, full);
check("one with a margin is enlarged more", inset !== null && full !== null && inset.scale > full.scale && inset.scale < 1.8, inset);
check(
  "enlarged, its edge reaches the tile's corner",
  full !== null && inset !== null && C * full.scale >= C * Math.SQRT2 && C * 0.88 * inset.scale >= C * Math.SQRT2 * 0.98,
  [full, inset]
);
const halves = read((x, y) => (from(x, y) <= C ? (x < C ? [20, 90, 240] : [240, 60, 160]) : null));
check("a disc of two colours is enlarged too", halves !== null && halves.fill === null && halves.scale > 1.4, halves);

// ── A disc painted on black or white paper ──
const onPaper = (paper: Rgb, disc: Rgb) => read((x, y) => (from(x, y) <= C * 0.96 ? (letter(x, y) ? [120, 240, 200] : disc) : paper));
const black = onPaper(BLACK, [7, 40, 34]);
check("on black: the paper is left out and the disc's colour fills the tile", black?.fill === "#072822" && black.clip !== null && black.clip < 0.96, black);
const white = onPaper(WHITE, [90, 0, 20]);
check("on white: the same", white?.fill === "#5a0014" && white.clip !== null && white.clip < 0.96, white);
const green = onPaper([20, 120, 60], ORANGE);
check("on any other colour it is somebody's square already", green === null, green);

// ── A bare mark is given a ground ──
const diamond = (c: Rgb) => read((x, y) => (Math.abs(x - C) + Math.abs(y - C) <= C ? c : null));
const eth = diamond([130, 140, 220]);
check("Ethereum's shape: a dark tile behind it, at its own size", eth?.mark === true && eth.fill === ART_TILE && eth.scale === 1 && eth.clip === null, eth);
const ink = diamond([12, 12, 14]);
check("a dark mark stands on white", ink?.mark === true && ink.fill === "#ffffff", ink);
const ring = read((x, y) => (from(x, y) <= C && from(x, y) >= C * 0.86 ? [120, 240, 200] : null));
check("a thin ring is a mark, not a disc", ring?.mark === true, ring);
const oval = read((x, y) => (((x - C) / C) ** 2 + ((y - C) / (C * 0.6)) ** 2 <= 1 ? ORANGE : null));
check("an oval is a mark", oval?.mark === true, oval);
const glyph = read((x, y) => (from(x, y) <= C * 0.5 ? ORANGE : null));
check("a small dot with a wide margin is a mark", glyph?.mark === true, glyph);

// ── A square with corners of its own ──
const plate = (c: Rgb) =>
  read((x, y) => {
    const cr = S * 0.22;
    const dx = Math.max(Math.abs(x - C) - (C - cr), 0);
    const dy = Math.max(Math.abs(y - C) - (C - cr), 0);
    return Math.hypot(dx, dy) <= cr ? c : null;
  });
const blue = plate([0, 82, 255]);
check("a rounded square's colour goes on into the tile's corners", blue?.fill === "#0052ff" && !blue.mark && blue.scale === 1 && blue.lift === 0, blue);
const night = plate(BLACK);
check("a black one is lifted as well", night?.fill === "#000000" && night.lift === 27, night);

// ── A full square: only its black is lifted ──
check("square art is drawn as it is", read(many) === null, read(many));
check("so is a white picture", read(() => WHITE) === null, read(() => WHITE));
const apple = read((x, y) => (from(x, y) <= C * 0.4 ? WHITE : BLACK));
check("a black picture is lifted to the tile's grey", apple?.lift === 27 && apple.fill === null && apple.scale === 1, apple);
const dusk = read((x, y) => (from(x, y) <= C * 0.4 ? WHITE : [15, 15, 15]));
check("a nearly black one by as much as it needs", dusk?.lift === 12, dusk);
const slate = read((x, y) => (from(x, y) <= C * 0.4 ? WHITE : [28, 32, 40]));
check("one that is seen on the black page is left alone", slate === null, slate);
const corner = read((x, y) => (x < C ? BLACK : many(x, y)));
check("a picture that is black on one side only is left alone", corner === null, corner);

// ── Nothing to read ──
check("an empty picture is left alone", read(() => null) === null, read(() => null));
check(
  "a picture too small to read, or cut short, is left alone",
  artCover(picture(many).slice(0, 100), S) === null && artCover(new Uint8ClampedArray(8 * 8 * 4), 8) === null,
  null
);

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

// ── CoinGecko's pictures, its own address and the vendor's copy of it ──
const direct = "https://coin-images.coingecko.com/coins/images/40143/large/cbbtc.webp?1726136727";
const wrapped = "https://cdn.dexscreener.com/cms/images/https%3A%2F%2Fcoin-images.coingecko.com%2Fcoins%2Fimages%2F40143%2Flarge%2Fcbbtc.webp%3F1726136727?width=800&height=800";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const byAddress = `https://cdn.dexscreener.com/tokens/solana/${WIF}.png?size=lg`;
check("a token's picture is known by its chain and address", tokenImageKey(byAddress) === `solana/${WIF}` && cmsImageId(byAddress) === null, tokenImageKey(byAddress));
check(
  "only the vendor's own, and only a chain and an address",
  [
    `http://cdn.dexscreener.com/tokens/solana/${WIF}.png`,
    `https://cdn.dexscreener.com.evil.example/tokens/solana/${WIF}.png`,
    `https://cdn.dexscreener.com/tokens/solana/${WIF}/x.png`,
    `https://cdn.dexscreener.com/tokens/../cms/${WIF}.png`,
    "https://cdn.dexscreener.com/tokens/solana/..%2F..%2Fetc.png",
  ].every((url) => tokenImageKey(url) === null) && !isTokenImageKey(`solana/${WIF}.png`),
  null
);
check("a coin's picture is known by its number and file", coinImageKey(direct) === "40143/cbbtc.webp", coinImageKey(direct));
check("and so is the vendor's copy of it", coinImageKey(wrapped) === "40143/cbbtc.webp" && cmsImageId(wrapped) === null, coinImageKey(wrapped));
check(
  "no other address gives one",
  coinImageKey("https://evil.example/coins/images/1/large/bitcoin.png") === null &&
    coinImageKey("http://coin-images.coingecko.com/coins/images/1/large/bitcoin.png") === null &&
    coinImageKey("https://coin-images.coingecko.com.evil.example/coins/images/1/large/bitcoin.png") === null &&
    coinImageKey("https://coin-images.coingecko.com/coins/images/1/large/../../x") === null &&
    coinImageKey("https://cdn.dexscreener.com/cms/images/https%3A%2F%2Fevil.example%2Fcoins%2Fimages%2F1%2Flarge%2Fa.png") === null &&
    coinImageKey("https://cdn.dexscreener.com/cms/images/https%3A%2F%2F%E0%A4%A") === null,
  null
);
check(
  "a coin's key is a number and one file's name",
  isCoinImageKey("1/bitcoin.png") && isCoinImageKey("38108/200x200_Sonic_Logo.png") && !isCoinImageKey("1/a/b.png") && !isCoinImageKey("x/a.png") && !isCoinImageKey("1/..") && !isCoinImageKey("1/a%2Fb") && !isCoinImageKey("1/a?b") && !isCoinImageKey(""),
  null
);

// ── The perps venue's icons ────────────────────────────────────────────
check(
  "a market's name is read from the address its icon is given",
  ["SOL", "kPEPE", "xyz:NVDA"].map((name) => venueIconName(venueIconUrl(name) ?? "")).join() === "SOL,PEPE,xyz:NVDA",
  ["SOL", "kPEPE", "xyz:NVDA"].map((name) => venueIconUrl(name))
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
  "the server is asked about these three and no other",
  artShapeQuery("https://cdn.dexscreener.com/cms/images/O4kbXNT1mfLYZTF8?width=800") === "id=O4kbXNT1mfLYZTF8" &&
    artShapeQuery(direct) === "coin=40143%2Fcbbtc.webp" &&
    artShapeQuery("https://app.hyperliquid.xyz/coins/xyz:NVDA.svg") === "perp=xyz%3ANVDA" &&
    artShapeQuery(byAddress) === `token=solana%2F${WIF}` &&
    artShapeQuery("https://example.com/a.png") === null,
  artShapeQuery("https://app.hyperliquid.xyz/coins/xyz:NVDA.svg")
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
