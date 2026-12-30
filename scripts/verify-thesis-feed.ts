// verify-thesis-feed: pins the thesis build that put the accepted designs on
// beta (founder 2026-12-07: designs 3, 8 and 9 of the thesis review).
//
//   §A  the SQL file is additive only, and schema.prisma matches it
//   §B  POST /api/theses: auth, the post bucket, no reward at posting (R2),
//       nothing priced from the client
//   §C  the feed shaper attaches a thesis without ever risking the feed
//   §D  PostCard draws the row and moves ◆ into the 📣 slot on thesis posts only
//   §E  the row's pieces: square art, "x10 LONG" / "BULLISH", the money sign
//       blue until a market is live and then green, and not a control
//   §F  Create Thesis (design 3): one search, no default stance, posts to /api/theses
//   §G  the perps ticket: still one caller of testnet.place; the popup only after a fill
//   §H  the profile's Call Outs tab never meets a thesis row
//   §I  the pure helpers (formats, the fill's average and direction, search order)
//   §J  the Create menu: Create Token and one Create Thesis (the modal), no callout item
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
  stanceLabel,
  vwap,
} from "../src/lib/thesis/math";
import { THESIS_FEE_PCT, THESIS_FEE_ROW, feeLegs, feeOf, thesisShares } from "../src/lib/thesis/fee";
import { THESIS_SUBJECT_PREFIXES, thesisSubjectId, thesisTradeRef } from "../src/lib/thesis/types";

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
  const body = r.slice(r.indexOf("const Body = z.object("), r.indexOf("function fail("));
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
  const assets = read("src/lib/thesis/assets.ts");
  check(
    "the resolver reads Sigma's own rows; a stock's entry is the price per share the app quotes (founder 2026-12-24), an NFT's is null, never a guess",
    /import "server-only"/.test(raw("src/lib/thesis/assets.ts")) &&
      /status: \{ in: \["LIVE", "GRADUATED"\] \}/.test(assets) &&
      /ROBINHOOD_NETWORK_FILTER\.OR/.test(assets) &&
      /entryUsd: num\(marks\.get\(stockMarkKey\(stock\.chain, stock\.address\)\)\?\.priceUsd\),/.test(assets) &&
      (assets.match(/entryUsd: null,/g) ?? []).length === 1 &&
      !/: 0,/.test(assets.replace(/calledAtMarketCapUsd[^\n]*/g, ""))
  );
  const markets = read("src/app/api/launchpad/[mint]/thesis-markets/route.ts");
  const page = read("src/components/token/phone/PhoneTokenPage.tsx");
  check(
    "a thesis, and a market on it, can be about any token on the board, on all six chains, and not only a Sigma launch or a stock (founder 2026-12-24: \"You can put a thesis market on any trade or any token on any chain we service\")",
    /if \(stockTokenFor\(chain, address\)\) return resolveThesisAsset\("STOCK", k\);/.test(assets) &&
      /prisma\.marketToken\.findFirst\(\{\s*where: \{\s*\.\.\.\(chain \? \{ chain \} : \{\}\),/.test(assets) &&
      /subjectId: thesisSubjectId\(assetClass, `\$\{listed\.chain\}:\$\{listed\.tokenAddress\}`\),/.test(assets) &&
      /`meme:\$\{chain\}:\$\{a\}`/.test(read("src/lib/thesis/byToken.ts")) &&
      /if \(token\.kind === "outside"\)/.test(page) &&
      /key: `\$\{token\.chain\}:\$\{token\.address\}`/.test(page) &&
      (markets.match(/const mint = filedUnder\(safeDecodeURIComponent\(raw\)\);/g) ?? []).length === 2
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
    "Exit is where the author really got out, from their own fills and only with their positions in hand (founder 2026-12-24)",
    /else if \(positions\.has\(r\.userId\)\) \{\s*const end = perpExit\(fills\.get\(r\.userId\) \?\? \[\], \{ coin, stance, since: r\.createdAt\.getTime\(\) \}\);/.test(shape) &&
      /let exitUsd: number \| null = null;/.test(shape) &&
      /exitUsd = end\.exitUsd;/.test(shape)
  );
  check(
    "the money sign is green only once somebody has seeded a market on that very thesis",
    /market: markets\.has\(r\.id\) \? "live" : "none",/.test(shape) && /liveThesisMarkets\(rows\)\.catch\(\(\) => new Map\(\)\)/.test(shape)
  );
  const seed = read("src/app/api/launchpad/[mint]/thesis-markets/route.ts");
  check(
    "a market seeded on a thesis names it, the thesis must be about that token, and a thesis has one open market at most",
    /thesisMarketMint\(thesis\.subjectId\) !== mint/.test(seed) &&
      /on = \{ thesis: thesis\.id, targetUsd \};/.test(seed) &&
      /description: \{ startsWith: thesisMarketNote\(on\.thesis\) \}/.test(seed) &&
      /if \(already\) throw new ThesisHasMarket\(already\.id\);/.test(seed) &&
      /description: on \? thesisMarketNote\(on\.thesis, on\.targetUsd\) : null,/.test(seed)
  );
  const drawer = read("src/components/token/phone/SeedMarket.tsx");
  const after = read("src/components/token/phone/ThesisDrawer.tsx");
  check(
    "every open market has a target and shows it (founder 2026-12-24: \"Users have to see the target market cap so they understand when the market concludes\"): the thesis's own, else its seeder's; without one the route refuses and neither drawer seeds; the feed's card and the token page's both read the market's",
    /const targetUsd = Number\(thesis\.targetPriceUsd\) \|\| body\.targetUsd;\s*if \(!targetUsd\) \{\s*return NextResponse\.json\(\{ error: "TARGET_NEEDED" \}, \{ status: 400 \}\);/.test(seed) &&
      /const ready = draft\.ok && !busy && wants === null;/.test(drawer) &&
      /!thesis\.marketMint \|\| targetUsd === null\) return false;/.test(drawer) &&
      /!marketMint \|\| targetUsd === null\) return false;/.test(after) &&
      /targetUsd: markets\.get\(r\.id\)\?\.targetUsd \?\? num\(r\.targetPriceUsd\),/.test(shape) &&
      /const goal = t\.market\?\.targetUsd \?\? t\.targetUsd;/.test(read("src/lib/thesis/tokenTheses.ts")) &&
      /const way = stance === "SHORT" \? "below" : "above";/.test(read("src/components/token/phone/marketQuestion.ts"))
  );
  const send = read("src/components/token/phone/sendThesis.ts");
  const tabs = read("src/components/token/phone/TokenTabs.tsx");
  const charts = ["src/components/token/phone/PhoneTokenPage.tsx", "src/features/perps/phone/PhonePerpPage.tsx", "src/components/diamonds/phone/FloorPage.tsx"].map(read);
  check(
    "a market can be opened from every chart, by the money sign beside the back arrow (founder 2026-12-24; its place since 2026-12-29, when it and the orders' alarm clock changed places), and every market stands on a thesis: with none written, its question is posted as one, by whoever opens it",
    /aria-label="Post a thesis market" onClick=\{onOpen\}>/.test(read("src/components/token/phone/MarketSign.tsx")) &&
      charts.every((c) => /aria-label="Back" onClick=\{onClose\}>[\s\S]{0,120}?<\/button>\s*<OpenMarket onOpen=\{tokenTabs\.openMarket\} \/>/.test(c)) &&
      charts.every((c) => /clock: (?:ordersOn \? )?<OrderClock set=\{ordersSet\}/.test(c)) &&
      /\{clock\}\s*<span className=\{p\.seg\}/.test(read("src/components/token/phone/HoldersParts.tsx")) &&
      /const openMarket = \(\) => setSeeding\(seedOnAsset\(asset\)\);/.test(tabs) &&
      /if \(thesis\.id === null && posted\.current === null\) \{[\s\S]{0,200}?await sendThesis\(\{ text: made\.question,/.test(drawer) &&
      /thesis: thesis\.id \?\? posted\.current\?\.id \?\? null,/.test(drawer) &&
      /if \(!posted\.current && !\(await postThesis\(body \|\| draft\.question\.trim\(\)\)\)\) return false;/.test(after) &&
      /fetch\("\/api\/theses", \{\s*method: "POST",/.test(send)
  );
  const step = read("src/lib/prediction-markets/paperBet.ts");
  const legs = feeLegs(feeOf(105).fee, false);
  check(
    "the founder's five percent is taken from every buy in a thesis market, its seed too, and from no other market here: three to Sigma, one to the author, one to whoever opened it, both ones to somebody who is both (2026-12-11; 2026-12-24: \"Make sure the fee split is piped in\")",
    THESIS_FEE_PCT === 5 &&
      THESIS_FEE_ROW.platformFeeBps === 300 &&
      THESIS_FEE_ROW.creatorFeeBps === 200 &&
      legs.sigma === 3_000_000n &&
      legs.author === 1_000_000n &&
      legs.creator === 1_000_000n &&
      feeLegs(feeOf(105).fee, true).author === 2_000_000n &&
      Math.abs(thesisShares(105, 0.5) - 200) < 1e-9 &&
      /import \{ split \} from "\.\/book\/math";/.test(read("src/lib/thesis/fee.ts")) &&
      /const cut = market\.tokenMint !== null \? feeOf\(stake\) : null;/.test(step) &&
      /const shares = cut \? thesisShares\(stake, priceNum\) : stake \/ priceNum;/.test(step) &&
      /feePlatformRaw: \(market\.feePlatformRaw \?\? 0n\) \+ legs\.sigma,/.test(step) &&
      /feeCreatorRaw: \(market\.feeCreatorRaw \?\? 0n\) \+ legs\.author \+ legs\.creator,/.test(step) &&
      /tokenMint: mint,\s*\.\.\.THESIS_FEE_ROW,/.test(seed)
  );
  check(
    "…and every screen that says what a buy pays says it with the fee out",
    /export const payout = \(usd: number, price: number\): number \| null => thesisShares\(usd, price\) \|\| null;/.test(read("src/components/token/phone/tabMath.ts")) &&
      /thesis \? thesisShares\(stake, priceNum\)/.test(read("src/components/prediction-markets/PredictionBuyForm.tsx")) &&
      (read("src/components/prediction-markets/LivePredictionCard.tsx").match(/thesis=\{!!market\.thesis\}/g) ?? []).length === 2 &&
      /thesis=\{!!market\?\.thesis\}/.test(read("src/components/prediction-markets/PredictionPageRightRail.tsx")) &&
      /thesis=\{!!market\.thesis\}/.test(read("src/components/launchpad/LaunchModalPresaleDrawer.tsx")) &&
      /<DockOutcomePair yes=\{yes\} no=\{no\} thesis=\{!!m\.thesis\} \/>/.test(read("src/components/dock/DockSemiExpanded.tsx"))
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
  check("…blue until a market is live, then green (founder 2026-12-24)", /live: \{ border: "1px solid #328550", background: "#1a2c20", color: GREEN \}/.test(b) && /const GREEN = "#4ade80";/.test(b) && /none: \{ border: "1px solid #3e6693", background: "#1c262c", color: "#60a5fa" \}/.test(b));
  check("the stance is written by stanceLabel, one wording everywhere", /stanceLabel\(/.test(b) && !/>\s*\{stance\}\s*</.test(b));
  check("one scale factor below 592 px, never a breakpoint", /THESIS_ROW_WIDTH = 592/.test(b) && /transform: `scale\(\$\{fit\.k\}\)`/.test(b) && !/\b(sm|md|lg|xl):/.test(b));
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
  check("Long and Short, never Bullish or Bearish", /Long/.test(m) && /Short/.test(m) && !/Bullish|Bearish/.test(m));
  const phone = read("src/components/token/phone/ThesisDrawer.tsx");
  check(
    "on a phone it is the phone's own drawer (founder 2026-12-24: \"Make the create thesis modal from the creat[e] flow a drawer like everything else\"), the one that follows a trade, and it posts nothing until something is linked to it",
    /phone: fill === null && phoneLayoutNow\(\)/.test(ctx) &&
      /\{session\.phone \? \(\s*<PhoneCreateThesis asset=\{session\.asset\} onClose=\{close\} \/>/.test(ctx) &&
      /<ThesisDrawer\s+asset=\{asset\}\s+own=\{\{/.test(read("src/components/token/phone/CreateThesisSheet.tsx")) &&
      /<ThesisDrawer\s+asset=\{asset\}\s+bought=\{bought\}/.test(read("src/components/token/phone/TradeDone.tsx")) &&
      /const thesisReady = [^;]*&& asset !== null && stance !== null;/.test(phone) &&
      /if \(busy \|\| !thesisReady\) return;/.test(phone)
  );
  check("no web-font loader", !/next\/font/.test(raw("src/components/thesis/CreateThesisModal.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§G  The perps ticket");
{
  const t = read("src/features/perps/PerpsTicket.tsx");
  check("trade() is still the only caller of testnet.place", (t.match(/testnet\.place\(/g) ?? []).length === 1);
  // The fill no longer opens Create Thesis itself: it offers it in the
  // post-trade prompt, whose Add thesis goes through the fill door.
  const fp = read("src/features/perps/fillPostTrade.ts");
  const ctx = read("src/components/thesis/ThesisComposeContext.tsx");
  check(
    "a fill prompts only when the venue filled it, and Add thesis opens Create Thesis from the fill",
    /const post = fillPostTrade\(\{/.test(t) && /if \(post\) promptAfterTrade\(post\);/.test(t) && !/openFromFill\(/.test(t) &&
      /o\.status !== "filled"/.test(fp) &&
      /trade\.fill \? openFromFill\(trade\.fill\)/.test(ctx)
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
  check('leverage is written in front of the side, "x10" (founder 2026-12-24)', leverageLabel(3) === "x3" && leverageLabel(10) === "x10" && leverageLabel(null) === null && leverageLabel(0) === null);
  check(
    'a perp reads "x10 LONG" / "x10 SHORT"; anything without leverage reads BULLISH or BEARISH',
    stanceLabel({ assetClass: "PERP", stance: "LONG", leverage: 10 }) === "x10 LONG" &&
      stanceLabel({ assetClass: "PERP", stance: "SHORT", leverage: 3 }) === "x3 SHORT" &&
      stanceLabel({ assetClass: "PERP", stance: "LONG", leverage: null }) === "LONG" &&
      stanceLabel({ assetClass: "MEME", stance: "LONG", leverage: null }) === "BULLISH" &&
      stanceLabel({ assetClass: "STOCK", stance: "SHORT", leverage: 5 }) === "BEARISH"
  );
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
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
