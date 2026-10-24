// verify-dex-pass — the DEX screener items of the 2026-10-23 beta pass.
//
// ── WHAT THIS IS ──
// Founder 2026-10-23:
//  15 "DEX trending rows drop sequential numbers."
//  16 "DEX default sort: 24-hour volume descending, tie-break unique wallets
//     over 24 hours, liquidity depth as floor so thin pools can't lead. Add
//     timeframe selector — 5 minute, 1 hour, 6 hour, 24 hour."
//  18 "DEX row bottom-right overlay: drop the redundant chain badge. Left
//     icon stays as chain. Overlay becomes the liquidity pool pair — hover
//     shows paired asset. E for DEX-boosted and world for multi-aggregated
//     tokens keep their jobs."
//  20 "DEX token click opens semi-expanded dock modal first, not full
//     expanded. Full modal is one more click."
//
// ── WHAT THIS GATE PINS ──
//   §A  executed: the default order (byTrending) — the liquidity floor in
//       front, volume for the window desc, unique wallets then the window's
//       txns as the tie-break, liquidity last; an unreported window sorts
//       as 0; the floor orders and never hides
//   §B  the data: the vendor's per-window volume / txns and quote token are
//       normalized, stored (schema + SQL), served and mapped; the client
//       computes nothing from a ratio any more
//   §C  the screener: 5m · 1h · 6h · 24h for every viewer, the window drives
//       the order and the totals, no rank digits anywhere, the corner pill
//       is the pool pair with a hover, the Σ-E and the globe stay
//   §D  the click: a DEX row opens the semi ticket; ⤢ Expand is the full V2
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:dex-pass

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  byTrending,
  DEX_LIQUIDITY_FLOOR_USD,
  DEX_WINDOWS,
  rowsForSubTab,
  volumeForWindow,
  type DexRow,
} from "../src/components/launchpad/dexScreenerData";

const ROOT = join(__dirname, "..");

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return "";
  return stripComments(readFileSync(abs, "utf8"), rel);
}

function row(ticker: string, o: Partial<DexRow> & { volume24h: number; liq: number; txns?: number; wallets?: number | null; vol?: Partial<Record<"5m" | "1h" | "6h", number | null>> }): DexRow {
  return {
    launch: { mint: ticker, ticker } as unknown as DexRow["launch"],
    isSigma: false,
    chain: "solana",
    bucket: "mid",
    priceUsd: 1,
    change5m: null,
    change1h: null,
    change6h: null,
    change7d: null,
    change24h: 0,
    marketCapUsd: 1_000_000,
    volumeUsd24h: o.volume24h,
    txns24h: o.txns ?? 0,
    volumeByWindow: { "5m": o.vol?.["5m"] ?? null, "1h": o.vol?.["1h"] ?? null, "6h": o.vol?.["6h"] ?? null, "24h": o.volume24h },
    txnsByWindow: { "5m": null, "1h": null, "6h": null, "24h": o.txns ?? 0 },
    uniqueWallets24h: o.wallets ?? null,
    quote: null,
    liquidityUsd: o.liq,
    holders: null,
    ageHours: 100,
    diamonds: 0,
    hearts: 0,
    features: { contract: null, split: null, marketing: false, agent: false, stockPair: false, pairUsdc: false },
  };
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  Executed: the default order");
{
  const deep = row("DEEP", { volume24h: 500_000, liq: 200_000, txns: 100 });
  const thin = row("THIN", { volume24h: 9_000_000, liq: 2_000, txns: 9_000 });
  const mid = row("MID", { volume24h: 500_000, liq: 50_000, txns: 300 });
  const low = row("LOW", { volume24h: 10_000, liq: 50_000, txns: 5 });
  const order = (rows: DexRow[], w: "5m" | "1h" | "6h" | "24h" = "24h") => [...rows].sort(byTrending(w)).map((r) => r.launch.ticker).join(" ");
  check("a thin pool cannot lead, whatever its volume (the floor orders; it does not hide)", order([deep, thin, mid, low]).startsWith("MID DEEP LOW") && order([deep, thin, mid, low]).endsWith("THIN"), order([deep, thin, mid, low]));
  check("above the floor: volume for the window desc, then txns as the wallet proxy (MID 300 > DEEP 100)", order([deep, mid]) === "MID DEEP");
  const w1 = row("W1", { volume24h: 100, liq: 50_000, txns: 1, wallets: 900 });
  const w2 = row("W2", { volume24h: 100, liq: 50_000, txns: 999, wallets: 10 });
  check("a real unique-wallet figure wins the tie-break over the txns proxy", order([w2, w1]) === "W1 W2");
  const a5 = row("A5", { volume24h: 1_000, liq: 50_000, vol: { "5m": 50 } });
  const b5 = row("B5", { volume24h: 9_000, liq: 50_000, vol: { "5m": null } });
  check("the window picks the figure: 5m sorts by the 5m volume, an unreported window sorts as 0", order([b5, a5], "5m") === "A5 B5" && order([b5, a5], "24h") === "B5 A5");
  check("volumeForWindow: 24h is the row's primary figure, a short window is the measured one or null", volumeForWindow(a5, "24h") === 1_000 && volumeForWindow(a5, "5m") === 50 && volumeForWindow(b5, "5m") === null);
  check("rowsForSubTab: All pairs and Watchlist use the trending order for the window; Movers is window volume", rowsForSubTab([deep, thin, mid], "allpairs")[0].launch.ticker === "MID" && rowsForSubTab([deep, thin, mid], "watchlist")[0].launch.ticker === "MID" && rowsForSubTab([deep, thin], "movers")[0].launch.ticker === "THIN");
  check("the floor is $10,000 of pool depth and the windows are 5m · 1h · 6h · 24h", DEX_LIQUIDITY_FLOOR_USD === 10_000 && DEX_WINDOWS.join(",") === "5m,1h,6h,24h");
  const liqTie = [row("L1", { volume24h: 100, liq: 60_000, txns: 1 }), row("L2", { volume24h: 100, liq: 90_000, txns: 1 })];
  check("liquidity is the last key", order(liqTie) === "L2 L1");
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  The data is measured, never a ratio");
{
  const ds = read("src/lib/marketTokens/dexscreener.ts");
  check("the vendor type reads volume.{m5,h1,h6,h24}, txns.{m5,h1,h6,h24} and quoteToken", /volume\?: \{ m5\?: number; h1\?: number; h6\?: number; h24\?: number \};/.test(ds) && /m5\?: \{ buys\?: number; sells\?: number \};/.test(ds) && /quoteToken\?: DsToken;/.test(ds));
  check("normalize() keeps each window and the quote token (symbol capped at 32)", /volume5mUsd: num\(pair\.volume\?\.m5\)/.test(ds) && /txns6h: txnCount\(pair, "h6"\)/.test(ds) && /quoteSymbol: pair\.quoteToken\?\.symbol \? pair\.quoteToken\.symbol\.slice\(0, 32\) : null/.test(ds));
  const sync = read("src/lib/marketTokens/sync.ts");
  check("the sync writes all eight new columns", ["volume5mUsd", "volume1hUsd", "volume6hUsd", "txns5m", "txns1h", "txns6h", "quoteSymbol", "quoteAddress"].every((c) => new RegExp(`${c}: t\\.${c},`).test(sync)));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  const mt = schema.slice(schema.indexOf("model MarketToken {"), schema.indexOf("\n}", schema.indexOf("model MarketToken {")));
  check("schema: MarketToken carries the eight nullable columns", ["volume5mUsd", "volume1hUsd", "volume6hUsd", "txns5m", "txns1h", "txns6h", "quoteSymbol", "quoteAddress"].every((c) => new RegExp(`${c}\\s+(Decimal|Int|String)\\?`).test(mt)));
  const sql = readFileSync(join(ROOT, "prisma/sql/2026-10-23-market-token-windows.sql"), "utf8");
  check("the SQL file adds exactly those columns, IF NOT EXISTS, nothing destructive", (sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []).length === 8 && /"volume5mUsd"\s+DECIMAL\(20,6\)/.test(sql) && /"quoteAddress" TEXT/.test(sql) && !/\b(DROP|TRUNCATE|DELETE FROM|UPDATE )\b/.test(sql.replace(/--.*$/gm, "")));
  const route = read("src/app/api/market-tokens/route.ts");
  check("GET /api/market-tokens serves them (Decimals as numbers, null stays null)", /volume5mUsd: r\.volume5mUsd === null \? null : Number\(r\.volume5mUsd\)/.test(route) && /quoteSymbol: r\.quoteSymbol,/.test(route));
  const data = read("src/components/launchpad/dexScreenerData.ts");
  check("the row carries volumeByWindow / txnsByWindow / uniqueWallets24h / quote; the mapper fills them from the wire", /volumeByWindow: Record<DexWindow, number \| null>;/.test(data) && /uniqueWallets24h: number \| null;/.test(data) && /quote: quoteFor\(sigma, t, chain\),/.test(data));
  check("a Sigma row's pair is its quote asset (SOL / ETH when native); an external row's is the vendor's quote token", /quoteAssetByKey\(key\)/.test(data) && /dexId: "sigma"/.test(data) && /symbol: t\.quoteSymbol,/.test(data));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The screener");
{
  const s = read("src/components/launchpad/DexScreener.tsx");
  check("VolWindow is the measured DexWindow; VOL_FACTOR and the 4h/12h interpolation are gone", /type VolWindow = DexWindow;/.test(s) && !/VOL_FACTOR/.test(s) && !/"4h"|"12h"/.test(s) && /const VOL_WINDOWS: VolWindow\[\] = DEX_WINDOWS;/.test(s));
  check("the selector offers every window to every viewer (no demo gate), and the shown window is the selected one", /options=\{VOL_WINDOWS\}/.test(s) && /const windowShown: VolWindow = volWindow;/.test(s) && !/demo \? VOL_WINDOWS/.test(s));
  check("the window drives the order (rowsForSubTab gets it) and the Volume cell (em dash when unreported)", /rowsForSubTab\(allRows, sub, volWindow\)/.test(s) && /const volForWindow = volumeForWindow\(row, h\.volWindow\);/.test(s) && /volForWindow === null \? "—" : fmtUsd\(volForWindow\)/.test(s));
  check("the second-nav totals sum the measured window figures", /v \+= volumeForWindow\(r, windowShown\) \?\? 0;/.test(s) && /t \+= txnsForWindow\(r, windowShown\) \?\? 0;/.test(s) && !/rangeFactor/.test(s));
  check("changeForWindow is a direct lookup per window", /case "5m":\s*return row\.change5m;/.test(s) && /case "1h":\s*return row\.change1h;/.test(s));
  check("no sequential numbers: no rank prop, no digit in the star, no rank column span", !/rank=\{i \+ 1\}/.test(s) && !/<RankStar rank=/.test(s) && !/-translate-y-\[0\.5px\] text-\[10px\] font-black leading-none tabular-nums/.test(s) && !/w-3\.5 shrink-0 text-right text-\[10px\] font-black leading-none tabular-nums text-ink-500/.test(s) && /aria-label=\{starred \? "Remove from watchlist" : "Add to watchlist — earns a diamond"\}/.test(s) && !/function RankStar\(/.test(s));
  check("ONE graphic (founder 2026-10-24): the token graphic carries the chain badge on its bottom-right corner (the ChainPill corner slot) whose hover names the chain and the pool pair; no far-left plate, no pair pill", /<DexChainBadge row=\{row\} compact=\{compact\} \/>/.test(s) && /function DexChainBadge\(/.test(s) && /paired with \$\{sym\}/.test(s) && /CHAIN_PILL_CORNER_CLASS/.test(s) && !/DexChainPlate|PairPill|group\/chain/.test(s));
  check("majors whose graphic IS a chain's logo (Bitcoin and the L1 natives, wrapped forms too) get no badge", /if \(isChainLogoMajor\(row\.launch\.ticker\)\) return null;/.test(s) && ["\"BTC\"", "\"CBBTC\"", "\"WETH\"", "\"SOL\"", "\"HYPE\""].every((t) => s.includes(t)));
  check("the watchlist star moved onto the graphic's top-left corner (both layouts), shown on row hover and while starred", (s.match(/starSlot=\{<CornerStar starred=\{starred\} onActivate=\{onStar\}/g) ?? []).length === 2 && /starred \? "opacity-100" : "opacity-0 group-hover\/row:opacity-100/.test(s));
  check("the grid widths are the ones the Liquidity droplet's eye-line position was set on (founder 2026-10-24: undo the rocket edit's narrowing)", /minmax\(232px,1\.4fr\)_90px/.test(s) && /minmax\(244px,1\.3fr\)_172px/.test(s) && /minmax\(196px,1\.4fr\)_80px/.test(s) && /minmax\(196px,1\.3fr\)_120px/.test(s) && /tableW < 1520/.test(s) && /"min-w-\[1520px\]"/.test(s) && /"min-w-\[1440px\]"/.test(s));
  check("ROCKETS (founder 2026-10-24): the Social/Actions heart is a rocket — same place, same tap — and fires the diamond reward with the rocket glyph", /data-testid="dex-row-rocket"/.test(s) && /🚀/.test(s) && !/<Rocket\b/.test(s) && !/<Heart\b/.test(s) && /glyph: "rocket"/.test(s) && /h\.glyph === "rocket"[\s\S]*?🚀/.test(read("src/components/rewards/DiamondRewards.tsx")));
  check("…the native 🚀 with NO visible count: the count lives in a hover tooltip whose text is green (never red)", /<IconHoverPopover\s*width=\{140\}\s*content=\{\s*<div className="text-\[11\.5px\] font-bold tabular-nums text-green-300" data-testid="dex-row-rocket-tip">/.test(s) && !/text-rose/.test(s.slice(s.indexOf("{/* Rocket (was the heart"), s.indexOf("{/* Diamond count"))) && !/\{fmtCompact\(heartCount\)\}/.test(s));
  check("…and a token with no creator on Sigma still animates (burst + the user's diamond to the rank bar) with the creator allocation zeroed — no ◆ +1, no creator flight", /const hasSigmaCreator = isSigma && !!launch\.creator;/.test(s) && /if \(hasSigmaCreator\) \{\s*setDiamondCount\(\(c\) => c \+ 1\);\s*setPulse\(\(p\) => p \+ 1\);\s*\}/.test(s) && /const diamondRect = hasSigmaCreator/.test(s) && /const creatorRect = hasSigmaCreator/.test(s));
  check("the Σ-E boost marker and the globe keep their jobs", /function BoostBadge\(/.test(s) && /function GlobeBadge\(/.test(s) && /<TokenOriginMarker/.test(s));
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  The click opens the semi ticket first");
{
  const l = read("src/components/launchpad/LaunchpadPageLayout.tsx");
  const mount = l.slice(l.indexOf("<DexScreener"), l.indexOf("/>", l.indexOf("<DexScreener")));
  check("the screener's onOpen is the semi opener, not the full V2", /onOpen=\{openDexSemi\}/.test(mount) && !/onOpen=\{openTokenV2\}/.test(mount));
  check("the ticket is DockTokenSemiView in TakeoverModalShell, aggregated when the row said not Sigma, keyed for the watchlist", /<DockTokenSemiView\s*token=\{entryToTv2Token\(dexSemiEntry\)\}[\s\S]*?aggregated=\{dexSemiEntry\.isSigma === false\}[\s\S]*?favoriteKey=\{dexSemiEntry\.launch\.mint\}/.test(l));
  check("⤢ Expand closes the ticket and opens the full in-page V2 (one more click)", /onExpand=\{\(\) => \{\s*const entry = dexSemiEntry;\s*setDexSemiEntry\(null\);\s*openTokenV2\(entry\);/.test(l));
  check("the opener caches the entry so the V2 resolver finds it", /const openDexSemi = useCallback\(\(entry: TerminalEntry\) => \{\s*setEntryCache\(\(prev\) => \(\{ \.\.\.prev, \[entry\.launch\.mint\]: entry \}\)\);\s*setDexSemiEntry\(entry\);/.test(l));
}

section("§F  Founder 2026-10-24 — the Liquidity-pools button lives in the Liquidity column header; Thesis Markets is top-nav only");
{
  const s = read("src/components/launchpad/DexScreener.tsx");
  check("the droplet sits on the nav row's eye line (absolute top-0, h-10 like its neighbours), placed from the MEASURED Liquidity header label — centred over the word — and remeasured on table scroll and resize; when the column is under the row's pills or totals it stacks above the word in the header instead — never a far-left slot", /<span ref=\{liqLabelRef\} data-testid="dex-liquidity-header">/.test(s) && /\{\(!liqPos \|\| liqPos\.hidden\) && \(\s*<button[\s\S]*?data-testid="dex-liquidity-pools-stacked"\s*className="absolute bottom-full left-1\/2 mb-1 inline-flex h-7 w-7 -translate-x-1\/2/.test(s) && /px-3 pb-2 pt-9 text-\[9\.5px\]/.test(s) && /sticky top-0 z-10 !items-end/.test(s) && /lastPill\.right \+ 8/.test(s) && /const centerX = l\.left \+ l\.width \/ 2;/.test(s) && /const left = Math\.round\(centerX - n\.left - LIQ_BTN_PX \/ 2\);/.test(s) && /scroller\?\.addEventListener\("scroll", measureLiq/.test(s) && /window\.addEventListener\("resize", measureLiq\)/.test(s) && /\{liqPos && !liqPos\.hidden && \(\s*<button[\s\S]*?aria-label="Liquidity pools"[\s\S]*?style=\{\{ left: liqPos\.left \}\}\s*className="absolute top-0 z-20 inline-flex h-10 w-10/.test(s) && !/LIQ_COL_INDEX|liqHidden|liqBtnRef|tableScrollLeft|scrollbarPx/.test(s));
  check("no geometry overlay, no reserved far-left slot, no scroll mirroring: the eye-line button and its stacked fallback are the only Liquidity-pools buttons, one rendered at a time", (s.match(/aria-label="Liquidity pools"/g) ?? []).length === 2 && !/LIQ_COL_INDEX|liqHidden|liqBtnRef|tableScrollLeft|scrollbarPx/.test(s));
  const data = read("src/components/launchpad/dexScreenerData.ts");
  check("the DEX sub-tabs carry no Thesis Markets entry (it is the top nav's tab)", !/"thesis"/.test(data) && !/ThesisMarketsBoard/.test(s));
}

section("§G  Founder 2026-10-24 — real market data always loads; demo layers ON TOP of it");
{
  const hook = read("src/components/launchpad/useDexRows.ts");
  const route = read("src/app/api/market-tokens/route.ts");
  const sync = read("src/lib/marketTokens/sync.ts");
  const legacy = read("src/lib/marketTokens/legacyColumns.ts");
  check("the row store fetches the real board with no demo branch, and the hook layers fixtures ALONGSIDE real rows with demo on (never instead; mint collisions dropped)", /fetch\("\/api\/market-tokens"/.test(hook) && /if \(!demo\) return state\.rows;/.test(hook) && /return \[\.\.\.state\.rows, \.\.\.demoRows\(\)\.filter\(\(r\) => !real\.has\(r\.launch\.mint\)\)\];/.test(hook));
  check("the market read survives a database without the 2026-10-23 window columns: P2022 → the legacy select, windows null, logged", /if \(!isMissingColumn\(err\)\) throw err;/.test(route) && /select: MARKET_TOKEN_LEGACY_SELECT,/.test(route) && /MISSING_WINDOWS_HINT/.test(route) && /err\.code === "P2022"/.test(legacy));
  check("…and so does the sync: a P2022 write retries without the window fields, once per process", /if \(!isMissingColumn\(err\)\) throw err;\s*windowsMissing = true;/.test(sync) && /await write\(withoutWindows\(data\)\);/.test(sync) && /update: d,\s*select: \{ id: true \},/.test(sync));
  check("the screener's banner tells a demo-only board apart from stale real prices", /showing demo tokens only\./.test(read("src/components/launchpad/DexScreener.tsx")));
}

section("§H  Founder 2026-10-24 — the row's % columns are 1h · 24h · 7d; the selector is untouched");
{
  const s = read("src/components/launchpad/DexScreener.tsx");
  const data = read("src/components/launchpad/dexScreenerData.ts");
  const header = s.slice(s.indexOf("<AgeCell") > 0 ? 0 : 0);
  check("the header names 1h · 24h · 7d between Age and Liquidity, and no 5m / 6h column", /trigger="Age"[\s\S]*?<span className="text-right">1h<\/span>\s*<span className="text-right">24h<\/span>\s*<span className="text-right">7d<\/span>[\s\S]*?data-testid="dex-liquidity-header"/.test(s) && !/<span className="text-right">5m<\/span>|<span className="text-right">6h<\/span>/.test(s));
  check("each row renders the same three cells in the same place, same PctCell (green up / red down, em dash when unreported)", /<AgeCell hours=\{row\.ageHours\} \/>\s*(?:\{\s*\}\s*)*<PctCell value=\{row\.change1h\} \/>\s*<PctCell value=\{row\.change24h\} \/>\s*<PctCell value=\{row\.change7d\} \/>/.test(s) && !/<PctCell value=\{row\.change5m\} \/>|<PctCell value=\{row\.change6h\} \/>/.test(s));
  check("the three columns take exactly the four's width (Liquidity and the droplet do not move): 76+76+84 with one gap fewer = 56·3+60 with three gaps", (s.match(/_64px_76px_76px_84px_/g) ?? []).length === 2 && (s.match(/_56px_70px_70px_78px_/g) ?? []).length === 2 && !/_64px_56px_56px_56px_60px_|_56px_52px_52px_52px_56px_/.test(s) && 76 + 76 + 84 + 2 * 8 === 56 * 3 + 60 + 3 * 8 && 70 + 70 + 78 + 2 * 6 === 52 * 3 + 56 + 3 * 6);
  check("7d has no vendor source: a real row reads null (em dash); fixtures carry a seeded figure", /change7d: number \| null;/.test(data) && /change7d: null,/.test(data) && /const change7d = /.test(data));
  check("the timeframe SELECTOR is untouched: 5m · 1h · 6h · 24h", DEX_WINDOWS.join(",") === "5m,1h,6h,24h");
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
