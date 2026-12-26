// verify-trading-modal — the fully expanded trading modal items of the
// 2026-10-23 beta pass (21–25).
//
// ── WHAT THIS IS ──
// Founder 2026-10-23:
//  21 "Fully expanded trading modal on non-Sigma-launched tokens still shows
//     join community. Swap to create community, ungated — anyone can
//     create. Community is a marketing surface, not a security boundary.
//     Label stays token community regardless of launch origin."
//  22 "Bonded tokens still showing bonding curve progress bar. Bonded means
//     graduated — show only all-time high bar."
//  23 "Fully expanded swap modal missing quick-select preset buttons on the
//     amount slider. Four presets matching the semi-expanded modal exactly
//     — same placement, same branding."
//  24 "Fully expanded modal header bugs on non-Sigma tokens: chain label
//     showing Solana for original Chainlink which is Ethereum. Creator
//     rewards contract rendering on non-Sigma launches — scrub it,
//     retired. Gold Standard, Big Red, Bagwork are current."
//  25 "Trades tab renames to swaps. On Sigma-launched tokens, holders and
//     swaps rows show profile graphic, at-handle, affiliate badges instead
//     of raw wallet addresses. Non-Sigma tokens keep wallet addresses with
//     dev tag."
//
// ── WHAT THIS GATE PINS ──
//   §A  one origin flag: Tv2TokenData.isSigma, set by every constructor
//       (a TokenLaunch row → true; the screener's external shim → false;
//       the semi openers hand the row's verdict through), surfaced on the
//       display object
//   §B  item 21: the community CTA — join on a Sigma launch, Create on an
//       external pair; the create route is ungated and idempotent, names
//       the token from MarketToken, keeps a Sigma launch's real Community;
//       the rooms API serves an external community as an OPEN room (read
//       + write for any signed-in user, creator moderates, bans honoured);
//       /c/[mint] renders it; the schema + SQL agree; the bubble label is
//       unchanged
//   §C  item 22: ATH mode for graduated AND external
//   §D  item 23: the four presets, byte-identical to the semi's row
//   §E  item 24: the chain label never defaults an external pair to Solana,
//       the board shim carries the row's chain, and nothing in src names
//       the retired Creator Rewards tile (the phone's Rewards page, new on
//       2026-12-25, has a drawer of that name and is left out)
//   §F  item 25: "Swaps", the identity rule on holder and swap rows, the
//       Dev tag on swaps from the route
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:trading-modal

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
const ctx = read("src/components/launchpad/tradeViewV2/tokenContext.tsx");

// ─────────────────────────────────────────────────────────────────────────
section("§A  One origin flag");
{
  check("Tv2TokenData.isSigma exists and the display object surfaces it", /isSigma: boolean;/.test(ctx) && /isSigma: data\.isSigma,/.test(ctx));
  check("/trade-view-v2/[mint] (a TokenLaunch row) says true, twice", (read("src/app/(app)/trade-view-v2/[mint]/page.tsx").match(/isSigma: true,/g) ?? []).length === 2);
  check("fixtures say true; the synthetic swap pair says false; the demo token says true", /isSigma: true,/.test(read("src/components/launchpad/fakeLaunchToTv2Token.ts")) && /isSigma: false,/.test(read("src/components/launchpad/SwapChartPanel.tsx")) && /TV2_DEMO_TOKEN: Tv2TokenData = \{\s*isSigma: true,/.test(tv2));
  const conv = read("src/components/launchpad/entryToTv2Token.ts");
  check("entryToTv2Token takes the entry's verdict, else: a chain-scoped mint with no Sigma facts is external", /isSigma\?: boolean;/.test(read("src/components/launchpad/terminalData.ts")) && /entry\.isSigma \?\?\s*!\(l\.mint\.includes\(":"\) && \(l as \{ features\?: unknown \}\)\.features == null\)/.test(conv));
  check("the semi openers hand the verdict through (aggregated → not Sigma; the DEX row → its isSigma)", /\.\.\.\(opts\?\.aggregated != null \? \{ isSigma: !opts\.aggregated \} : \{\}\),/.test(read("src/components/dock/useOpenTokenSemi.tsx")) && /isSigma: row\.isSigma \}\)\}/.test(read("src/components/launchpad/DexScreener.tsx")) && /aggregated=\{dexSemiEntry\.isSigma === false\}/.test(read("src/components/launchpad/LaunchpadPageLayout.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Item 21 — create community on a non-Sigma token");
{
  check("both CTAs (the bubble's and the card's main one): Sigma → join / community page; external → CreateCommunityButton; the bubble label stays '{ticker} community'", /\{TOKEN\.isSigma \? \(\s*<a\s*href=\{TOKEN\.communityHref\}/.test(tv2) && (tv2.match(/<CreateCommunityButton mint=\{TOKEN\.mint\} ticker=\{TOKEN\.ticker\}/g) ?? []).length === 2 && /data-origin=\{TOKEN\.isSigma \? "sigma" : "external"\}[\s\S]{0,80}\{TOKEN\.ticker\} community/.test(tv2));
  check("the button POSTs the create route and lands in the room; every refusal has copy", /fetch\(`\/api\/communities\/\$\{encodeURIComponent\(mint\)\}\/create`, \{ method: "POST" \}\)/.test(tv2) && /router\.push\(data\.href\)/.test(tv2) && /Sign in to create a community\./.test(tv2) && /isn't on the board yet/.test(tv2));
  const route = read("src/app/api/communities/[mint]/create/route.ts");
  check("the create route is signed-in only, rate-limited, keeps a Sigma launch's real Community, names the token from MarketToken, upserts one ExternalCommunity per mint", /requireUser\(\)/.test(route) && /SOCIAL_LIMITS\.convoCreate/.test(route) && /kind: "sigma"/.test(route) && /TOKEN_NOT_FOUND/.test(route) && /externalCommunity\.upsert\(\{\s*where: \{ mint: key \},\s*update: \{\},/.test(route) && /resolveExternalToken\(mint\)/.test(route) && /splitMint\(mint\)/.test(route) && /mint: \{ in: address === mint \? \[mint\] : \[mint, address\] \}/.test(route));
  const ext = read("src/lib/communities/externalCommunity.ts");
  check("one identity per token: the row is keyed on the screener's chain:address whichever form arrived, a bare address resolves through the indexed token, and a room key is canonicalised before bans or admin are read", /key: `\$\{token\.chain\}:\$\{token\.tokenAddress\}`/.test(ext) && /export async function findExternalCommunity/.test(ext) && /export async function canonicalRoomRef/.test(ext) && (read("src/app/api/rooms/[roomKey]/messages/route.ts").match(/const ref = await canonicalRoomRef\(/g) ?? []).length === 3 && /canonicalRoomRef\(parsed\)/.test(read("src/app/api/rooms/[roomKey]/bans/route.ts")));
  check("…and no holder gate anywhere in it", !/checkCommunityGate|checkCommunityAccessForUser|minHold|gated/.test(route));
  const rooms = read("src/app/api/rooms/[roomKey]/messages/route.ts");
  check("the rooms API: a c-<mint> with no Community falls to ExternalCommunity — open read + write, creator admin, bans honoured", /if \(!community\) \{\s*const external = await findExternalCommunity\(ref\.mint\);/.test(rooms) && /admin: external\.createdById === userId,\s*ownerId: external\.createdById,\s*communityId: null,/.test(rooms) && /isBannedFromRoom\(\{ scope: banScope\(ref\), userId, ownerId: external\.createdById \}\)/.test(rooms));
  check("…and a Sigma launch's community branch is still first and untouched (CHAT_DISABLED, JOIN_REQUIRED, the gate)", /CHAT_DISABLED/.test(rooms) && /JOIN_REQUIRED/.test(rooms) && rooms.indexOf("prisma.community.findFirst") < rooms.indexOf("findExternalCommunity(ref.mint)"));
  check("the bans route resolves an external community's owner", /const external = await findExternalCommunity\(ref\.mint\);\s*return external \? \{ found: true, chatOff: false, ownerId: external\.createdById \}/.test(read("src/app/api/rooms/[roomKey]/bans/route.ts")));
  const page = read("src/app/(app)/c/[mint]/page.tsx");
  check("/c/[mint] renders an external community as an open, joined, chat-on room with the creator's identity", /const decodedMint = safeDecodeURIComponent\(rawMint\);\s*const mint = normalizeMintParam\(decodedMint\);/.test(page) && /const external =\s*\(await findExternalCommunity\(decodedMint\)\) \?\?\s*\(decodedMint !== mint \? await findExternalCommunity\(mint\) : null\);/.test(page) && /memberCount=\{null\}\s*gated=\{false\}\s*chatEnabled\s*allowed\s*hasWallet=\{false\}\s*balanceRaw="0"\s*joined/.test(page) && page.indexOf("findExternalCommunity(decodedMint)") < page.indexOf("demoFairLaunches("));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  check("schema: ExternalCommunity, one per mint, cascades with its creator; Community.launchId is still required", /model ExternalCommunity \{[\s\S]*?mint\s+String\s+@unique[\s\S]*?onDelete: Cascade/.test(schema) && /model Community \{[\s\S]*?launchId String\s+@unique\n/.test(schema));
  const sql = readFileSync(join(ROOT, "prisma/sql/2026-10-23-external-community.sql"), "utf8");
  check("the SQL file creates exactly that table, IF NOT EXISTS, guarded FK, nothing destructive", /CREATE TABLE IF NOT EXISTS "ExternalCommunity"/.test(sql) && /"ExternalCommunity_mint_key"/.test(sql) && /conname = 'ExternalCommunity_createdById_fkey'/.test(sql) && !/\b(DROP|TRUNCATE|DELETE FROM|UPDATE )\b/.test(sql.replace(/--.*$/gm, "").replace(/ON DELETE CASCADE/g, "").replace(/ON UPDATE CASCADE/g, "")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  Item 22 — bonded means graduated");
{
  check("the market-cap block shows the ATH bar for a graduated launch AND for every external pair", /mode=\{TOKEN\.phase === "graduated" \|\| !TOKEN\.isSigma \? "ath" : "bonding"\}/.test(tv2));
  check("BondingBar's ath mode exists", /mode === "ath"/.test(read("src/components/launchpad/tradeViewV2/BondingBar.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  Item 23 — the four presets, the semi's row");
{
  const semi = read("src/components/dock/DockSemiExpanded.tsx");
  const cls = (src: string, testid: string) => {
    const at = src.indexOf(testid);
    const m = at < 0 ? null : src.slice(at).match(/className="([^"]+)"/);
    return m?.[1] ?? null;
  };
  check("TradePanel renders $50 · $100 · $250 · $500 under the slider, additive and capped at the slider's $15,000", /data-testid="tv2-trade-presets"/.test(tv2) && /\[50, 100, 250, 500\]\.map\(\(v\) => \(/.test(tv2) && /setAmount\(\(a\) => Math\.min\(15000, a \+ v\)\)/.test(tv2));
  check("the buttons wear the semi's exact face (class string byte-identical)", !!cls(tv2, "tv2-trade-fill-") && cls(tv2, "tv2-trade-fill-") === cls(semi, "dock-semi-trade-fill-"), `${cls(tv2, "tv2-trade-fill-")}\n      vs ${cls(semi, "dock-semi-trade-fill-")}`);
  check("…in the same row geometry", /className="flex shrink-0 items-center gap-1\.5 pt-2" data-testid="tv2-trade-presets"/.test(tv2) && /<div className="flex shrink-0 items-center gap-1\.5 pt-2">\s*\{\[50, 100, 250, 500\]\.map/.test(semi));
  check("the semi's row is unchanged (same four figures)", /\[50, 100, 250, 500\]\.map\(\(v\) => \(/.test(semi));
  // e2e sweep 2026-11-17 finding 50: the drawer mounted TradePanel's row AND
  // its own — two rows. ONE row per surface: the drawer suppresses the
  // ticket's (hidePresets) and keeps its own, fed through populate.
  check("…rendered ONCE in the drawer: TradePanel's row is suppressible and the semi suppresses it, feeding its own through populate", /\{!hidePresets && \(\s*<div className="flex shrink-0 items-center gap-1\.5 pt-2" data-testid="tv2-trade-presets">/.test(tv2) && /<TradePanel\s+controlsSize="lg"\s+populate=\{tradeFill\}\s+hidePresets\s/.test(semi) && (semi.match(/<TradePanel\b/g) ?? []).length === 1);
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  Item 24 — the header on non-Sigma tokens");
{
  check("the chain label: Solana only when the launch says so (or a chainless SIGMA launch); an external pair with no chain reads '—', never Solana", /l\.chain === "solana" \|\| \(!l\.chain && data\.isSigma\)\s*\? "Solana"\s*: l\.chain\s*\? dexChainMeta\(l\.chain\)\.label\s*: "—"/.test(ctx));
  check("the board shim carries the row's chain (bsc → bnb), so Chainlink is Ethereum", /chain: \(token\.chain === "bsc" \? "bnb" : token\.chain\) as FakeSigmaLaunch\["chain"\],/.test(read("src/components/feed/creators/boardLaunch.ts")) && /import \{ toLaunch \} from "\.\/boardLaunch";/.test(read("src/components/feed/creators/useCenterDockOpen.tsx")));
  // grep finds every file that mentions it; each hit is then re-read with
  // comments stripped, so a comment saying the tile is gone cannot fail it
  // and a comment promising it back cannot pass it.
  const hits = require("node:child_process").execSync("grep -rli 'creator rewards' src || true", { cwd: ROOT }).toString().trim().split("\n").filter(Boolean)
    .filter((f: string) => /creator rewards/i.test(read(f)))
    // Founder 2026-12-25: "The creator rewards needs to be the first page on the
    // dashboard". That page is new; the tile and its contract stay retired.
    .filter((f: string) => !f.startsWith("src/components/rewards/"));
  check("nothing in src (comments aside) names the retired Creator Rewards tile or contract, but the phone's own Rewards page", hits.length === 0, hits.join(", "));
  check("HeaderActionRow and the semi dropped the tile and the HandCoins glyph", !/HandCoins/.test(read("src/components/launchpad/tradeViewV2/HeaderActionRow.tsx")) && !/HandCoins/.test(read("src/components/dock/DockSemiExpanded.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§F  Item 25 — Swaps, and who a row is");
{
  check("the tab reads Swaps", /trades: "Swaps"/.test(tv2) && /\{TAB_LABEL\[t\]\}/.test(tv2));
  check("holder rows: on a Sigma launch a resolved holder leads with @handle + badges (wallet in the subline); otherwise the wallet with the Dev tag", /\{TOKEN\.isSigma && h\.handle \? \(\s*<span className="min-w-0" data-testid="tv2-holder-identity-handle">/.test(tv2) && /data-testid="tv2-holder-identity-wallet"/.test(tv2));
  check("swap rows: the same rule, with the Dev tag from the route", /\{TOKEN\.isSigma && t\.handle \? \(/.test(tv2) && /\{t\.isDev && \(/.test(tv2));
  const trades = read("src/app/api/launchpad/[mint]/trades/route.ts");
  check("the trades route flags the creator wallet's swaps (the holders route's Dev rule)", /select: \{ creatorAddress: true \}/.test(trades) && /isDev: devWallet != null && r\.wallet === devWallet,/.test(trades));
  const hook = read("src/components/launchpad/tradeViewV2/useTv2Tables.ts");
  check("the hook carries isDev on every swap row (false on a demo stand-in)", /isDev: boolean;/.test(hook) && /isDev: "isDev" in t \? !!t\.isDev : false,/.test(hook));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
