// verify-thesis-pass — thesis markets, holder theses and the holder menu
// (founder 2026-10-23, beta items 26–28).
//
// ── WHAT THIS IS ──
//  26 "Fully expanded modal, below recent callouts, add thesis markets
//     section. Regular theses are text-only. Thesis markets are binary
//     yes-no conviction bets — poster seeds pool with opening position,
//     others buy yes or no. Each card: question, poster's opening side and
//     size, current odds, pool depth. Hover yes or no preps the buy;
//     quick-trade on fires it, off opens compact confirm."
//  27 "Holders tab: thesis inline on each holder row with position size and
//     PnL, no magnifying glass. Heart metric on each thesis for sorting —
//     liked theses float up. Only holders can post theses."
//  28 "Three-dot menu on each holder row: share to feed, repost, quote
//     post, and the video-reply option already built."
//
// ── WHAT THIS GATE PINS ──
//   §A  the paper-bet step lives in one lib the bet route and the
//       thesis-market create route both run (no second AMM); the schema and
//       SQL carry PredictionMarket.tokenMint
//   §B  the thesis-markets route: OPEN paper markets about the mint with
//       poster, opening side + size, odds, pool depth; create seeds the
//       pool with the poster's own position in one serializable transaction
//   §C  the card: mounted under Recent callouts; hover preps; quick-trade on
//       fires the bet route, off opens the compact confirm; honest states
//   §D  the thesis route is holders-only on a LIVE holding read; the Holders
//       tab shows a holder's thesis inline with position size and PnL
//       ("—", never derived), hearts sort liked theses up, the composer is
//       offered to holders only, and no magnifying glass is in the table
//   §E  the holder row's ⋮ is exactly Share to feed · Repost · Quote Post ·
//       Reaction Video, wired to the existing flows
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:thesis-pass

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";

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
const tv2 = read("src/components/launchpad/tradeViewV2/TradeViewV2.tsx");

// ─────────────────────────────────────────────────────────────────────────
section("§A  One paper-bet step, one token link");
{
  const lib = read("src/lib/prediction-markets/paperBet.ts");
  check("the AMM step (virtual liquidity 500, price clamp 0.01–0.99, a snapshot per outcome, the bet row, the market increments) lives in the lib", /VIRTUAL_LIQUIDITY = 500/.test(lib) && /PRICE_MIN = 0\.01/.test(lib) && /PRICE_MAX = 0\.99/.test(lib) && /predictionPriceSnapshot\.create\(/.test(lib) && /predictionBet\.create\(/.test(lib) && /betCount: \{ increment: 1 \}/.test(lib) && /export async function placePaperBet\(/.test(lib) && /export async function serializableTransaction</.test(lib));
  const bet = read("src/app/api/prediction-markets/bet/route.ts");
  check("POST /api/prediction-markets/bet runs that step and no longer inlines the math", /placePaperBet\(tx, \{/.test(bet) && !/VIRTUAL_LIQUIDITY/.test(bet) && !/predictionPriceSnapshot\.create/.test(bet) && /from "@\/lib\/prediction-markets\/paperBet"/.test(bet));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  const pm = schema.slice(schema.indexOf("model PredictionMarket {"), schema.indexOf("\n}", schema.indexOf("model PredictionMarket {")));
  check("schema: PredictionMarket.tokenMint (nullable) with the [tokenMint, status] index", /tokenMint String\?/.test(pm) && /@@index\(\[tokenMint, status\]\)/.test(pm));
  const sql = readFileSync(join(ROOT, "prisma/sql/2026-10-23-thesis-market-token.sql"), "utf8");
  check("the SQL file adds exactly that column and index, IF NOT EXISTS, nothing destructive", /ADD COLUMN IF NOT EXISTS "tokenMint" TEXT/.test(sql) && /CREATE INDEX IF NOT EXISTS "PredictionMarket_tokenMint_status_idx"/.test(sql) && !/\b(DROP|TRUNCATE|DELETE FROM|UPDATE )\b/.test(sql.replace(/--.*$/gm, "")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  The thesis-markets route");
{
  const r = read("src/app/api/launchpad/[mint]/thesis-markets/route.ts");
  const lib = read("src/lib/prediction-markets/paperBet.ts");
  const bet = read("src/app/api/prediction-markets/bet/route.ts");
  check("GET lists OPEN paper markets about the mint, newest/biggest first, with the poster, the opening side + size, the Yes price and the pool depth", /where: \{ tokenMint: mint, status: "OPEN", engine: "AMM", escrowAddress: null \}/.test(r) && /opening: byMarket\.get\(m\.id\) \?\? null/.test(r) && /yesPrice: yes \? Number\(yes\.currentPrice\) : 0\.5/.test(r) && /poolUsdc: Number\(m\.volumeUsdc\)/.test(r));
  check("the opening position is the POSTER's earliest open bet on their market — ONE row per market (distinct), the viewer's stakes summed in the database", /OR: rows\.map\(\(m\) => \(\{ marketId: m\.id, userId: m\.createdBy\.id \}\)\)/.test(r) && /orderBy: \{ createdAt: "asc" \},\s*distinct: \["marketId"\]/.test(r) && /predictionBet\.groupBy\(\{\s*by: \["marketId", "outcomeId"\]/.test(r));
  check("POST names a token Sigma knows (a launch or an indexed pair) — 404 TOKEN_NOT_FOUND otherwise, so a fixture mint never seeds a real market", /async function knownToken\(mint: string\)/.test(r) && /resolveExternalToken\(mint\)/.test(r) && /if \(!\(await knownToken\(mint\)\)\)[\s\S]*?TOKEN_NOT_FOUND[\s\S]*?status: 404/.test(r));
  check("…and the opening position counts against the bet route's hourly paper cap (one shared counter)", /recentPaperBetCount\(user\.id\)\) >= BET_LIMIT_PER_HOUR/.test(r) && /export const BET_LIMIT_PER_HOUR = 30;/.test(lib) && /export async function recentPaperBetCount/.test(lib) && /recentPaperBetCount\(user\.id\)/.test(bet) && !/const BET_LIMIT_PER_HOUR/.test(bet));
  check("a slug collision is replayed, not a 500", /err\.code === "P2002"/.test(r) && /attempt >= SLUG_ATTEMPTS/.test(r));
  const feeds = ["src/app/api/prediction-markets/open/route.ts", "src/lib/predictions/getOpenMarkets.ts", "src/lib/feed/scoring.ts"].map(read);
  check("a thesis market stays on its token page: every site-wide open-market read excludes rows with a tokenMint", feeds.every((f) => /where: \{ status: "OPEN", tokenMint: null \}/.test(f)));
  check("POST: signed-in, rate-limited, a 15–200 char question, a side, a $1–$10,000 stake; the market opens AMM/OPEN/CRYPTO with Yes/No at 0.5 and tokenMint set", /requireUser\(\)/.test(r) && /SOCIAL_LIMITS\.postCreate/.test(r) && /z\.string\(\)\.trim\(\)\.min\(QUESTION_MIN\)\.max\(QUESTION_MAX\)/.test(r) && /z\.enum\(\["YES", "NO"\]\)/.test(r) && /z\.number\(\)\.min\(MIN_STAKE_USDC\)\.max\(MAX_STAKE_USDC\)/.test(r) && /status: "OPEN",\s*engine: "AMM",/.test(r) && /tokenMint: mint,/.test(r));
  check("…and seeds the pool with the poster's own position through the shared step, inside the create's serializable transaction", /serializableTransaction\(async \(tx\) => \{[\s\S]*?predictionMarket\.create\([\s\S]*?placePaperBet\(tx, \{\s*marketId: market\.id,[\s\S]*?userId: user\.id,\s*stake,/.test(r));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The card");
{
  check("ThesisMarketsCard mounts directly under Recent callouts", /<CalloutsCard \/>\s*<ThesisMarketsCard \/>/.test(tv2));
  check("each card shows the question, the poster's opening side and size, the odds and the pool depth", /\{m\.question\}/.test(tv2) && /opened\{" "\}/.test(tv2) && /\{m\.opening\.side\}/.test(tv2) && /with \$\{Math\.round\(m\.opening\.stakeUsdc\)\}/.test(tv2) && /pool \$\{Math\.round\(m\.poolUsdc\)\.toLocaleString\(\)\}/.test(tv2) && /fmtOdds\(price\)/.test(tv2));
  check("hover preps the buy at the Quick Buy amount and the live price", /onMouseEnter=\{\(\) => setPrep\(\{ id: m\.id, side: sd \}\)\}/.test(tv2) && /`Buy \$\$\{Math\.round\(prepUsd\)\} @ \$\{fmtOdds\(price\)\}/.test(tv2));
  check("a tap: quick-trade ON fires the bet route; OFF opens the compact confirm — at the stake the hover promised", /const stakeFor = \(\) => quickBuy\.amountUsd \|\| 25;/.test(tv2) && /if \(quickBuy\.on\) \{\s*void buy\(m, s, stakeFor\(\)\);\s*\} else \{\s*setConfirm\(\{ id: m\.id, side: s, stake: stakeFor\(\) \}\)/.test(tv2) && /const prepUsd = stakeFor\(\);/.test(tv2) && /fetch\("\/api\/prediction-markets\/bet"/.test(tv2) && /data-testid="tv2-thesis-confirm"/.test(tv2) && /data-testid="tv2-thesis-confirm-buy"/.test(tv2));
  check("the composer posts question + side + stake to the thesis-markets route; honest empty / error states", /data-testid="tv2-thesis-market-composer"/.test(tv2) && /body: JSON\.stringify\(\{ question: question\.trim\(\), side, stakeUsdc: stake \}\)/.test(tv2) && /No thesis markets on \$\{TOKEN\.ticker\} yet/.test(tv2) && /Thesis markets unavailable\./.test(tv2));
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  Holder theses");
{
  const r = read("src/app/api/launchpad/[mint]/thesis/route.ts");
  check("the thesis route is holders-only on a LIVE holding read (any holder, gated, fresh), 403 NOT_A_HOLDER / NO_WALLET otherwise", /checkCommunityAccessForUser\(\{\s*userId,\s*gateMint,\s*minHoldRaw: BigInt\(0\),\s*gated: true,\s*fresh: true,/.test(r) && /holderAccess\(user\.id, launch\.mint\)/.test(r) && /NOT_A_HOLDER/.test(r) && /NO_WALLET/.test(r));
  check("GET answers the same holder read, so the composer can be offered to every holder", /export async function GET/.test(r) && /holder: access\.allowed,/.test(r));
  check("a thesis is a statement, not a call: stored RESOLVED at once so the resolve cron never tracks or rewards it; a withheld market cap is never written as 0", /status: "RESOLVED",\s*resolvedAt: now,/.test(r) && /\.\.\.\(launch\.marketCapUsd != null\s*\? \{ calledAtMarketCapUsd: Number\(launch\.marketCapUsd\) \}\s*: \{\}\)/.test(r) && !/: 0,/.test(r.slice(r.indexOf("callout.create"))));
  check("…and writes a Callout with the quote and the call-time market cap — no cooldown, no diamond reward", /callout\.create\(/.test(r) && /quote: body\.quote,/.test(r) && !/rewards:/.test(r) && !/CALLOUT_COOLDOWN/.test(r));
  check("the Holders tab maps each holder's latest noted callout to their row (by handle) and sorts liked theses up", /thesisByHandle/.test(tv2) && /withThesis\.sort\(\(a, b\) => \(thesisFor\(b\.handle\)\?\.hearts \?\? 0\) - \(thesisFor\(a\.handle\)\?\.hearts \?\? 0\)/.test(tv2) && /pagedHolders = rankedHolders\.slice\(/.test(tv2));
  check("the thesis is inline on the row with position size and PnL (an honest em dash, never derived)", /data-testid="tv2-holder-thesis"/.test(tv2) && /holds \{h\.balance\} \(\{h\.supply\}\) · PnL —/.test(tv2) && /PnL is not derived/.test(tv2));
  check("a heart on each thesis (POST /api/callouts/[id]/heart), optimistic and rolled back on refusal", /data-testid="tv2-thesis-heart"/.test(tv2) && /fetch\(`\/api\/callouts\/\$\{id\}\/heart`, \{ method: "POST" \}\)/.test(tv2) && /\[id\]: \(b\[id\] \?\? 0\) - 1/.test(tv2));
  check("the composer is offered to holders only and posts to the thesis route", /viewerIsHolder && \(/.test(tv2) && /data-testid="tv2-thesis-composer"/.test(tv2) && /\/thesis`, \{\s*method: "POST"/.test(tv2));
  check("…on the route's own holder read (GET), the top-N sample only as the fallback", /\/thesis`, \{ credentials: "same-origin" \}\)/.test(tv2) && /const viewerIsHolder = viewerHolder \?\? sampleSaysHolder;/.test(tv2));
  check("the holder modal opens the row that was clicked — read from the ranked list the rows render from", /rankedHolders\[holderIdx\] && \(\s*<HolderModal\s*holder=\{rankedHolders\[holderIdx\]\}/.test(tv2) && !/holders\.rows\[holderIdx\]/.test(tv2));
  check("heart bumps fold into a re-read instead of stacking on it", /useEffect\(\(\) => \{\s*setHeartBumps\(\{\}\);\s*\}, \[thesisCallouts\.rows\]\);/.test(tv2));
  check("no magnifying glass in the holders table", !/ThesisPeek/.test(tv2) && !/ZoomIn|Search\b/.test(tv2.slice(tv2.indexOf("function HoldersPanel"), tv2.indexOf("function HoldersPanel") + 20000)));
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  The holder row's ⋮");
{
  check("exactly Share to feed · Repost · Quote Post · Reaction Video", /const HOLDER_MENU_ITEMS = \[\s*\{ icon: Share, label: "Share to feed" \},\s*\{ icon: Repeat, label: "Repost" \},\s*\{ icon: Quote, label: "Quote Post" \},\s*\{ icon: Clapperboard, label: "Reaction Video" \},\s*\] as const;/.test(tv2));
  check("holder rows mount that set", /items=\{HOLDER_MENU_ITEMS\}/.test(tv2) && /rowMenu\.buildHolder\(/.test(tv2));
  check("Share to feed posts the holder's thesis (or position) over the token's Q-card; the other three are the existing token flows", /"Share to feed": \(\) =>\s*void repost\(\s*launch,\s*thesis \?/.test(tv2) && /Repost: \(\) => void repost\(launch\),/.test(tv2) && /"Quote Post": \(\) => openQuote\(launch\),/.test(tv2) && /"Reaction Video": \(\) => openReact\(launch\),/.test(tv2));
  check("repost takes an optional body and posts it over the Q-card", /async function repost\(launch: FakeSigmaLaunch, body: string \| null = null\)/.test(read("src/components/launchpad/useTokenQuote.tsx")));
  check("the standard six-item menu still exists for swap and callout rows, and every menu's labels are typed against its actions", /const ROW_MENU_ITEMS = \[/.test(tv2) && (tv2.match(/items=\{ROW_MENU_ITEMS\}/g) ?? []).length === 2 && /type RowMenuActions<L extends string> = Record<L, \(\) => void>;/.test(tv2) && /RowMenuActions<HolderMenuLabel>/.test(tv2) && /RowMenuActions<StandardMenuLabel>/.test(tv2));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
