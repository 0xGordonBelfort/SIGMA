// verify-thesis-feed: pins the thesis build that put the accepted designs on
// beta (founder 2026-12-07: designs 3, 8 and 9 of the thesis review).
//
//   §A  the SQL file is additive only, and schema.prisma matches it
//   §B  POST /api/theses: auth, the post bucket, no reward at posting (R2),
//       nothing priced from the client
//   §C  the feed shaper attaches a thesis without ever risking the feed
//   §D  PostCard draws the row and moves ◆ into the 📣 slot on thesis posts only
//   §E  the row's pieces: square art, × leverage, the market icon is not a control
//   §F  Create Thesis (design 3): one search, no default stance, posts to /api/theses
//   §G  the perps ticket: still one caller of testnet.place; the popup only after a fill
//   §H  the profile's Call Outs tab never meets a thesis row
//   §I  the pure helpers (formats, the fill's average and direction, search order)
//   §J  the Create menu: Create Token and one Create Thesis (the modal), no callout item
//   §K  the thesis market's exit condition (founder 2026-12-11): the asset by
//       identity, the author's side as the direction, the exact exit price,
//       the deadline in its category's window, the author's seed (at least
//       $100), opening at 50/50; the headline generated, never typed
//   §L  the market row and its SQL file (additive only)
//   §M  the post-trade prompt: one prefill entry point every trade path
//       calls, routed by source; the server re-reads every trade
//
// Static checks run on comment-stripped source.
//   npx tsx scripts/verify-thesis-feed.ts

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  fmtSignedUsd,
  fmtUsd,
  leverageLabel,
  matchRank,
  MINUS,
  parseUsdInput,
  rankResults,
  stanceFromDir,
  vwap,
} from "../src/lib/thesis/math";
import { THESIS_SUBJECT_PREFIXES, thesisSubjectId, thesisTradeRef } from "../src/lib/thesis/types";
import {
  MAJOR_PYTH_FEEDS,
  STOCK_FEEDS_BY_TOKEN,
  THESIS_BETTING_CLOSE,
  THESIS_EXPIRY_PRESETS,
  THESIS_MARKET_MONEY,
  THESIS_MARKET_OPENING_YES,
  THESIS_MARKET_WINDOW,
  THESIS_SEED_MAX_USD,
  THESIS_SEED_MIN_USD,
  THESIS_SEED_SUGGESTED_USD,
  bettingCloseLeadSec,
  checkExitCondition,
  deadlineFor,
  directionForStance,
  moneyModeFor,
  seedProblem,
  STOCK_EXIT_MIN_DISTANCE,
  stockExitProblem,
  fmtLevelUsd,
  levelBandProblem,
  levelProblem,
  normalizeLevel,
  presetsFor,
  thesisMarketHeadline,
  thesisMarketSource,
  windowProblem,
  type ExitConditionResult,
  type ThesisMarketInput,
} from "../src/lib/thesis/exitCondition";
import { stockTokenFor } from "../src/lib/stocks/spotEquities";
import { exitFromPrefill, sanitizeTradePrefill, THESIS_PROMPT_EVENT } from "../src/lib/thesis/prefill";
import { inStockSession, NYSE_CALENDAR_LAST_DAY, sessionMinutes } from "../src/lib/thesis/stockSession";
import { stanceWord } from "../src/lib/thesis/math";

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
function raw(rel: string): string {
  const abs = join(ROOT, rel);
  return existsSync(abs) ? readFileSync(abs, "utf8") : "";
}
function read(rel: string): string {
  const src = raw(rel);
  return src ? stripComments(src, rel) : "";
}
function model(schema: string, name: string): string {
  const at = schema.indexOf(`model ${name} {`);
  return at < 0 ? "" : schema.slice(at, schema.indexOf("\n}", at));
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  The SQL is additive only; the schema matches it");
{
  const file = raw("prisma/sql/2026-12-07-thesis-posts.sql");
  const sql = file
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  check("the file exists", file.length > 0);
  check(
    "no DROP, TRUNCATE, DELETE FROM, UPDATE … SET, RENAME, ALTER COLUMN or CHECK",
    !/\bDROP\b/i.test(sql) &&
      !/\bTRUNCATE\b/i.test(sql) &&
      !/\bDELETE\s+FROM\b/i.test(sql) &&
      !/\bUPDATE\s+"?\w+"?\s+SET\b/i.test(sql) &&
      !/\bRENAME\b/i.test(sql) &&
      !/\bALTER\s+COLUMN\b/i.test(sql) &&
      !/\bCHECK\s*\(/i.test(sql)
  );
  const adds = (sql.match(/ADD COLUMN/g) ?? []).length;
  check(
    "ten ADD COLUMNs on Callout, every one IF NOT EXISTS and nullable",
    adds === 10 && (sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []).length === 10 && !/NOT NULL/i.test(sql) && /ALTER TABLE "Callout"/.test(sql)
  );
  check(
    "two unique indexes, both IF NOT EXISTS",
    (sql.match(/CREATE UNIQUE INDEX IF NOT EXISTS/g) ?? []).length === 2 &&
      (sql.match(/CREATE (UNIQUE )?INDEX/g) ?? []).length === 2 &&
      /"Callout_tradeRef_key" ON "Callout"\("tradeRef"\)/.test(sql) &&
      /"Callout_postId_key" ON "Callout"\("postId"\)/.test(sql)
  );
  check(
    "the post link is guarded and ON DELETE SET NULL (a post's deletion never deletes the thesis row or its rewards)",
    /IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'Callout_postId_fkey'\)/.test(sql) &&
      /FOREIGN KEY \("postId"\) REFERENCES "Post"\("id"\) ON DELETE SET NULL/.test(sql) &&
      !/CASCADE/i.test(sql)
  );
  const schema = raw("prisma/schema.prisma");
  const callout = model(schema, "Callout");
  check(
    "schema: Callout declares the same ten columns",
    /assetClass\s+String\?/.test(callout) &&
      /assetChain\s+String\?/.test(callout) &&
      /assetTicker\s+String\?/.test(callout) &&
      /assetImageUrl\s+String\?/.test(callout) &&
      /stance\s+String\?/.test(callout) &&
      /entryPriceUsd\s+Decimal\?\s+@db\.Decimal\(20, 12\)/.test(callout) &&
      /targetPriceUsd\s+Decimal\?\s+@db\.Decimal\(20, 12\)/.test(callout) &&
      /leverage\s+Int\?/.test(callout) &&
      /tradeRef\s+String\?\s+@unique/.test(callout) &&
      /postId\s+String\?\s+@unique/.test(callout) &&
      /@relation\("CalloutPost", fields: \[postId\], references: \[id\], onDelete: SetNull, onUpdate: NoAction\)/.test(callout)
  );
  const post = model(schema, "Post");
  check(
    "schema: Post gains only the back-relation (no column: every feed read selects all Post scalars)",
    /thesis\s+Callout\?\s+@relation\("CalloutPost"\)/.test(post) && !/quotedMarketId/.test(post) && !/thesisId/.test(post)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  POST /api/theses");
{
  const r = read("src/app/api/theses/route.ts");
  const body = r.slice(r.indexOf("const Body = z"), r.indexOf("function fail("));
  check("the route exists and requires a signed-in user", r.length > 0 && /await requireUser\(\)/.test(r) && /fail\(401, "UNAUTHORIZED"\)/.test(r));
  check("the post route's own rate-limit bucket", /rateLimit\(`post:create:\$\{user\.id\}`, SOCIAL_LIMITS\.postCreate\)/.test(r));
  check("the text is 1–280 characters", /text: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(280\)/.test(body));
  check(
    "nothing a figure is made of comes from the client: the fill is an order id only",
    /fill: z\s*\.object\(\{ venue: z\.literal\("hl-testnet"\), oid: z\.number\(\)\.int\(\)\.positive\(\) \}\)/.test(body) &&
      !/avgPx|entryUsd|sizeUsd|entryPrice|leverage|positionUsd/.test(body)
  );
  check("a fill is re-read on the venue, and Entry comes from it or from the server's own resolver", /await verifyPerpsFill\(user\.id, body\.fill\.oid\)/.test(r) && /entryUsd = fill\.entryUsd;/.test(r) && /entryUsd = asset\.entryUsd;/.test(r));
  check("the target is capped below the column's limit", /targetPriceUsd: z\.number\(\)\.positive\(\)\.max\(MAX_TARGET_USD\)/.test(body));
  check(
    "R2: no reward at posting, no cooldown, stored RESOLVED",
    !/rewards:/.test(r) && !/calloutReward/i.test(r) && !/CALLOUT_COOLDOWN/.test(r) && /status: "RESOLVED"/.test(r) && /resolvedAt: new Date\(\)/.test(r)
  );
  check("the Post and the thesis row are written in one transaction, linked", /prisma\.\$transaction\(async \(tx\) =>/.test(r) && /tx\.post\.create\(/.test(r) && /tx\.callout\.create\(/.test(r) && /postId: post\.id,/.test(r));
  check("the thesis text lives only in the post body", /quote: null,/.test(r) && /body: body\.text/.test(r));
  check("one thesis per fill answers 409", /e\.code === "P2002"/.test(r) && /TRADE_ALREADY_POSTED/.test(r));
  check(
    "the diamonds it answers are the post's own Diamond Points (CREATE_POST × the multiplier)",
    /diamonds: POINTS\.CREATE_POST \* multiplier/.test(r) && /getDiamondMultiplier\(authorId\)/.test(r)
  );
  check("no demo seam in the route", !/DEMO_MODE/.test(r) && !/FAKE_|fixture/i.test(r));
  const marketSchema = r.slice(r.indexOf("const Market = z"), r.indexOf("function fail("));
  check(
    "a market is its exit condition and seed, nothing else: a strict body (a free-text question is refused, not ignored; no side of its own, the thesis's stance is the side), the exit price and the seed decimal strings, the expiry a preset or a time, the source the modal showed",
    /const Market = z\s*\.object\(\{\s*exitUsd: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(40\),\s*seedUsd: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(40\),/.test(r) &&
      !/direction/.test(marketSchema) &&
      /z\.object\(\{ preset: z\.enum\(PRESET_KEYS\) \}\)\.strict\(\)/.test(r) &&
      /z\.object\(\{ at: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(40\) \}\)\.strict\(\)/.test(r) &&
      /trade: Trade\.nullish\(\),\s*market: Market\.nullish\(\),\s*\}\)\s*\.strict\(\);/.test(r) &&
      /const PRESET_KEYS = THESIS_EXPIRY_PRESETS\.map\(/.test(r) &&
      !/question/i.test(marketSchema)
  );
  check(
    "the condition is checked against the server's own asset: its subject key and chain, its Entry as the current price",
    /const source = thesisMarketSource\(\{ assetClass: asset\.assetClass, key, chain: asset\.chain, ticker: asset\.ticker \}\);/.test(r) &&
      /source\.ok && source\.source\.category === "STOCK" \? await lastStockRoundUsd\(source\.source\.ref\) : null;/.test(r) &&
      /checkExitCondition\(\{\s*input: body\.market,\s*stance: body\.stance,\s*source,\s*nowMs: Date\.now\(\),\s*priceUsd: entryUsd \?\? lastRoundUsd,\s*lastRoundUsd,\s*\}\)/.test(r) &&
      /if \(code === "STOCK_PRICE_UNAVAILABLE"\) return 503;/.test(r)
  );
  check(
    "…and a refusal answers its own code and sentence before anything is written",
    /if \(!checked\.ok\) return fail\(conditionStatus\(checked\.code\), checked\.code, checked\.detail\);/.test(r) &&
      r.indexOf("checkExitCondition(") > 0 &&
      r.indexOf("checkExitCondition(") < r.indexOf("prisma.$transaction(")
  );
  check(
    "the market is written in the thesis's own transaction (never one without the other); before its SQL, MARKETS_NOT_READY with nothing written",
    /await createThesisMarket\(tx, \{\s*condition,\s*moneyMode: thesisMoneyMode\(condition\.source\.category\),\s*thesisId: thesis\.id,\s*subjectId,\s*userId: user\.id,\s*\}\)/.test(r) &&
      /condition && isMissingMarketColumns\(e\)/.test(r) &&
      /fail\(503, "MARKETS_NOT_READY"/.test(r)
  );
  check(
    "a spot or stock trade is named, never priced: a signature or an intent id, re-read on the server for Entry and tradeRef; one trade per thesis",
    /const Trade = z\.discriminatedUnion\("source", \[\s*z\.object\(\{ source: z\.literal\("spot"\), signature: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(128\) \}\)\.strict\(\),\s*z\.object\(\{ source: z\.literal\("stock"\), intentId: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(64\) \}\)\.strict\(\),\s*\]\);/.test(r) &&
      /if \(body\.fill && body\.trade\) return fail\(400/.test(r) &&
      /await readSpotBuy\(user\.id, key, body\.trade\.signature\)/.test(r) &&
      /await readStockBuy\(user\.id, key, body\.trade\.intentId\)/.test(r) &&
      /if \(read\.entryUsd != null\) entryUsd = read\.entryUsd;/.test(r) &&
      /tradeRef = read\.tradeRef;/.test(r) &&
      !/entryUsd|sizeUsd|priceUsd/.test(r.slice(r.indexOf("const Trade = z"), r.indexOf("const Body = z")))
  );
  const assets = read("src/lib/thesis/assets.ts");
  check(
    "the resolver reads Sigma's own rows; a stock or NFT entry is null, never a guess",
    /import "server-only"/.test(raw("src/lib/thesis/assets.ts")) &&
      /status: \{ in: \["LIVE", "GRADUATED"\] \}/.test(assets) &&
      /ROBINHOOD_NETWORK_FILTER\.OR/.test(assets) &&
      (assets.match(/entryUsd: null,/g) ?? []).length === 2 &&
      !/: 0,/.test(assets.replace(/calledAtMarketCapUsd[^\n]*/g, ""))
  );
  const fill = read("src/lib/thesis/perpsFill.ts");
  check(
    "the fill check runs on the test network, on the author's own account, and refuses a close",
    /testnetInfo\(\)\.userFills\(\{ user \}\)/.test(fill) && /embeddedEvmAddress\(userId\)/.test(fill) && /FILL_CLOSES_POSITION/.test(fill) && /stanceFromDir\(/.test(fill)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The feed shaper");
{
  const posts = read("src/lib/posts.ts");
  const shape = read("src/lib/thesis/shape.ts");
  check("ShapedPost carries `thesis`", /thesis: ShapedThesis \| null;/.test(posts));
  check(
    "one batched lookup per page, started beside the other reads, never for a post locked to the viewer",
    /: thesesForPosts\(rows\.map\(\(p\) => p\.id\)\);/.test(posts) && /const thesisByPost = await thesisLookup;/.test(posts) && /thesis: locked \? null : thesisByPost\.get\(p\.id\) \?\? null,/.test(posts)
  );
  check("the quoted-post recursion skips it (an embedded quote never draws a thesis)", /me,\s*demo,\s*\{ theses: false \}\s*\);/.test(posts) && /opts\.theses === false/.test(posts));
  check(
    "the lookup never throws (a missing column or a slow venue leaves plain posts)",
    /catch \(e\) \{[\s\S]*?return new Map\(\);/.test(shape) && /livePerpPositions\(perpAuthors\)\.catch\(\(\) => new Map\(\)\)/.test(shape)
  );
  check("only thesis rows, by their post link", /where: \{ postId: \{ in: \[\.\.\.postIds\] \}, assetClass: \{ not: null \} \}/.test(shape));
  check(
    "Position and Profit are the venue's own figures for the author's live position on the thesis's side, else none",
    /held\.long === \(stance === "LONG"\)/.test(shape) && /positionUsd = held\.positionUsd;/.test(shape) && /profitUsd = held\.profitUsd;/.test(shape)
  );
  check(
    "Exit is always empty in this pass; the market icon is green only for a thesis with a market attached, read beside the positions by a lookup that never throws",
    /exitUsd: null,/.test(shape) &&
      /market: withMarket\.has\(r\.id\) \? "live" : "none",/.test(shape) &&
      /thesesWithMarkets\(rows\.map\(\(r\) => r\.id\)\)/.test(shape) &&
      /leveraged: r\.assetClass === "PERP" && \(r\.leverage != null \|\| \(r\.tradeRef\?\.startsWith\("hl-testnet:"\) \?\? false\)\),/.test(shape) &&
      /catch \(e\) \{[\s\S]*?return new Set\(\);/.test(read("src/lib/thesis/market.ts"))
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  PostCard");
{
  const pc = read("src/components/post/PostCard.tsx");
  check("the thesis row is drawn only on a top-level, non-Q-card post", /const thesisRow: ShapedThesis \| null = !embedded && !isQcard \? post\.thesis \?\? null : null;/.test(pc));
  check("…under the text, as one scaled block", /\{thesisRow && \(\s*<div className="mt-2">\s*<FitWidth>\s*<ThesisPair thesis=\{thesisRow\} \/>/.test(pc));
  check(
    "on a thesis post ◆ takes the 📣 slot and draws no number at zero, never the demo seed",
    /\{thesisRow \? \(\s*<span\s*ref=\{diamondChipRef\}/.test(pc) &&
      /\{thesisDiamondCount > 0 && \(/.test(pc) &&
      /const thesisDiamondCount = \(thesisRow\?\.diamonds \?\? 0\) \+ \(liked \? 1 : 0\);/.test(pc) &&
      /\{!thesisRow && \(\s*<span\s*ref=\{diamondChipRef\}/.test(pc)
  );
  check("every other post keeps the inert 📣", /aria-label="Call"/.test(pc) && /<Megaphone size=\{16\} \/>/.test(pc));
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  The row's pieces");
{
  const b = read("src/components/thesis/ThesisBubble.tsx");
  check("the bubble is 136 px and the metrics card 44 px, on #151815 with a #232723 hairline", /h-\[136px\]/.test(b) && /h-11/.test(b) && /bg-\[#151815\]/.test(b) && /border-\[#232723\]/.test(b));
  check("the 5 px gap and the 12 px row", /gap-\[5px\]/.test(b) && /<div className="flex items-center gap-3">/.test(b));
  check("square art, never a circle", !/rounded-full/.test(b) && !/borderRadius: "50%"/.test(b));
  check("literal radii (this app's rounded-lg is 5 px): 10 px surfaces, an 8 px market icon", /rounded-\[10px\]/.test(b) && /h-11 w-11 flex-none items-center justify-center rounded-\[8px\]/.test(b) && !/rounded-(sm|md|lg|xl|2xl)\b/.test(b));
  check("the market icon is an indicator in this pass, not a control", /role="img"/.test(b) && !/<button/.test(b) && /#3e6693/.test(b) && /#1c262c/.test(b) && /#60a5fa/.test(b));
  check("one scale factor below 592 px, never a breakpoint", /THESIS_ROW_WIDTH = 592/.test(b) && /transform: `scale\(\$\{fit\.k\}\)`/.test(b) && !/\b(sm|md|lg|xl):/.test(b));
  check(
    "the row's side reads LONG / SHORT for a perp trade's thesis, BULLISH / BEARISH for every other (founder 2026-12-11)",
    /\{stanceWord\(stance, leveraged\)\.toUpperCase\(\)\}/.test(b) && /leveraged=\{thesis\.leveraged \?\? false\}/.test(b)
  );
  check("no web-font loader", !/next\/font/.test(raw("src/components/thesis/ThesisBubble.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§F  Create Thesis");
{
  const m = read("src/components/thesis/CreateThesisModal.tsx");
  const ctx = read("src/components/thesis/ThesisComposeContext.tsx");
  check("the modal and its context exist", m.length > 0 && ctx.length > 0);
  check("one search across every class", /Search memes, stocks, NFTs and perps/.test(m) && /role="combobox"/.test(m) && /role="listbox"/.test(m) && /rankResults\(/.test(m));
  check("it posts to /api/theses, with Post Thesis as its button", /["'`]\/api\/theses["'`]/.test(m) && /Post Thesis/.test(m) && !/\/api\/posts["'`]/.test(m));
  check("the burst carries the server's figure", /rewardFromHeart\(/.test(m) && /diamonds/.test(m));
  check("Enter or an arrow never acts on rows ranked for an older query", /query\.trim\(\) !== debounced\) \{\s*e\.preventDefault\(\);\s*setDebounced\(query\.trim\(\)\);/.test(m));
  check("the picked bubble spans the modal's 598 px column", /const MODAL_COLUMN = 598;/.test(m) && /<FitWidth base=\{MODAL_COLUMN\}>/.test(m));
  check(
    "the side's words follow leverage (founder 2026-12-11): Long / Short only from a perp trade, Bullish / Bearish otherwise",
    /const leveraged = trade\?\.source === "perp";/.test(m) && /const word = stanceWord\(s, leveraged\);/.test(m) && /aria-label="Side"/.test(m)
  );
  check(
    "the side is deliberate: no default except a perp trade's own, locked to it; arrows move focus without picking; a committed side switches on a second tap (the house two-tap: 4 s, 400 ms)",
    /useState<ThesisStance \| null>\(\(\) =>\s*trade\?\.source === "perp" \? \(trade\.side \?\? null\) : null\s*\)/.test(m) &&
      /const sideLocked = trade\?\.source === "perp" && trade\.side != null;/.test(m) &&
      /const SIDE_ARM_MS = 4_000;/.test(m) &&
      /const SIDE_GRACE_MS = 400;/.test(m) &&
      /const sideCommitted = marketOn && \(level\.trim\(\) !== "" \|\| seed\.trim\(\) !== ""\);/.test(m) &&
      /if \(armedSide !== s\) \{\s*armedAt\.current = performance\.now\(\);\s*setArmedSide\(s\);\s*return;\s*\}/.test(m) &&
      /if \(performance\.now\(\) - armedAt\.current < SIDE_GRACE_MS\) return;/.test(m) &&
      /stanceRefs\.current\[s === "LONG" \? "SHORT" : "LONG"\]\?\.focus\(\);/.test(m) &&
      !/setStance\(next\)/.test(m)
  );
  check(
    "from a trade: Entry read-only from the trade, the bubble's Position the trade's size, a perp's leverage as text, its exit price from the take-profit else the stop-loss",
    /\{fmtUsd\(trade\.entryUsd \?\? null\)\}/.test(m) &&
      /positionUsd=\{trade\?\.sizeUsd \?\? null\}/.test(m) &&
      /leverageLabel\(trade\?\.leverage\)/.test(m) &&
      /const exit = trade \? exitFromPrefill\(trade\) : null;/.test(m)
  );
  check(
    "the market toggle: blue (the row's own blue) with an Add market tooltip, green once on (the boards' pressed look), grey for an asset no oracle prices, aria-pressed",
    /add: "border-\[#3e6693\] bg-\[#1c262c\] text-\[#60a5fa\]/.test(m) &&
      /on: "border-\[#328550\] bg-\[#20402a\] text-\[#4ade80\]/.test(m) &&
      /none: "cursor-not-allowed border-\[#232723\] bg-transparent text-\[#646c64\]"/.test(m) &&
      /role="tooltip"/.test(m) &&
      />\s*Add market\s*</.test(m) &&
      /aria-pressed=\{marketable \? marketOn : undefined\}/.test(m) &&
      /const marketable = asset == null \|\| priced != null;/.test(m)
  );
  const sectionAt = m.indexOf("ref={marketRef}");
  check(
    "green grows the same modal: the resolution section mounts under Target, above the footer, only while the market is on",
    /\{marketOn && \(\s*<div ref=\{marketRef\} role="group" aria-label="Market"/.test(m) &&
      m.indexOf('aria-label="Target"') < sectionAt &&
      sectionAt < m.indexOf("pb-5 pt-4")
  );
  check(
    "the section: the asset read-only, the Exit price, the presets and a custom date and time inside the category's window, the Seed (the suggested amount as its placeholder), the 50/50 opening; no above / below of its own (the side is the direction)",
    /const direction = stance \? directionForStance\(stance\) : null;/.test(m) &&
      !/Above or below|setDirection/.test(m) &&
      /aria-label="Exit price"/.test(m) &&
      /aria-label="Seed"/.test(m) &&
      /placeholder=\{THESIS_SEED_SUGGESTED_USD\.toLocaleString\("en-US"\)\}/.test(m) &&
      /YES \{Math\.round\(THESIS_MARKET_OPENING_YES \* 100\)\}%/.test(m) &&
      /presetsFor\(/.test(m) &&
      /type="datetime-local"/.test(m) &&
      /min=\{customMin\}/.test(m) &&
      /max=\{customMax\}/.test(m) &&
      /THESIS_MARKET_WINDOW\[priced\?\.category \?\? "MAJOR"\]/.test(m) &&
      /deadlineFor\(expiryValue, clock, priced\?\.category\)/.test(m)
  );
  check("the button becomes Create Market Thesis", /\{marketOn \? "Create Market Thesis" : "Post Thesis"\}/.test(m));
  check(
    "the headline is generated from the condition, never typed; the request carries the condition and the source the modal showed, nothing free-text",
    /thesisMarketHeadline\(\{ label: priced\.label, direction, level: levelText, deadlineMs \}\)/.test(m) &&
      /source: \{ category: priced\.category, ref: priced\.ref \}/.test(m) &&
      /exitUsd: levelText,/.test(m) &&
      /seedUsd: seedText,/.test(m) &&
      (m.match(/<textarea/g) ?? []).length === 1 &&
      !/question/i.test(m)
  );
  check("no caption under any control: a market problem is toasted", /toast\(marketProblem\(\) \?\? POST_FAILED\)/.test(m) && /toast\(NO_PRICE_SOURCE\(asset\.ticker\)\)/.test(m));
  check("no web-font loader", !/next\/font/.test(raw("src/components/thesis/CreateThesisModal.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§G  The perps ticket");
{
  const t = read("src/features/perps/PerpsTicket.tsx");
  check("trade() is still the only caller of testnet.place", (t.match(/testnet\.place\(/g) ?? []).length === 1);
  // Two shapes pass, each pinned where its fill rule lives. Before the perps
  // ticket hands its fills to the post-trade prompt, the popup opens inside
  // the ticket's own filled-order guard. After, the ticket calls the prompt
  // once, with what fillThesisPrompt() returns, and that function refuses
  // anything but a filled order with a fill price.
  const f = read("src/features/perps/fillThesisPrompt.ts");
  const popup = /or\.status === "filled" &&[\s\S]{0,1200}thesis\?\.openFromFill\(\{/.test(t);
  const prompt =
    f !== "" &&
    /const prompt = fillThesisPrompt\(/.test(t) &&
    (t.match(/promptThesisFromTrade\(/g) ?? []).length === 1 &&
    /if \(prompt\) \{[\s\S]{0,900}promptThesisFromTrade\(\{ \.\.\.prompt, leverage \}\)/.test(t) &&
    !/openFromFill\(/.test(t) &&
    /if \(!i\.ok \|\| !o \|\| o\.status !== "filled" \|\| !o\.avgPx\) return null;/.test(f);
  check(
    "Create Thesis is offered only after a fill: the popup inside the ticket's filled-order guard, or the post-trade prompt fed only by fillThesisPrompt(), which refuses anything but a filled order with a fill price",
    popup || prompt
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§H  The profile's Call Outs tab");
{
  const p = read("src/app/(app)/profile/[username]/page.tsx");
  const at = p.indexOf("prisma.callout.findMany(");
  const q = at < 0 ? "" : p.slice(at, at + 900);
  check(
    "thesis rows stay out by their class prefixes only (an external-token call keyed chain:address stays listed)",
    /NOT: \{ OR: THESIS_SUBJECT_PREFIXES\.map\(\(p\) => \(\{ subjectId: \{ startsWith: p \} \}\)\) \}/.test(q) && !/contains: ":"/.test(q)
  );
  check("its read names its columns, so it never depends on the thesis columns", /select: \{/.test(q) && /subjectId: true/.test(q) && !/assetClass/.test(q));
}

// ─────────────────────────────────────────────────────────────────────────
section("§J  The Create menu (founder: callouts retired 2026-12-07; one Create Thesis item and Create Token 2026-12-08)");
{
  const nav = read("src/components/nav/LeftSidebar.tsx");
  const at = nav.indexOf("const CREATE_OPTIONS = [");
  const list = at < 0 ? "" : nav.slice(at, nav.indexOf("] as const;", at));
  check(
    "the menu's items are Create Token and one Create Thesis, nothing else",
    /\{ key: "token", label: "Create Token", icon: Coins \}/.test(list) &&
      /\{ key: "thesisPost", label: "Create Thesis", icon: TrendingUp \}/.test(list) &&
      (list.match(/label:/g) ?? []).length === 2
  );
  check("Create Thesis opens the Create Thesis modal in place", /if \(opt\.key === "thesisPost"\) \{\s*thesis\?\.openThesis\(\);\s*return;\s*\}/.test(nav) && /const thesis = useThesisCompose\(\);/.test(nav));
  check("no Create Thesis Market, Create Callout or Create Coin item in the rail", !/Create Thesis Market|Create Callout|Create Coin/.test(nav));
  const dash = read("src/components/dashboard/DashboardPanels.tsx");
  const tools = dash.slice(dash.indexOf("const TOOLS"), dash.indexOf("export function ToolsPanel"));
  check("the dashboard's creator tools have no Callouts tile and say token", tools.length > 0 && !/title: "Callouts"/.test(tools) && !/create=callout/.test(tools) && /Create a new token/.test(tools) && !/new coin/.test(tools));
  check("the token form is titled Create a new token", /"Create a new token"/.test(read("src/components/launchpad/LaunchCreateInline.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§I  Pure helpers");
{
  check("fmtUsd: grouped dollars, four significant digits under a dollar, — for none", fmtUsd(93190) === "$93,190.00" && fmtUsd(0.5) === "$0.50" && fmtUsd(0.00001234) === "$0.00001234" && fmtUsd(null) === "—" && fmtUsd(Number.NaN) === "—");
  check("fmtSignedUsd: +$, $0.00 unsigned, U+2212 on a loss", fmtSignedUsd(127) === "+$127.00" && fmtSignedUsd(0) === "$0.00" && fmtSignedUsd(-12.4) === `${MINUS}$12.40` && MINUS === "−" && fmtSignedUsd(null) === "—");
  check("leverage is written N× (U+00D7), never a plain x", leverageLabel(3) === "3×" && leverageLabel(null) === null && leverageLabel(0) === null);
  const v = vwap([
    { px: "100", sz: "1" },
    { px: "110", sz: "3" },
  ]);
  check("vwap: the size-weighted average and the notional", !!v && v.entryUsd === 107.5 && v.sizeUsd === 430 && v.size === 4 && vwap([]) === null);
  check(
    "a fill's direction: opens and flips are stances, closes are not",
    stanceFromDir("Open Long") === "LONG" &&
      stanceFromDir("Open Short") === "SHORT" &&
      stanceFromDir("Short > Long") === "LONG" &&
      stanceFromDir("Long > Short") === "SHORT" &&
      stanceFromDir("Close Long") === null &&
      stanceFromDir("Close Short") === null
  );
  const rows = [
    { assetClass: "NFT" as const, ticker: "SPRITES", name: "Sol Sprites" },
    { assetClass: "MEME" as const, ticker: "$SOAP", name: "Soap" },
    { assetClass: "STOCK" as const, ticker: "SOFIx", name: "SoFi Technologies" },
    { assetClass: "PERP" as const, ticker: "SOL-PERP", name: "Solana" },
    { assetClass: "MEME" as const, ticker: "$GRAIN", name: "Grain" },
  ];
  const ranked = rankResults("so", rows).map((r) => r.ticker);
  check("search: best match first, then Perp, Stock, Meme, NFT; no match left out", JSON.stringify(ranked) === JSON.stringify(["SOL-PERP", "SOFIx", "$SOAP", "SPRITES"]));
  const memes = Array.from({ length: 10 }, (_, i) => ({ assetClass: "MEME" as const, ticker: `$E2E${i}`, name: `e2e ${i}` }));
  const mixed = rankResults("e2e", [...memes, { assetClass: "NFT" as const, ticker: "E2EART", name: "e2e art" }]);
  check("one class never fills the list while another class has a match", mixed.length === 8 && mixed.some((r) => r.assetClass === "NFT"));
  check("a name matches at a word start, never mid-word", matchRank("so", { ticker: "MSFTX", name: "Microsoft" }) === -1 && matchRank("spr", { ticker: "VKEYS", name: "Sol Sprites" }) === 3 && matchRank("so", { ticker: "RESOLV", name: "Resolv" }) === 3);
  check(
    "a pasted contract address finds its row (a mint whole, or a stock's address after its chain)",
    matchRank("7mTExxAbCdEfGhsigma", { ticker: "$GRAIN", name: "Grain", key: "7mTExxAbCdEfGhsigma" }) === 0 &&
      matchRank("0xB20000000000000000000078EE7CE2FE4908108C", { ticker: "NVDAc", name: "NVIDIA", key: "base:0xb20000000000000000000078ee7ce2fe4908108c" }) === 0 &&
      matchRank("xyz", { ticker: "$GRAIN", name: "Grain", key: "xyz" }) === -1
  );
  check("a ticker typed part of the way through its suffix still matches", matchRank("sol-pe", { ticker: "SOL-PERP", name: "Solana" }) === 1 && matchRank("sol-perp", { ticker: "SOL-PERP", name: "Solana" }) === 0);
  check("an exact ticker beats a prefix ($ and -PERP ignored)", matchRank("sol", { ticker: "SOL-PERP", name: "Solana" }) === 0 && matchRank("grain", { ticker: "$GRAIN", name: "Grain" }) === 0 && matchRank("nvda", { ticker: "NVDAx", name: "NVIDIA" }) === 1);
  check("a typed target: digits, one point, $ and commas allowed; nothing else", parseUsdInput("$100,000") === 100000 && parseUsdInput("0.5") === 0.5 && parseUsdInput("1e5") === null && parseUsdInput("-3") === null && parseUsdInput("") === null);
  const CHAIN_SLUGS = ["solana", "base", "bsc", "bnb", "ethereum", "hyperevm", "robinhood"];
  check(
    "the four thesis prefixes are exactly what thesisSubjectId writes, and none is a chain slug",
    JSON.stringify([...THESIS_SUBJECT_PREFIXES].sort()) === JSON.stringify(["meme:", "nft:", "perp:", "stock:"]) &&
      CHAIN_SLUGS.every((c) => !THESIS_SUBJECT_PREFIXES.some((p) => `${c}:0xabc`.startsWith(p)))
  );
  check("subject keys are class-prefixed, so no mint reader ever meets one", thesisSubjectId("PERP", "BTC") === "perp:BTC" && thesisSubjectId("MEME", "abc") === "meme:abc" && thesisTradeRef({ venue: "hl-testnet", oid: 7 }) === "hl-testnet:7");
}

// ─────────────────────────────────────────────────────────────────────────
section("§K  The exit condition: what the oracle checks (founder 2026-12-11)");
{
  check(
    "the floors per price source (the resolution spec's decisions 4 and 5): majors 5 minutes, Sigma pool tokens 1 hour, stocks 24 hours; thirty days for all",
    THESIS_MARKET_WINDOW.MAJOR.minSec === 300 && THESIS_MARKET_WINDOW.SIGMA.minSec === 3_600 && THESIS_MARKET_WINDOW.STOCK.minSec === 86_400 &&
      (["MAJOR", "SIGMA", "STOCK"] as const).every((c) => THESIS_MARKET_WINDOW[c].maxSec === 30 * 86_400) && STOCK_EXIT_MIN_DISTANCE === 0.005
  );
  check(
    "one window config, per category, every window inside D1's five minutes to thirty days",
    (["MAJOR", "SIGMA", "STOCK"] as const).every(
      (c) => THESIS_MARKET_WINDOW[c].minSec >= 300 && THESIS_MARKET_WINDOW[c].maxSec <= 30 * 86_400 && THESIS_MARKET_WINDOW[c].minSec < THESIS_MARKET_WINDOW[c].maxSec
    ) && THESIS_MARKET_WINDOW.MAJOR.minSec === 300 && THESIS_MARKET_WINDOW.MAJOR.maxSec === 30 * 86_400
  );
  check(
    "the presets are the boards' 24 h, 7 d and 30 d, each inside every window",
    JSON.stringify(THESIS_EXPIRY_PRESETS.map((p) => [p.key, p.sec])) === JSON.stringify([["24h", 86_400], ["7d", 604_800], ["30d", 2_592_000]]) &&
      (["MAJOR", "SIGMA", "STOCK"] as const).every((c) => presetsFor(c).length === 3)
  );

  const btc = thesisMarketSource({ assetClass: "PERP", key: "BTC", chain: "hyperevm", ticker: "BTC-PERP" });
  check(
    "a perp with a Pyth feed is a MAJOR, carried by its feed id (the perps theses route's own two ids)",
    btc.ok && btc.source.category === "MAJOR" && btc.source.ref === MAJOR_PYTH_FEEDS.BTC && btc.source.pythFeedId === MAJOR_PYTH_FEEDS.BTC && btc.source.label === "BTC" &&
      Object.values(MAJOR_PYTH_FEEDS).every((id) => raw("src/app/api/perps/theses/route.ts").includes(`"${id}"`))
  );
  check(
    "no market on an asset no oracle prices: a perp with no Pyth feed, an NFT, a stock no feed prices",
    !thesisMarketSource({ assetClass: "PERP", key: "ETH", chain: "hyperevm", ticker: "ETH-PERP" }).ok &&
      !thesisMarketSource({ assetClass: "NFT", key: "col_1", chain: "solana", ticker: "VKEYS" }).ok &&
      !thesisMarketSource({ assetClass: "STOCK", key: "base:0xb200000000000000000000C2e324d24d7eEcd1fb", chain: "base", ticker: "AAPLc" }).ok
  );
  const nvdax = thesisMarketSource({ assetClass: "STOCK", key: "solana:Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", chain: "solana", ticker: "NVDAX" });
  const nvdac = thesisMarketSource({ assetClass: "STOCK", key: "base:0xb20000000000000000000078ee7ce2fE4908108C", chain: "base", ticker: "NVDAc" });
  check(
    "NVDAX (Solana) and NVDAc (Base) settle on ONE NVDA feed, carried by the feed's address, never the ticker",
    nvdax.ok && nvdac.ok && nvdax.source.ref === nvdac.source.ref && nvdax.source.ref === "ethereum:0x2c47b8cd75c818969b398911b70c633e280552d4" && nvdax.source.label === "NVDA"
  );
  const chainlink = raw("src/features/max-ai/macro/chainlink.ts");
  check(
    "every stock row is a registry stock token, and its feed is one of Max AI's verified Chainlink equity feeds",
    Object.entries(STOCK_FEEDS_BY_TOKEN).every(([key, row]) => {
      const [chain, address] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
      const at = chainlink.toLowerCase().indexOf(row.feed);
      return stockTokenFor(chain, address) !== null && at > 0 && chainlink.slice(chainlink.lastIndexOf("{", at), at).includes(`chainlink:${row.share}`);
    })
  );
  const sol = thesisMarketSource({ assetClass: "MEME", key: "GrainMint1111111111111111111111111111111", chain: "solana", ticker: "$GRAIN" });
  const rh = thesisMarketSource({ assetClass: "MEME", key: "0xAbCdEf0000000000000000000000000000000001", chain: "robinhood", ticker: "$RH" });
  check(
    "a Sigma launch is SIGMA, carried by its mint or its lowercased contract address",
    sol.ok && sol.source.ref === "solana:GrainMint1111111111111111111111111111111" && sol.source.label === "$GRAIN" &&
      rh.ok && rh.source.ref === "robinhood:0xabcdef0000000000000000000000000000000001"
  );

  check(
    "a typed level is normalized, never rounded",
    normalizeLevel("$105,000") === "105000" && normalizeLevel("0.000012") === "0.000012" && normalizeLevel("105000.50") === "105000.5" &&
      normalizeLevel("1e5") === null && normalizeLevel("-3") === null && normalizeLevel("") === null
  );
  check(
    "a level is a positive price under its cap, with its category's decimals (six for majors and stocks, twelve for Sigma tokens)",
    levelProblem("0", "MAJOR") === "LEVEL_NOT_POSITIVE" && levelProblem("100000000", "MAJOR") === "LEVEL_TOO_LARGE" &&
      levelProblem("1.1234567", "STOCK") === "LEVEL_TOO_PRECISE" && levelProblem("105000.123456", "MAJOR") === null &&
      levelProblem("0.000005612345", "SIGMA") === null && levelProblem("0.0000056123456", "SIGMA") === "LEVEL_TOO_PRECISE" && levelProblem(null, "SIGMA") === "LEVEL_FORMAT"
  );
  check(
    "a level ten thousand times off the server's price is a slip (a market cap typed for a price); with no price there is no such check",
    levelBandProblem("6000", 0.0000056) === "LEVEL_FAR_FROM_PRICE" && levelBandProblem("0.00005", 0.0000056) === null && levelBandProblem("6000", null) === null
  );

  const now = Date.UTC(2026, 11, 11, 10, 0, 30);
  check(
    "a preset is dated by the server's clock and floored to the minute; a custom time is parsed, and nonsense is none",
    deadlineFor({ preset: "24h" }, now) === Date.UTC(2026, 11, 12, 10, 0) && deadlineFor({ preset: "30d" }, now) === Date.UTC(2027, 0, 10, 10, 0) &&
      deadlineFor({ at: "2026-12-18T14:00:59.000Z" }, now) === Date.UTC(2026, 11, 18, 14, 0) && deadlineFor({ at: "soon" }, now) === null
  );
  check(
    "the window: five minutes is the floor, thirty days the ceiling, and the 30 d preset always fits",
    windowProblem(now + 4 * 60_000, now, "MAJOR") === "DEADLINE_TOO_SOON" && windowProblem(now + 5 * 60_000, now, "MAJOR") === null &&
      windowProblem(now + 30 * 86_400_000 + 60_000, now, "STOCK") === "DEADLINE_TOO_FAR" && windowProblem(deadlineFor({ preset: "30d" }, now)!, now, "SIGMA") === null
  );
  check(
    "the headline is generated from the condition: the level exact, the deadline in UTC",
    thesisMarketHeadline({ label: "NVDA", direction: "ABOVE", level: "200", deadlineMs: Date.UTC(2026, 11, 18, 14, 0) }) === "NVDA above $200 by Dec 18, 2026, 14:00 UTC" &&
      thesisMarketHeadline({ label: "$GRAIN", direction: "BELOW", level: "0.000005612345", deadlineMs: Date.UTC(2027, 0, 2, 9, 5) }) === "$GRAIN below $0.000005612345 by Jan 2, 2027, 09:05 UTC" &&
      fmtLevelUsd("105000.5") === "$105,000.50" && fmtLevelUsd("1234567") === "$1,234,567"
  );

  const t0 = Date.UTC(2026, 11, 11, 15, 0, 30); // Fri 10:00:30 New York
  const t1 = Date.UTC(2026, 11, 10, 15, 0, 30); // Thu 10:00:30 New York
  check(
    "a floor is met on the minute grid: the 24h preset meets a 24-hour floor; a Sigma market shorter than an hour is refused, a major's 5 minutes is not",
    windowProblem(deadlineFor({ preset: "24h" }, t1, "STOCK")!, t1, "STOCK") === null && deadlineFor({ preset: "24h" }, t1, "STOCK") === Date.UTC(2026, 11, 11, 15, 0) &&
      windowProblem(t0 + 30 * 60_000, t0, "SIGMA") === "DEADLINE_TOO_SOON" && windowProblem(t0 + 61 * 60_000, t0, "SIGMA") === null &&
      windowProblem(t0 + 5 * 60_000, t0, "MAJOR") === null && windowProblem(t0 + 23 * 3_600_000, t0, "STOCK") === "DEADLINE_TOO_SOON"
  );
  const friEve = Date.UTC(2026, 11, 12, 1, 30); // Fri 2026-12-11 20:30 New York
  check(
    "a stock preset lands inside the US session: the next open's 09:45 New York, past a half day's 13:00 close and Christmas, or back to the last session minute when the next would pass thirty days",
    deadlineFor({ preset: "24h" }, friEve, "STOCK") === Date.UTC(2026, 11, 14, 14, 45) &&
      deadlineFor({ preset: "24h" }, Date.UTC(2026, 11, 23, 15, 0), "STOCK") === Date.UTC(2026, 11, 24, 15, 0) &&
      deadlineFor({ preset: "24h" }, Date.UTC(2026, 11, 23, 19, 0), "STOCK") === Date.UTC(2026, 11, 28, 14, 45) &&
      deadlineFor({ preset: "30d" }, friEve, "STOCK") === Date.UTC(2027, 0, 8, 20, 59) &&
      deadlineFor({ preset: "24h" }, friEve, "MAJOR") === Date.UTC(2026, 11, 13, 1, 30)
  );
  check(
    "the session: 15 minutes after the open to the close, New York time, weekdays off NYSE's holidays, 13:00 on its half days, daylight saving by the zone; a custom stock time outside it is refused; past the calendar's last day, refused",
    inStockSession(Date.UTC(2026, 11, 14, 14, 44)) === false && inStockSession(Date.UTC(2026, 11, 14, 14, 45)) &&
      inStockSession(Date.UTC(2026, 11, 14, 20, 59)) && inStockSession(Date.UTC(2026, 11, 14, 21, 0)) === false &&
      inStockSession(Date.UTC(2027, 2, 15, 13, 45)) && inStockSession(Date.UTC(2027, 2, 15, 13, 44)) === false &&
      sessionMinutes("2026-12-25") === null && sessionMinutes("2026-12-24")?.end === 13 * 60 && sessionMinutes("2026-12-26") === null &&
      sessionMinutes("2027-01-01") === null && sessionMinutes("2027-01-04")?.start === 9 * 60 + 45 && sessionMinutes("2028-01-03") === null &&
      NYSE_CALENDAR_LAST_DAY === "2027-12-31" &&
      windowProblem(Date.UTC(2026, 11, 19, 15, 0), t0, "STOCK") === "DEADLINE_OUTSIDE_SESSION" &&
      windowProblem(Date.UTC(2026, 11, 14, 15, 0), t0, "STOCK") === null
  );
  check(
    "a stock exit price sits at least 0.5% from the feed's last round, and no round is no stock market",
    stockExitProblem("200", 199.5) === "EXIT_TOO_CLOSE" && stockExitProblem("201", 200) === null && stockExitProblem("199", 200) === null &&
      stockExitProblem("199.5", 200) === "EXIT_TOO_CLOSE" && stockExitProblem("201", null) === "STOCK_PRICE_UNAVAILABLE"
  );

  const input = (o: Partial<ThesisMarketInput> = {}): ThesisMarketInput => ({
    exitUsd: "105000",
    expiry: { preset: "7d" },
    seedUsd: "1000",
    source: { category: "MAJOR", ref: MAJOR_PYTH_FEEDS.BTC },
    ...o,
  });
  const run = (
    o: Partial<ThesisMarketInput> = {},
    priceUsd: number | null = 95_000,
    source = btc,
    stance: "LONG" | "SHORT" = "LONG"
  ): ExitConditionResult => checkExitCondition({ input: input(o), stance, source, nowMs: now, priceUsd });
  const code = (r: ExitConditionResult) => (r.ok ? "OK" : r.code);
  const ok = run();
  const short = run({}, 95_000, btc, "SHORT");
  check(
    "a whole market passes as the stored shape: the side is the direction (Long/Bullish → GTE, Short/Bearish → LTE), the exact exit price, the window, the seed, the headline",
    ok.ok && ok.condition.comparator === "GTE" && ok.condition.direction === "ABOVE" && ok.condition.level === "105000" &&
      ok.condition.windowSec === 7 * 86_400 - 30 && ok.condition.seedUsd === "1000" && ok.condition.stance === "LONG" &&
      ok.condition.headline === "BTC above $105,000 by Dec 18, 2026, 10:00 UTC" &&
      short.ok && short.condition.comparator === "LTE" && short.condition.headline === "BTC below $105,000 by Dec 18, 2026, 10:00 UTC" &&
      directionForStance("LONG") === "ABOVE" && directionForStance("SHORT") === "BELOW"
  );
  check(
    "the seed: an amount the author chooses, at least $100, the $1,000 example, dollars and cents, a slip guard at the top; the market opens at 50/50",
    THESIS_SEED_MIN_USD === 100 && THESIS_SEED_SUGGESTED_USD === 1_000 && THESIS_SEED_MAX_USD === 1_000_000 && THESIS_MARKET_OPENING_YES === 0.5 &&
      seedProblem("100") === null && seedProblem("1000.5") === null && seedProblem("99.99") === "SEED_TOO_SMALL" &&
      seedProblem("100.001") === "SEED_TOO_PRECISE" && seedProblem("1000001") === "SEED_TOO_LARGE" && seedProblem(null) === "SEED_FORMAT" &&
      code(run({ seedUsd: "50" })) === "SEED_TOO_SMALL" && code(run({ seedUsd: "" })) === "SEED_FORMAT"
  );
  check(
    "each way a condition can fail answers its own code",
    code(run({}, null, thesisMarketSource({ assetClass: "NFT", key: "col_1", chain: "solana", ticker: "VKEYS" }))) === "NO_PRICE_SOURCE" &&
      code(run({ source: { category: "MAJOR", ref: MAJOR_PYTH_FEEDS.SOL } })) === "PRICE_SOURCE_MISMATCH" &&
      code(run({ source: { category: "STOCK", ref: MAJOR_PYTH_FEEDS.BTC } })) === "PRICE_SOURCE_MISMATCH" &&
      code(run({}, 95_000, btc, "SIDEWAYS" as never)) === "SIDE_REQUIRED" &&
      code(run({ exitUsd: "about 100k" })) === "LEVEL_FORMAT" &&
      code(run({ exitUsd: "0" })) === "LEVEL_NOT_POSITIVE" &&
      code(run({ exitUsd: "105000.1234567" })) === "LEVEL_TOO_PRECISE" &&
      code(run({ exitUsd: "100000001" })) === "LEVEL_TOO_LARGE" &&
      code(run({}, 1)) === "LEVEL_FAR_FROM_PRICE" &&
      code(run({ expiry: { at: new Date(now + 60_000).toISOString() } })) === "DEADLINE_TOO_SOON" &&
      code(run({ expiry: { at: new Date(now + 31 * 86_400_000).toISOString() } })) === "DEADLINE_TOO_FAR" &&
      code(run({ expiry: { at: "next week" } })) === "DEADLINE_REQUIRED"
  );
  const grain = checkExitCondition({
    input: input({ exitUsd: "0.000005612345", source: { category: "SIGMA", ref: "solana:GrainMint1111111111111111111111111111111" } }),
    stance: "SHORT",
    source: sol,
    nowMs: now,
    priceUsd: 0.0000056,
  });
  check("a Sigma token's exit price keeps its twelve decimals", grain.ok && grain.condition.level === "0.000005612345" && grain.condition.source.category === "SIGMA");
  const nvdaRun = (exitUsd: string, lastRoundUsd: number | null, expiry: ThesisMarketInput["expiry"] = { preset: "7d" }) =>
    checkExitCondition({
      input: input({ exitUsd, expiry, source: { category: "STOCK", ref: "ethereum:0x2c47b8cd75c818969b398911b70c633e280552d4" } }),
      stance: "LONG",
      source: nvdax,
      nowMs: friEve,
      priceUsd: lastRoundUsd,
      lastRoundUsd,
    });
  const nvdaOk = nvdaRun("200", 180);
  check(
    "a stock market: the feed's last round is required and the exit price 0.5% away from it; its preset deadline lands in the session; a custom time outside it is refused",
    code(nvdaRun("200", null)) === "STOCK_PRICE_UNAVAILABLE" && code(nvdaRun("180.5", 180)) === "EXIT_TOO_CLOSE" &&
      nvdaOk.ok && nvdaOk.condition.deadlineMs === Date.UTC(2026, 11, 21, 14, 45) &&
      code(nvdaRun("200", 180, { at: new Date(Date.UTC(2026, 11, 20, 18, 0)).toISOString() })) === "DEADLINE_OUTSIDE_SESSION"
  );
  const fiveMin = run({ expiry: { at: new Date(Date.UTC(2026, 11, 11, 10, 6)).toISOString() } });
  check(
    "betting stops the window over ten before the deadline, at least 60 s and at most an hour: 60 s on a 5-minute market (the accepted default), an hour on a 7-day one; the condition carries it",
    THESIS_BETTING_CLOSE.windowDivisor === 10 && THESIS_BETTING_CLOSE.minSec === 60 && THESIS_BETTING_CLOSE.maxSec === 3_600 &&
      bettingCloseLeadSec(300) === 60 && bettingCloseLeadSec(900) === 90 && bettingCloseLeadSec(3_600) === 360 &&
      bettingCloseLeadSec(86_400) === 3_600 && bettingCloseLeadSec(30 * 86_400) === 3_600 &&
      fiveMin.ok && fiveMin.condition.closesAtMs === Date.UTC(2026, 11, 11, 10, 5) &&
      ok.ok && ok.condition.closesAtMs === ok.condition.deadlineMs - 3_600_000
  );
  check(
    "the side's words: Long / Short with leverage, Bullish / Bearish without",
    stanceWord("LONG", true) === "Long" && stanceWord("SHORT", true) === "Short" && stanceWord("LONG", false) === "Bullish" && stanceWord("SHORT", false) === "Bearish"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§L  The market row, and its SQL (additive only)");
{
  const file = raw("prisma/sql/2026-12-11-thesis-market-exit-condition.sql");
  const sql = file
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  check("the file exists", file.length > 0);
  check(
    "no DROP, TRUNCATE, DELETE FROM, UPDATE … SET, RENAME, ALTER COLUMN, CHECK or CASCADE",
    !/\bDROP\b/i.test(sql) &&
      !/\bTRUNCATE\b/i.test(sql) &&
      !/\bDELETE\s+FROM\b/i.test(sql) &&
      !/\bUPDATE\s+"?\w+"?\s+SET\b/i.test(sql) &&
      !/\bRENAME\b/i.test(sql) &&
      !/\bALTER\s+COLUMN\b/i.test(sql) &&
      !/\bCHECK\s*\(/i.test(sql) &&
      !/CASCADE/i.test(sql)
  );
  check(
    "six nullable ADD COLUMNs on PredictionMarket, every one IF NOT EXISTS",
    (sql.match(/ADD COLUMN/g) ?? []).length === 6 &&
      (sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []).length === 6 &&
      !/NOT NULL/i.test(sql) &&
      /ALTER TABLE "PredictionMarket"/.test(sql) &&
      /"thesisId" TEXT,/.test(sql) &&
      /"priceSource" TEXT,/.test(sql) &&
      /"priceSourceRef" TEXT,/.test(sql) &&
      /"exitLevelUsd" DECIMAL\(20,12\),/.test(sql) &&
      /"authorSeedUsdc" DECIMAL\(20,6\),/.test(sql) &&
      /"moneyMode" TEXT;/.test(sql)
  );
  check(
    "one market per thesis (a unique index, IF NOT EXISTS) and a guarded link to the thesis that never deletes a market (ON DELETE SET NULL)",
    (sql.match(/CREATE (UNIQUE )?INDEX/g) ?? []).length === 1 &&
      /CREATE UNIQUE INDEX IF NOT EXISTS "PredictionMarket_thesisId_key" ON "PredictionMarket"\("thesisId"\)/.test(sql) &&
      /IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'PredictionMarket_thesisId_fkey'\)/.test(sql) &&
      /FOREIGN KEY \("thesisId"\) REFERENCES "Callout"\("id"\) ON DELETE SET NULL/.test(sql)
  );
  check(
    "the Prisma model change is written out in the file, for when schema.prisma takes it",
    /thesisId\s+String\?\s+@unique/.test(file) && /exitLevelUsd\s+Decimal\?\s+@db\.Decimal\(20, 12\)/.test(file) &&
      /authorSeedUsdc\s+Decimal\?\s+@db\.Decimal\(20, 6\)/.test(file) && /moneyMode\s+String\?/.test(file) &&
      /market PredictionMarket\? @relation\("CalloutMarket"\)/.test(file)
  );
  const w = read("src/lib/thesis/market.ts");
  check(
    "the row: OPEN, PARIMUTUEL, USDC, AUTOMATED, no escrow yet, the headline its question, the thesis's subject key its tokenMint",
    /import "server-only"/.test(raw("src/lib/thesis/market.ts")) &&
      /status: "OPEN",/.test(w) &&
      /engine: "PARIMUTUEL",/.test(w) &&
      /currency: "USDC",/.test(w) &&
      /oracleSource: "AUTOMATED",/.test(w) &&
      !/escrowAddress/.test(w) &&
      /question: c\.headline,/.test(w) &&
      /tokenMint: args\.subjectId,/.test(w)
  );
  check(
    "the condition in the columns that exist: comparator, the deadline as resolvesAt, betting's close as closesAt, a major's feed, thresholdUsd only when the level fits its six decimals",
    /comparator: c\.comparator,/.test(w) &&
      /resolvesAt: deadline,/.test(w) &&
      /closesAt: new Date\(c\.closesAtMs\),/.test(w) &&
      /pythFeedId: c\.source\.pythFeedId,/.test(w) &&
      /thresholdUsd: fitsThreshold \? new Prisma\.Decimal\(c\.level\) : null,/.test(w) &&
      /const THRESHOLD_DECIMALS = 6;/.test(w)
  );
  check(
    "…and in the six new ones, by one raw UPDATE inside the same transaction; the market opens at 50/50",
    /tx\.\$executeRaw`UPDATE "PredictionMarket"/.test(w) &&
      /"thesisId" = \$\{args\.thesisId\}/.test(w) &&
      /"priceSource" = \$\{c\.source\.category\}/.test(w) &&
      /"priceSourceRef" = \$\{c\.source\.ref\}/.test(w) &&
      /"exitLevelUsd" = \$\{c\.level\}::numeric,/.test(w) &&
      /"authorSeedUsdc" = \$\{c\.seedUsd\}::numeric,/.test(w) &&
      /"moneyMode" = \$\{args\.moneyMode\}/.test(w) &&
      /currentPrice: new Prisma\.Decimal\(THESIS_MARKET_OPENING_YES\)/.test(w) &&
      /currentPrice: new Prisma\.Decimal\(1 - THESIS_MARKET_OPENING_YES\)/.test(w)
  );
  check(
    "nothing can trade it before its escrow: the thesis boards read engine AMM, the site-wide feed and the paper resolve cron skip a tokenMint, the paper bet refuses PARIMUTUEL",
    /engine: "AMM",\s*escrowAddress: null,/.test(read("src/lib/predictions/getOpenMarkets.ts")) &&
      /where: \{ status: "OPEN", engine: "AMM", escrowAddress: null, tokenMint: \{ not: null \} \}/.test(read("src/lib/feed/scoring.ts")) &&
      /where: \{ status: "OPEN", tokenMint: null, \.\.\.stillOpen\(new Date\(\)\) \}/.test(read("src/lib/predictions/getOpenMarkets.ts")) &&
      /tokenMint: null,/.test(read("src/app/api/predictions/cron/resolve/route.ts")) &&
      /if \(market\.escrowAddress !== null \|\| market\.engine === "PARIMUTUEL"\)/.test(read("src/lib/prediction-markets/paperBet.ts"))
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§M  The post-trade prompt (founder 2026-12-11): one entry point, routed by source");
{
  const perp = sanitizeTradePrefill({
    source: "perp",
    asset: { assetClass: "PERP", key: "BTC" },
    entryUsd: 95_000,
    sizeUsd: 1_250,
    side: "LONG",
    leverage: 3,
    takeProfitUsd: 105_000,
    stopLossUsd: 90_000,
    trade: { venue: "hl-testnet", oid: 7 },
  });
  const slOnly = sanitizeTradePrefill({
    source: "perp",
    asset: { assetClass: "PERP", key: "SOL" },
    side: "SHORT",
    stopLossUsd: 210,
    trade: { venue: "hl-testnet", oid: 8 },
  });
  check(
    "a perp prefill keeps its side, leverage, take-profit and stop-loss; the exit price is the take-profit, else the stop-loss",
    perp?.source === "perp" && perp.side === "LONG" && perp.leverage === 3 && exitFromPrefill(perp) === 105_000 &&
      slOnly != null && exitFromPrefill(slOnly) === 210
  );
  check(
    "routed by source, never guessed from the asset: each source takes one asset class and one trade reference, anything else is dropped",
    sanitizeTradePrefill({ source: "spot", asset: { assetClass: "MEME", key: "Mint1" }, trade: { chain: "solana", signature: "Sig1" } })?.source === "spot" &&
      sanitizeTradePrefill({ source: "stock", asset: { assetClass: "STOCK", key: "solana:Xs1" }, trade: { intentId: "int_1" } })?.source === "stock" &&
      sanitizeTradePrefill({ source: "spot", asset: { assetClass: "PERP", key: "BTC" }, trade: { chain: "solana", signature: "Sig1" } }) === null &&
      sanitizeTradePrefill({ source: "perp", asset: { assetClass: "PERP", key: "BTC" }, trade: { venue: "hl-testnet", oid: 7 } }) === null &&
      sanitizeTradePrefill({ source: "stock", asset: { assetClass: "STOCK", key: "solana:Xs1" }, trade: { chain: "solana", signature: "S" } }) === null &&
      sanitizeTradePrefill({ source: "nft", asset: { assetClass: "NFT", key: "c" }, trade: {} }) === null &&
      THESIS_PROMPT_EVENT === "sigma:thesis-prompt"
  );
  const host = read("src/components/thesis/ThesisPromptHost.tsx");
  check(
    "the prompt: one host owns the event, a phone gets it at the top and a desktop in the corner, it fades after about six seconds unless held, a click opens Create Thesis pre-filled",
    /const PROMPT_MS = 6_000;/.test(host) &&
      /window\.addEventListener\(THESIS_PROMPT_EVENT, onPrompt\)/.test(host) &&
      /sanitizeTradePrefill\(/.test(host) &&
      /fixed inset-x-3 top-3 z-\[295\]/.test(host) &&
      /pointer-events-none fixed inset-0 z-\[300\]/.test(read("src/components/rewards/DiamondRewards.tsx")) &&
      /sm:right-4 sm:top-\[72px\]/.test(host) &&
      /if \(!held\.current\) dismiss\(\);/.test(host) &&
      /<CreateThesisModal fill=\{null\} prefill=\{modal\.prefill\} onClose=/.test(host) &&
      /createPortal\(/.test(host)
  );
  check(
    "a spot or stock prompt shows the server's own figures (GET /api/theses/trade), asked again while pending; a trade that is not the user's is dropped",
    /\/api\/theses\/trade\?\$\{qs\}/.test(host) && /if \(res\.status === 401 \|\| res\.status === 404\) return \{ kind: "gone" \};/.test(host) && /if \(!r\.pending\) return;/.test(host)
  );
  check(
    "mounted once, inside the shell's providers (the rail), never in a file another branch owns",
    /<ThesisPromptHost \/>/.test(read("src/components/nav/LeftSidebar.tsx")) &&
      !/ThesisPromptHost/.test(read("src/components/nav/AppShell.tsx") + read("src/app/(app)/layout.tsx") + read("src/components/thesis/ThesisComposeContext.tsx"))
  );
  // A fill's diamond burst waits while a Create Thesis is open. The compose
  // context sees only its own modal; for one another host mounts, it offers
  // holdOpen (the diamonds branch). Once it does, this host must hold it while
  // its modal is open, or the burst plays under that modal and nothing else
  // goes red. Until the context offers it, there is nothing to pin.
  const composeContext = read("src/components/thesis/ThesisComposeContext.tsx");
  check(
    "once the compose context offers holdOpen, the prompt's own Create Thesis holds it while open, so a fill's diamond burst waits for it",
    !/\bholdOpen\b/.test(composeContext) ||
      (/const thesis = useThesisCompose\(\);/.test(host) &&
        /const modalOpen = modal != null;/.test(host) &&
        /useEffect\(\(\) => \{\s*if \(!modalOpen\) return;\s*return thesis\?\.holdOpen\(\);\s*\}, \[modalOpen, thesis\]\);/.test(host))
  );
  const trade = read("src/lib/solana/useTokenTrade.ts");
  check(
    "every meme and DEX buy offers it once filled, by its signature only; a presale contribution offers none",
    /if \(opts\?\.minTokensOut !== undefined \|\| !res\.signature\) return;/.test(trade) &&
      /source: "spot",/.test(trade) &&
      /trade: \{ chain: "solana", signature: res\.signature \}/.test(trade) &&
      (trade.match(/promptBuy\((swapped|bought)\);/g) ?? []).length === 2 &&
      !/entryUsd|sizeUsd/.test(trade)
  );
  const stock = read("src/lib/stocks/useStockBuy.ts");
  check(
    "every stock buy offers it once filled, by its intent only, on the trigger's fill and on a late one",
    /source: "stock",/.test(stock) &&
      /trade: \{ intentId \}/.test(stock) &&
      /if \(final\?\.phase === "filled"\) \{\s*announceFill\(\);\s*promptStockThesis\(stock, intentId, amountUsd\);/.test(stock) &&
      (stock.match(/watchLate\(intentId, stock\.symbol, opts\?\.onLate, \(\) => promptStockThesis\(stock, intentId, amountUsd\)\);/g) ?? []).length === 2 &&
      /if \(late\.phase === "filled"\) onFilled\?\.\(\);/.test(stock)
  );
  const sr = read("src/lib/thesis/stockRound.ts");
  check(
    "a stock market's last round is read on the server, only from a feed in the Max AI table, by a keyless eth_call",
    /import "server-only"/.test(raw("src/lib/thesis/stockRound.ts")) &&
      /const feed = FEEDS\.find\(\(f\) => f\.address\.toLowerCase\(\) === address\);/.test(sr) &&
      /if \(!feed\) return null;/.test(sr) &&
      /method: "eth_call", params: \[\{ to: feed\.address, data: SEL_LATEST \}, "latest"\]/.test(sr)
  );
  const te = read("src/lib/thesis/tradeEntry.ts");
  const tr = read("src/app/api/theses/trade/route.ts");
  check(
    "the server's read: the user's own indexed buy by signature and wallets, the user's own intent by id, never a client figure",
    /import "server-only"/.test(raw("src/lib/thesis/tradeEntry.ts")) &&
      /where: \{ txHash: signature, mint, side: "BUY", traderAddress: \{ in: wallets \} \}/.test(te) &&
      /where: \{ txSig: signature, mint, solToToken: true, traderAddress: \{ in: wallets \} \}/.test(te) &&
      /where: \{ id: intentId, userId \}/.test(te) &&
      /const LAUNCH_TOKEN_DECIMALS = 6; \/\/ mirrors sigma-launchpad::TOKEN_DECIMALS/.test(raw("src/lib/thesis/tradeEntry.ts")) &&
      /await requireUser\(\)/.test(tr) &&
      /readSpotBuy\(user\.id, mint, signature\)/.test(tr) &&
      !/req\.json\(/.test(tr)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§N  Real money or play money (founder 2026-12-11: majors display-only until the Pyth plan is active)");
{
  check(
    "one config: majors take real money only with the Pyth plan, Sigma pool tokens are play money, stocks are real",
    THESIS_MARKET_MONEY.MAJOR === "WITH_PYTH_PLAN" && THESIS_MARKET_MONEY.SIGMA === "PLAY" && THESIS_MARKET_MONEY.STOCK === "REAL" &&
      moneyModeFor("MAJOR", false) === "PLAY" && moneyModeFor("MAJOR", true) === "REAL" &&
      moneyModeFor("SIGMA", false) === "PLAY" && moneyModeFor("SIGMA", true) === "PLAY" &&
      moneyModeFor("STOCK", false) === "REAL" && moneyModeFor("STOCK", true) === "REAL"
  );
  const mm = read("src/lib/thesis/moneyMode.ts");
  check(
    "the switch is the key's presence: PYTH_API_KEY, read on the server only and never handed out",
    /import "server-only"/.test(raw("src/lib/thesis/moneyMode.ts")) &&
      /return \(process\.env\.PYTH_API_KEY \?\? ""\)\.trim\(\) !== "";/.test(mm) &&
      (mm.match(/process\.env\./g) ?? []).length === 1 &&
      !/NEXT_PUBLIC_/.test(mm)
  );
  const route = read("src/app/api/theses/route.ts");
  const schemas = route.slice(route.indexOf("const Market = z"), route.indexOf("export async function POST"));
  check(
    "the create route decides the mode (the body has no such field) and the row records it",
    schemas.length > 0 && !/moneyMode/.test(schemas) &&
      /moneyMode: thesisMoneyMode\(condition\.source\.category\),/.test(route) &&
      /"moneyMode" = \$\{args\.moneyMode\}/.test(read("src/lib/thesis/market.ts"))
  );
  const modesRoute = read("src/app/api/theses/market-modes/route.ts");
  check(
    "GET /api/theses/market-modes answers the modes and nothing else",
    /NextResponse\.json\(\{ modes: thesisMoneyModes\(\) \}/.test(modesRoute) && !/process\.env/.test(modesRoute)
  );
  const modal = read("src/components/thesis/CreateThesisModal.tsx");
  check(
    "Create Thesis labels a play-money market beside its asset, and assumes no Pyth plan until the server answers",
    /fetch\("\/api\/theses\/market-modes"/.test(modal) &&
      /moneyModes\?\.\[priced\.category\] \?\? moneyModeFor\(priced\.category, false\)/.test(modal) &&
      /\{moneyMode === "PLAY" && \([\s\S]{0,200}>Play money<\/span>/.test(modal) &&
      !/PYTH_API_KEY/.test(modal)
  );
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
