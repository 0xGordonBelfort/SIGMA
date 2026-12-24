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
section("§B  The thesis-markets reader and routes");
{
  const r = read("src/app/api/launchpad/[mint]/thesis-markets/route.ts");
  const loader = read("src/lib/predictions/getOpenMarkets.ts");
  const lib = read("src/lib/prediction-markets/paperBet.ts");
  const bet = read("src/app/api/prediction-markets/bet/route.ts");
  check("REBRAND, NOT REBUILD: thesis markets are read by the prediction feed's own loader (one loadMarketCards, two readers) in the prediction card's shape, with `thesis` naming the token", /export async function getThesisMarketCards/.test(loader) && /tokenMint: opts\.mint \? opts\.mint : \{ not: null \},/.test(loader) && /async function loadMarketCards\(/.test(loader) && /return loadMarketCards\(/.test(loader.slice(loader.indexOf("export async function getOpenPredictionMarkets"))) && /thesis,\s*createdBy: m\.createdBy \?\? null,\s*createdAt: m\.createdAt\.toISOString\(\),\s*\};\s*\}/.test(loader) && /resolveThesisTokens\(/.test(loader));
  check("the per-token route and the global route (/api/thesis-markets) both read it", /getThesisMarketCards\(\{ mint, demo: await getDemoMode\(\) \}\)/.test(r) && /getThesisMarketCards\(\{ demo, limit \}\)/.test(read("src/app/api/thesis-markets/route.ts")));
  check("POST: signed-in, rate-limited, a 15–200 char question, a side, a $100–$10,000 seed; the market opens AMM/OPEN/CRYPTO with Yes/No at 0.5 and tokenMint set", /requireUser\(\)/.test(r) && /SOCIAL_LIMITS\.postCreate/.test(r) && /z\.string\(\)\.trim\(\)\.min\(QUESTION_MIN\)\.max\(QUESTION_MAX\)/.test(r) && /z\.enum\(\["YES", "NO"\]\)/.test(r) && /z\.number\(\)\.min\(THESIS_SEED_MIN_USD\)\.max\(MAX_STAKE_USDC\)/.test(r) && /status: "OPEN",\s*engine: "AMM",/.test(r) && /tokenMint: mint,/.test(r));
  check("…and seeds the pool with the poster's own position through the shared step, inside the create's serializable transaction", /serializableTransaction\(async \(tx\) => \{[\s\S]*?predictionMarket\.create\([\s\S]*?placePaperBet\(tx, \{\s*marketId: market\.id,[\s\S]*?userId: user\.id,\s*stake,/.test(r));
  check("POST names a token Sigma knows (a launch or an indexed pair) — 404 TOKEN_NOT_FOUND otherwise, so a fixture mint never seeds a real market", /async function knownToken\(mint: string\)/.test(r) && /resolveExternalToken\(mint\)/.test(r) && /if \(!\(await knownToken\(mint\)\)\)[\s\S]*?TOKEN_NOT_FOUND[\s\S]*?status: 404/.test(r));
  check("…and the opening position counts against the bet route's hourly paper cap (one shared counter)", /recentPaperBetCount\(user\.id\)\) >= BET_LIMIT_PER_HOUR/.test(r) && /export const BET_LIMIT_PER_HOUR = 30;/.test(lib) && /export async function recentPaperBetCount/.test(lib) && /recentPaperBetCount\(user\.id\)/.test(bet) && !/const BET_LIMIT_PER_HOUR/.test(bet));
  check("a slug collision is replayed, not a 500", /err\.code === "P2002"/.test(r) && /attempt >= SLUG_ATTEMPTS/.test(r));
  const feeds = ["src/app/api/prediction-markets/open/route.ts", "src/lib/predictions/getOpenMarkets.ts"].map(read);
  check("thesis markets are NOT prediction markets: the site-wide prediction feed and the live cards exclude rows with a tokenMint", feeds.every((f) => /where: \{ status: "OPEN", tokenMint: null(, \.\.\.stillOpen\(new Date\(\)\))? \}/.test(f)));
  const scoring = read("src/lib/feed/scoring.ts");
  check("a NEW market auto-shares to the timeline through the feed's existing market cards: the newest thesis markets lead the discovery slots, the by-volume markets fill the rest", /tokenMint: \{ not: null \} \},\s*orderBy: \[\{ createdAt: "desc" \}\],\s*take: 3,/.test(scoring) && /take: 3 - thesisRows\.length,/.test(scoring) && /thesis: m\.tokenMint/.test(scoring));
  check("no Post column, no post-quoted-market SQL (founder: drop it)", !/quotedMarketId/.test(readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8")) && !existsSync(join(ROOT, "prisma/sql/2026-10-23-post-quoted-market.sql")) && !/quotedMarketId|quotedThesisMarket/.test(read("src/lib/posts.ts") + read("src/components/post/PostCard.tsx") + read("src/app/api/posts/route.ts")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The prediction card and flow, rebranded");
{
  const card = read("src/components/prediction-markets/LivePredictionCard.tsx");
  const adapters = read("src/components/cuecards/adapters.ts");
  const cue = read("src/components/cuecards/PredictionMarketCueCard.tsx");
  const board = read("src/components/thesis/ThesisMarketsBoard.tsx");
  const hook = read("src/components/thesis/useThesisMarkets.ts");
  check("the card's data carries `thesis` (token mint, ticker, sigma); its three category chromes read \"Thesis · $TICKER\" through one kicker", /thesis\?: \{ tokenMint: string; ticker: string \| null; sigma: boolean \} \| null;/.test(card) && /export function marketKicker/.test(card) && (card.match(/\{marketKicker\(market\)\}/g) ?? []).length === 3 && !/\{formatCategory\(market\.category\)\}/.test(card));
  check("the timeline cue card names the token too, and its default bet routes to the token's view (the prediction board carries no thesis rows)", /category: m\.thesis \? \(m\.thesis\.ticker \? `Thesis · \$\$\{m\.thesis\.ticker\}` : "Thesis market"\) : titleCaseCategory\(m\.category\),/.test(adapters) && /thesisHref: m\.thesis \? thesisTokenHref\(m\.thesis\.tokenMint, m\.thesis\.sigma\) : null,/.test(adapters) && /router\.push\(vm\.thesisHref \?\? `\/prediction-markets#\$\{vm\.slug\}`\);/.test(cue));
  const embed = read("src/components/prediction-markets/PredictionMarketsPageLayout.tsx");
  check("THE CARD THAT WAS LIVE BEFORE THE RENAME (founder 2026-10-24): the board IS the embed in thesis mode — the locked PredictionMarketCueCard grid, click → the semi ticket, Bet Yes / Bet No → the ticket; the narrow list is the same cue card; the rebuilt card is gone", /<PredictionMarketsPageLayout markets=\{markets\} thesis wide \/>/.test(board) && /export function ThesisMarketList/.test(board) && /<PredictionMarketCueCard\s*vm=\{vm\}/.test(board) && !existsSync(join(ROOT, "src/components/thesis/ThesisMarketCard.tsx")) && /<PredictionMarketCueCard/.test(embed) && /DockMarketSemiRedesign/.test(embed));
  check("the embed's thesis mode changes words only: no suggest-a-market composer, the token-conviction empty state, the create hint", /thesis\?: boolean;/.test(embed) && /\{!thesis && \(\s*<CreatePredictionComposer/.test(embed) && /"No thesis markets yet"/.test(embed) && /No settlement; the market is the position\./.test(embed) && /data-testid="thesis-create-hint"/.test(embed) && /label="Thesis market"/.test(embed));
  check("one hook reads the per-token or the global list; the board draws the global list", /mint \? `\/api\/launchpad\/\$\{encodeURIComponent\(mint\)\}\/thesis-markets` : "\/api\/thesis-markets"/.test(hook) && /useThesisMarkets\(null\)/.test(board));
  check("the trading modal: ThesisMarketsCard under Recent callouts lists the shared cards and keeps its composer (question + side + stake → the route; honest states)", /<CalloutsCard \/>\s*<ThesisMarketsCard \/>/.test(tv2) && /<ThesisMarketList markets=\{markets\} testIdPrefix="tv2-thesis" \/>/.test(tv2) && /useThesisMarkets\(TOKEN\.mint\)/.test(tv2) && /data-testid="tv2-thesis-market-composer"/.test(tv2) && /body: JSON\.stringify\(\{ question: question\.trim\(\), side, stakeUsdc: stake \}\)/.test(tv2) && /No thesis markets on \$\{TOKEN\.ticker\} yet/.test(tv2) && /Thesis markets unavailable\./.test(tv2));
  const pad = read("src/components/token/phone/BuyKeypad.tsx");
  check(
    "a market is seeded with $100 or more on every screen (founder 2026-12-24: \"Anything below 100$ when it comes to seeding a market should be greyed out. 100$ is the minimum.\"): one floor, the token page's smaller buttons grey and off, the phone's figure grey and its slide off under it",
    /export const THESIS_SEED_MIN_USD = 100;/.test(read("src/lib/thesis/market.ts")) &&
      /export const SEED_MIN_USD = THESIS_SEED_MIN_USD;/.test(read("src/components/token/phone/phoneTradeMath.ts")) &&
      /\[stake, setStake\] = useState\(THESIS_SEED_MIN_USD\)/.test(tv2) &&
      /disabled=\{v < THESIS_SEED_MIN_USD\}/.test(tv2) &&
      /const short = seed !== undefined && usd < seed\.min;/.test(pad) &&
      /\(usd > 0 \|\| text !== ""\) && !short \? s\.padAmountOn : null/.test(pad) &&
      /ready=\{seed \? !short :/.test(pad)
  );
  const dexData = read("src/components/launchpad/dexScreenerData.ts");
  const dex = read("src/components/launchpad/DexScreener.tsx");
  check("Thesis Markets lives in the TOP nav only (founder 2026-10-24): no DEX sub-tab, no board mount in the screener", !/"thesis"/.test(dexData) && !/ThesisMarketsBoard/.test(dex) && /label="Thesis Markets"/.test(read("src/components/launchpad/LaunchpadPageLayout.tsx")));
  const deck = read("src/components/liveroom/decks/DecksDrawer.tsx");
  check("the live room's Thesis Markets deck lists the REAL markets above any demo furniture", /\{ id: "thesis", label: "Thesis Markets", icon: TrendingUp \}/.test(deck) && /const real = useThesisMarkets\(null\);/.test(deck) && /data-testid="deck-thesis-markets"/.test(deck) && /<ThesisMarketList markets=\{realShown\} testIdPrefix="deck-thesis" \/>/.test(deck));
}

// ─────────────────────────────────────────────────────────────────────────
section("§G  The launchpad's Thesis Markets tab IS the thesis surface; no settlement; the word is thesis");
{
  const layout = read("src/components/launchpad/LaunchpadPageLayout.tsx");
  const page = read("src/app/(app)/launchpad/page.tsx");
  const embed2 = read("src/components/prediction-markets/PredictionMarketsPageLayout.tsx");
  check("the tab is \"thesis\" (union, resync list, server allowlist) and the old ?tab=predictions lands on it", /\| "thesis"/.test(layout) && /"thesis",\s*"perps",\s*\];/.test(layout) && /"thesis",\s*"perps",\s*\];/.test(page) && /const rawTab = sp\?\.tab === "predictions" \? "thesis" : sp\?\.tab;/.test(page) && !/"predictions"/.test(layout.replace(/\["predictions"\]/g, "")));
  check("the tab mounts the SAME embed it had, in thesis mode, on the thesis list (the semi ticket, the V2 takeover and the scoped live spaces exactly as before)", /isThesisTab \? \(/.test(layout) && /<PredictionMarketsPageLayout\s*markets=\{liveMarkets\}\s*thesis\s*autoSuggest=\{suggestPrediction\}/.test(layout) && /onV2MarketChange=\{setPredictionsV2Market\}/.test(layout) && /marketSpaces \?\? liveSpaces/.test(layout));
  check("the page seeds it from the thesis reader, never the prediction feed", /getThesisMarketCards\(\{ demo \}\)/.test(page) && !/getOpenPredictionMarkets|withDemoPredictionMarkets/.test(page));
  check("the surface's copy says what it is: token-conviction bets, no settlement (the embed's thesis empty state)", /No settlement; the market is the position\./.test(embed2));
  check("the legacy /prediction-markets bookmark and the top bar's jump both land on the thesis tab — a ?market= / #slug deep link is forwarded, never dropped", /redirect\(`\/launchpad\?tab=thesis&market=\$\{encodeURIComponent\(market\)\}`\);/.test(read("src/app/(app)/prediction-markets/page.tsx")) && /"\/launchpad\?tab=thesis"/.test(read("src/app/(app)/prediction-markets/HashMarketRedirect.tsx")) && /router\.push\("\/launchpad\?tab=thesis"\);/.test(read("src/components/chrome/TopBarContext.tsx")));
  check("NO SETTLEMENT: propose / challenge / arbitrate refuse a thesis market (400 THESIS_MARKET), the automated resolver skips it, the cron never selects it", ["propose", "challenge", "arbitrate"].every((r) => /if \(market\.tokenMint\) \{\s*return NextResponse\.json\(\{ error: "THESIS_MARKET" \}, \{ status: 400 \}\);/.test(read(`src/app/api/prediction-markets/[slug]/resolution/${r}/route.ts`))) && /tokenMint: true,/.test(read("src/lib/predictions/oracle/service.ts")) && /if \(market\.tokenMint\) return \{ proposed: false, code: "THESIS_MARKET" \};/.test(read("src/lib/predictions/oracle/service.ts")) && (read("src/app/api/predictions/cron/resolve/route.ts").match(/tokenMint: null,/g) ?? []).length === 2);
  const scrub: Record<string, RegExp> = {
    "src/components/liveroom/decks/DecksDrawer.tsx": /\{ id: "thesis", label: "Thesis Markets"/,
    "src/components/liveroom/decks/deckTarget.ts": /\{ kind: "thesis" \}/,
    "src/components/liveroom/content/ContentSlot.tsx": /return \{ kind: "thesis" \};/,
    "src/components/stream/MobileLiveLayout.tsx": /setTab\("thesis"\)/,
    "src/components/launchpad/LaunchModalPresaleDrawer.tsx": /\{ id: "thesis", label: "Thesis Markets" \}/,
    "src/components/launchpad/TrendingCueRail.tsx": /id: "thesis",\s*label: "Thesis Markets",/,
    // Founder 2026-12-08: one "Create Thesis" item in the Create menu (it was "Create Thesis Market").
    "src/components/nav/LeftSidebar.tsx": /\{ key: "thesisPost", label: "Create Thesis", icon: TrendingUp \}/,
  };
  check("every id, label and deep link tied to this surface says thesis (deck tab, deck target, content slot, mobile live tab, the trading modal's drawer, the trending rail's jump, the Create menu)", Object.entries(scrub).every(([f, re]) => re.test(read(f))) && !/"predictions"/.test(read("src/components/liveroom/decks/DecksDrawer.tsx") + read("src/components/stream/MobileLiveLayout.tsx") + read("src/components/launchpad/LaunchModalPresaleDrawer.tsx")));
  check("the trading modal's drawer lists THIS token's thesis markets, never the prediction feed", /thesisMarketsEndpoint\(mint \?\? null\)/.test(read("src/components/launchpad/LaunchModalPresaleDrawer.tsx")) && !/prediction-markets\/open/.test(read("src/components/launchpad/LaunchModalPresaleDrawer.tsx")) && /mint=\{launch\.mint\}/.test(read("src/components/launchpad/LaunchDetailModal.tsx")));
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
