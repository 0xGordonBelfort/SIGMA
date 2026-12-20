// verify-dex-rockets — the DEX screener's 🚀 gets a real server write.
//
// ── WHAT THIS IS ──
// Founder 2026-10-24: the row hearts became rockets (shipped client-side
// only, approved), with the instruction that the server write must not
// drift — a rocket has to feed the real rank and diamond systems, the way
// cue-card hearts got a server path. The rules that must survive:
//   • every rocket tap animates and credits the USER, on every row
//   • the CREATOR side applies only when the token has a creator on Sigma;
//     an external pair zeroes the creator allocation, never the animation
//   • one rocket per user per token (the button stays lit)
//   • the visible UI stays: native 🚀, no visible count, green hover tooltip
//
// ── WHAT THIS GATE PINS ──
//   §A  executed: the subject parser (fixture ids are never ledger subjects,
//       EVM lowercased, Solana case kept) and the creator rule (Sigma
//       creator only, never the rocketer, nobody for an external chain)
//   §B  the ledger: DexRocket's unique (user, chain, token) key in
//       schema.prisma AND an additive, idempotent SQL file
//   §C  the write path: POST resolves the creator server-side, refuses
//       fixtures and off-board ids, one INSERT, duplicate = idempotent 200,
//       missing table = 503 — and GET hydrates counts + the viewer's lit set
//   §D  the rank: points.ts reads DexRocket for the rocketer AND the
//       creator (creatorId set, not self, real-account rocketer), capped,
//       degraded to 0 without the table — on the one path profile points,
//       the leaderboard and the left-nav rank all share
//   §E  the client: the row fires the write, hydrates from the store, and a
//       refusal rolls back the count, the lit state, the creator ◆ and the
//       footer +1; the founder's creator-zeroing animation is untouched
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:dex-rockets

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  isLedgerSubject,
  launchLookupFor,
  parseRocketSubject,
  rocketCreatorFor,
  rocketSubjectKey,
} from "../src/lib/dexRockets";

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
function readRaw(rel: string): string {
  const abs = join(ROOT, rel);
  return existsSync(abs) ? readFileSync(abs, "utf8") : "";
}

const SOL = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const EVM = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";

section("§A  executed — subjects and the creator rule");
{
  const sol = parseRocketSubject(`solana:${SOL}`);
  check("a real Solana row id parses with its base58 case kept", sol?.chain === "solana" && sol.tokenAddress === SOL);
  const evm = parseRocketSubject(`base:${EVM}`);
  check("an EVM row id parses lowercased (a checksummed and a plain address are one subject)", evm?.chain === "base" && evm.tokenAddress === EVM.toLowerCase() && rocketSubjectKey(parseRocketSubject(`base:${EVM.toLowerCase()}`)!) === rocketSubjectKey(evm!));
  check("every board chain is a subject chain", ["solana", "base", "bsc", "ethereum", "hyperevm", "robinhood"].every((c) => isLedgerSubject(`${c}:${c === "solana" ? SOL : EVM}`)));
  check("a demo fixture mint (no chain prefix) is NOT a ledger subject — its rocket never mints a real diamond", !isLedgerSubject("pepesigmadex") && !isLedgerSubject(`${SOL.slice(0, 40)}sigma`));
  check("unknown chains, empty / junk / oversized addresses are refused", !isLedgerSubject("hyperliquid:" + EVM) && !isLedgerSubject("solana:") && !isLedgerSubject("solana:abc") && !isLedgerSubject("solana:" + "a".repeat(80)) && !isLedgerSubject("solana:x'; DROP--") && !isLedgerSubject(":" + SOL));
  check("the creator lookup exists only where Sigma launches: Solana by mint, Robinhood by contract address", JSON.stringify(launchLookupFor(sol!)) === JSON.stringify({ chain: "solana", mint: SOL }) && JSON.stringify(launchLookupFor(parseRocketSubject(`robinhood:${EVM}`)!)) === JSON.stringify({ chain: "robinhood", contractAddress: EVM.toLowerCase() }));
  check("an external chain (Base / Ethereum / BSC / HyperEVM) has no creator lookup — the creator allocation is zero", ["base", "ethereum", "bsc", "hyperevm"].every((c) => launchLookupFor(parseRocketSubject(`${c}:${EVM}`)!) === null));
  check("creator credit: the launch's Sigma user; nobody for no creator; never the rocketer themself", rocketCreatorFor("creator1", "user1") === "creator1" && rocketCreatorFor(null, "user1") === null && rocketCreatorFor(undefined, "user1") === null && rocketCreatorFor("", "user1") === null && rocketCreatorFor("user1", "user1") === null);
}

section("§B  the ledger — one rocket per user per token, additive SQL");
{
  const schema = readRaw("prisma/schema.prisma");
  const model = schema.match(/model DexRocket \{[\s\S]*?\n\}/)?.[0] ?? "";
  check("schema.prisma declares DexRocket with the unique (userId, chain, tokenAddress) key and a nullable creatorId", /@@unique\(\[userId, chain, tokenAddress\]\)/.test(model) && /creatorId\s+String\?/.test(model) && /onDelete: SetNull/.test(model));
  const sqlRaw = readRaw("prisma/sql/2026-10-24-dex-rocket.sql");
  const sql = sqlRaw.replace(/--.*$/gm, "");
  check("the SQL file exists and creates the table + the unique index idempotently", /CREATE TABLE IF NOT EXISTS "DexRocket"/.test(sql) && /CREATE UNIQUE INDEX IF NOT EXISTS "DexRocket_userId_chain_tokenAddress_key"\s+ON "DexRocket"\("userId", "chain", "tokenAddress"\)/.test(sql));
  check("…additive only: no DROP / TRUNCATE / DELETE / UPDATE / ALTER COLUMN, FKs guarded", !/\b(DROP|TRUNCATE|DELETE\s+FROM|UPDATE\s+")\b/i.test(sql) && !/ALTER\s+COLUMN/i.test(sql) && (sql.match(/IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint/g) ?? []).length === 2);
  check("…and its header says it is NOT YET APPLIED with a blast radius", /NOT YET APPLIED/.test(sqlRaw) && /blast radius/i.test(sqlRaw));
}

section("§C  the write path — /api/dex-rockets");
{
  const r = read("src/app/api/dex-rockets/route.ts");
  check("POST requires a user and takes ONLY an id — the client cannot name a creator", /user = await requireUser\(\);/.test(r) && /const PostSchema = z\.object\(\{ id: z\.string\(\)\.min\(1\)\.max\(160\) \}\);/.test(r) && !/body\.creator/.test(r));
  check("a fixture / malformed id is refused before anything is read", /const subject = parseRocketSubject\(body\.id\);\s*if \(!subject\) \{\s*return NextResponse\.json\(\{ error: "INVALID_SUBJECT" \}, \{ status: 400 \}\);/.test(r));
  check("the flood limiter runs per user across tokens", /rateLimit\(`dex-rocket:\$\{user\.id\}`, ROCKET_FLOOD_LIMIT\)/.test(r));
  check("the token must be on the board (MarketToken, explicit select) or it is a 404", /prisma\.marketToken\.findFirst\(\{[\s\S]*?select: \{ id: true \},\s*\}\);\s*if \(!token\) \{\s*return NextResponse\.json\(\{ error: "UNKNOWN_TOKEN" \}, \{ status: 404 \}\);/.test(r));
  check("the creator is resolved server-side from TokenLaunch through the creator rule", /const creatorId = rocketCreatorFor\(await creatorIdFor\(subject\), user\.id\);/.test(r) && /prisma\.tokenLaunch\.findFirst\(\{[\s\S]*?select: \{ createdById: true \},/.test(r) && /const lookup = launchLookupFor\(s\);\s*if \(!lookup\) return null;/.test(r));
  check("ONE insert carries both credits (rocketer + creatorId)", (r.match(/prisma\.dexRocket\.create\(/g) ?? []).length === 1 && /data: \{ userId: user\.id, \.\.\.tokenWhere, creatorId \}/.test(r) && !/\.update\(|\.upsert\(|pointGift/.test(r));
  check("a duplicate (P2002) is the same rocket — idempotent 200, `already`", /if \(!isDuplicate\(err\)\) throw err;\s*already = true;/.test(r) && /err\.code === "P2002"/.test(r));
  check("a missing table (P2021) is a 503 on POST and an honest empty on GET", /return NextResponse\.json\(\{ error: "LEDGER_UNAVAILABLE" \}, \{ status: 503 \}\);/.test(r) && /if \(!isLedgerMissing\(err\)\) throw err;[\s\S]*?return NextResponse\.json\(\{ counts: \{\}, mine: \[\] \}\);/.test(r) && /err\.code === "P2021"/.test(r));
  check("GET hydrates ledger counts per row id and the CALLER's lit rows", /prisma\.dexRocket\.groupBy\(\{\s*by: \["chain", "tokenAddress"\],/.test(r) && /where: \{ \.\.\.where, userId: me\.id \}/.test(r) && /return NextResponse\.json\(\{ counts, mine: lit \}\);/.test(r));
}

section("§D  the rank — points.ts credits both sides from the ledger");
{
  const p = read("src/lib/points.ts");
  const rocket = p.slice(p.indexOf("const rocketSql"), p.indexOf("const [coreRows, marketRows, rocketRows]"));
  check("the rocketer earns DEX_ROCKET_SENT per row, capped per day, no account gate", /FROM "DexRocket" r\s*JOIN targets t ON t\.uid = r\."userId"\s*GROUP BY 1, 2/.test(rocket) && /DAILY_EARN_CAPS\.DEX_ROCKETS_SENT/.test(rocket) && /POINTS\.DEX_ROCKET_SENT/.test(rocket));
  check("the creator earns only from rows with creatorId set, never self, from real accounts, capped", /JOIN targets t ON t\.uid = r\."creatorId"\s*WHERE r\."creatorId" IS NOT NULL\s*AND r\."userId" <> r\."creatorId"\s*AND \$\{realEngagerSql\('r\."userId"'\)\}/.test(rocket) && /DAILY_EARN_CAPS\.DEX_ROCKETS_RECEIVED/.test(rocket) && /POINTS\.DEX_ROCKET_RECEIVED/.test(rocket));
  check("the rocket query degrades to 0 without the table and is summed into the shared engagement map", /\$queryRaw<Array<\{ userId: string; pts: number \}>>\(rocketSql\)\s*\.catch\(\(\) => \[\] as Array<\{ userId: string; pts: number \}>\)/.test(p) && /for \(const r of \[\.\.\.coreRows, \.\.\.marketRows, \.\.\.rocketRows\]\)/.test(p));
  check("that map feeds BOTH the single-user balance and the leaderboard scan the left-nav rank reads", /computeGatedEngagementPoints\(\[userId\]\)/.test(p) && /computeGatedEngagementPoints\(userIds\)/.test(p));
  const layout = read("src/app/(app)/layout.tsx");
  const board = read("src/lib/points-leaderboard.ts");
  // The layout reads the engine through computePointsWithPerps (the total and
  // the perps ledger's part of it, 2026-12-07); computePointsForUser is that
  // same function's total, so the two cannot drift apart. The cached callback
  // takes no argument now, so the entry is per user only by the user id in
  // its key parts (and its tag): both are pinned here.
  check("…and the left nav still reads those two (getLayoutPoints → computePointsWithPerps, the engine computePointsForUser reads; the rank → getRankedLeaderboard)", /unstable_cache\(async \(\) => computePointsWithPerps\(userId\), \["app-layout-points-with-perps", userId\]/.test(layout) && /tags: \[pointsTag\(userId\)\]/.test(layout) && /points=\{layoutPoints\.points\}/.test(layout) && /return \(await computePointsWithPerps\(userId, opts\)\)\.points;/.test(p) && /const \{ points, perps, multiplier \} = await computePointsForUserUncached\(userId, opts\);/.test(p) && /rankIn\(await getRankedLeaderboard\(\), userId\)/.test(layout) && /computePointsForUsers/.test(board));
}

section("§E  the client — fire, hydrate, roll back; the founder's rules intact");
{
  const s = read("src/components/launchpad/DexScreener.tsx");
  const store = read("src/components/launchpad/useDexRockets.ts");
  const rewards = read("src/components/rewards/DiamondRewards.tsx");
  check("the row's count and lit state come from the ledger store (no session-only useState)", /const hearted = h\.rockets\.lit\(launch\.mint\);/.test(s) && /const heartCount = h\.rockets\.countOf\(launch\.mint, row\.hearts\);/.test(s) && !/setHearted|setHeartCount/.test(s));
  check("the table owns ONE store over every board row", /const rockets = useDexRockets\(rowIds\);/.test(s) && /rowIds = useMemo\(\(\) => allRows\.map\(\(r\) => r\.launch\.mint\), \[allRows\]\)/.test(s) && /\n\s*rockets,\n/.test(s));
  check("a tap fires the write; a refusal rolls back the creator ◆ and the footer +1", /if \(hearted\) return;[\s\S]{0,80}void h\.rockets\.fire\(launch\.mint, row\.hearts\)\.then\(\(outcome\) => \{\s*if \(outcome !== "refused" && outcome !== "duplicate"\) return;\s*if \(hasSigmaCreator\) setDiamondCount\(\(c\) => c - 1\);\s*h\.rewards\?\.revokeBonus\(1\);/.test(s));
  check("the founder's creator rule is untouched: the animation always runs, the creator side only with a Sigma creator", /const hasSigmaCreator = isSigma && !!launch\.creator;/.test(s) && /const diamondRect = hasSigmaCreator/.test(s) && /const creatorRect = hasSigmaCreator/.test(s) && /h\.rewards\?\.rewardFromHeart\(\{ heartRect, diamondRect, creatorRect, amount: 1, glyph: "rocket" \}\)/.test(s));
  check("the store is optimistic, writes only ledger subjects (fixtures stay local) and rolls back on any refusal", /if \(!isLedgerSubject\(id\)\) return "local";/.test(store) && /fetch\("\/api\/dex-rockets", \{\s*method: "POST",/.test(store) && /if \(!res\.ok \|\| !data\.ok\) \{\s*rollback\(\);\s*return "refused";/.test(store) && /\} catch \{\s*rollback\(\);\s*return "refused";/.test(store));
  check("…hydrates only ledger rows, and never overwrites a tap in flight", /ids\.filter\(isLedgerSubject\)/.test(store) && /fetch\(\s*`\/api\/dex-rockets\?ids=/.test(store) && (store.match(/if \(stale\(id\)\) continue;/g) ?? []).length === 2 && /pending\.current\.has\(id\) \|\| \(tappedAt\.current\.get\(id\) \?\? -1\) >= sentAt/.test(store) && /tappedAt\.current\.set\(id, performance\.now\(\)\);/.test(store));
  check("a server duplicate is NOT a recorded rocket: \"duplicate\" — the client takes back the footer +1 and the creator ◆ +1 (review 2026-10-24)", /return data\.already \? "duplicate" : "recorded";/.test(store));
  check("one rocket per token on the client too: a lit or in-flight row does not fire again", /if \(litRef\.current\.has\(id\) \|\| pending\.current\.has\(id\)\) return "already";/.test(store));
  check("the rewards bus can take back a refused diamond", /const revokeBonus = useCallback\(\(amount: number\) => \{\s*setBonus\(\(b\) => b - amount\);/.test(rewards) && /\(\{ bonus, registerCounter, rewardFromHeart, revokeBonus \}\)/.test(rewards));
  check("the visible UI stays: native 🚀, no visible count, the count in the green tooltip", /data-testid="dex-row-rocket"/.test(s) && /🚀/.test(s) && /text-green-300" data-testid="dex-row-rocket-tip"/.test(s) && !/\{fmtCompact\(heartCount\)\}/.test(s));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
