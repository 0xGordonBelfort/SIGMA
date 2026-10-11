#!/usr/bin/env npx tsx
// The badge system: one resolver, real flags, one chain pill, honest copy.
// docs/TOKEN_CONTRACTS_SPEC.md §6.1 / §6.2.
//
// ── WHY A GATE ──
// Before this pass five surfaces each carried their own glyph ladder and the
// Terminal board HASHED three contract flags from the mint, so the same token
// wore a different contract on the board, its cue card and its trading view.
// Nothing on screen says "this icon was invented"; a hashed flag and a real
// one render identically. So the rule is enforced, not remembered:
//
//   1. The resolver's rule is executed for every combination that matters —
//      the three destinations, the legacy goldenHour fold, the orthogonal
//      marketing/agent flags, an equity vs non-equity quote, both chains.
//   2. Static checks pin the data path: no `unit(mint, …)` feature roll under
//      src/, serializeForCard carries `features`, every badge surface reads
//      the badge module, the chain pill is mounted on the five surfaces, and
//      no fee copy says "on top".
//
// Usage: npx tsx scripts/verify-badges.ts        # or: npm run verify:badges

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  AGENT_GLYPH,
  BADGE_INFO,
  CONTRACT_GLYPHS,
  MARKETING_GLYPH,
  STOCK_GLYPH,
  badgeChainFrom,
  goldHourFeeLabelFor,
  platformFeeLabelFor,
  resolveTokenBadges,
  sigmaFeeLabelFor,
  type BadgeChain,
  type TokenBadgeInput,
} from "../src/lib/launchpad/badges";
import { TRADE_FEE_LABEL, tradeFeeLabelFor } from "../src/lib/launchpad/fees";
import { QUOTE_ASSETS } from "../src/lib/launchpad/quoteAssets";

const ROOT = join(__dirname, "..");
let failures = 0;
function check(ok: boolean, msg: string, detail?: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/* ── 1. The resolver, executed ─────────────────────────────────────────── */
console.log("\n── 1. resolveTokenBadges — every combination that matters ──");
{
  const CHAINS: BadgeChain[] = ["solana", "robinhood"];
  // The registry's own equity row and a non-equity row, read from the source
  // of truth rather than hard-coded, so the check follows the registry.
  const equityKey = QUOTE_ASSETS.find((a) => a.class === "equity")?.key ?? null;
  const stableKey = QUOTE_ASSETS.find((a) => a.class === "stable")?.key ?? null;
  const nativeKey = QUOTE_ASSETS.find((a) => a.class === "native")?.key ?? null;
  check(!!equityKey && !!stableKey && !!nativeKey, `registry has an equity (${equityKey}), a stable (${stableKey}) and a native (${nativeKey}) row`);

  for (const chain of CHAINS) {
    // The three destinations, each alone.
    check(resolveTokenBadges({ cashback: true, chain }).contract === "cashback", `[${chain}] cashback alone → cashback`);
    check(resolveTokenBadges({ gold: true, chain }).contract === "gold", `[${chain}] gold alone → gold`);
    check(resolveTokenBadges({ bigRed: true, chain }).contract === "bigRed", `[${chain}] bigRed alone → bigRed`);
    // Nothing set — the legacy row, or a plain createLaunch market — is PLAIN:
    // `contract` null, no glyph. Inverted deliberately 2026-10-11 (spec
    // §1.1/§6.1): this used to pin "→ cashback (the plain default)", and once
    // Cashback became a real fork (the creator leg paid back to the trader)
    // that fallthrough promised a rebate the chain never pays on a row whose
    // creator keeps the leg. Cashback is reported only when the kind IS
    // Cashback.
    check(resolveTokenBadges({ chain }).contract === null, `[${chain}] no flags → null (plain — no contract glyph, never Cashback)`);
    check(
      resolveTokenBadges({ cashback: false, gold: false, bigRed: false, goldenHour: false, chain }).contract === null,
      `[${chain}] all three false → null (plain)`
    );
    // Legacy goldenHour folds into Gold.
    check(resolveTokenBadges({ goldenHour: true, chain }).contract === "gold", `[${chain}] legacy goldenHour → gold`);
    check(resolveTokenBadges({ goldenHour: true, cashback: true, chain }).contract === "gold", `[${chain}] goldenHour beats a stale cashback flag`);
    // Display tiebreak on a malformed row: bigRed wins (the program refuses the pair).
    check(resolveTokenBadges({ bigRed: true, gold: true, chain }).contract === "bigRed", `[${chain}] bigRed + gold → bigRed (tiebreak only; the chain refuses the pair)`);
    check(resolveTokenBadges({ bigRed: true, goldenHour: true, cashback: true, chain }).contract === "bigRed", `[${chain}] bigRed over every other flag`);
    // Orthogonal flags never change the contract and are reported on their own.
    const withExtras = resolveTokenBadges({ gold: true, marketing: true, tokenizedAgent: true, chain });
    check(withExtras.contract === "gold" && withExtras.marketing && withExtras.agent, `[${chain}] marketing + agent ride beside the contract, never replace it (pure-function case only; Gold + Marketing is refused on Solana by D2a and Robinhood has no Marketing, §1.4)`);
    const bare = resolveTokenBadges({ cashback: true, chain });
    check(!bare.marketing && !bare.agent && !bare.stockPair, `[${chain}] absent flags are false, not undefined`);
    // Stock pair keys off the registry's equity class only.
    check(resolveTokenBadges({ chain, quoteAssetKey: equityKey }).stockPair === true, `[${chain}] equity quote → stockPair`);
    check(resolveTokenBadges({ chain, quoteAssetKey: stableKey }).stockPair === false, `[${chain}] stable quote → no stock chip`);
    check(resolveTokenBadges({ chain, quoteAssetKey: nativeKey }).stockPair === false, `[${chain}] native quote → no stock chip`);
    check(resolveTokenBadges({ chain, quoteAssetKey: null }).stockPair === false, `[${chain}] null quote → no stock chip`);
    check(resolveTokenBadges({ chain, quoteAssetKey: "nope:unknown" }).stockPair === false, `[${chain}] unknown key → no stock chip (never a stock it is not)`);
    // The chain passes through untouched.
    check(resolveTokenBadges({ chain }).chain === chain, `[${chain}] chain passes through`);
  }
  // Exhaustive: every 2^3 of the destination flags × legacy flag resolves to
  // the rule, with no exception — and the all-false corner resolves to null,
  // not to a default (2026-10-11).
  let combos = 0;
  for (const cashback of [false, true]) for (const gold of [false, true]) for (const bigRed of [false, true]) for (const goldenHour of [false, true]) {
    const input: TokenBadgeInput = { cashback, gold, bigRed, goldenHour, chain: "solana" };
    const expect = bigRed ? "bigRed" : gold || goldenHour ? "gold" : cashback ? "cashback" : null;
    if (resolveTokenBadges(input).contract !== expect) {
      check(false, `combination ${JSON.stringify(input)} → ${resolveTokenBadges(input).contract}, expected ${expect}`);
    }
    combos++;
  }
  check(combos === 16, `all ${combos} destination/legacy combinations follow the rule`);
  // badgeChainFrom: the only non-Solana answer is Robinhood.
  check(badgeChainFrom("robinhood") === "robinhood" && badgeChainFrom("solana") === "solana", "badgeChainFrom maps the two Sigma chains");
  check(badgeChainFrom(undefined) === "solana" && badgeChainFrom(null) === "solana", "and a fixture with no chain is a Solana row");
}

/* ── 2. The glyph set and its copy ─────────────────────────────────────── */
console.log("\n── 2. One glyph per badge, and copy that never says \"on top\" ──");
{
  check(CONTRACT_GLYPHS.cashback.icon.displayName === "HandCoins" || /HandCoins/.test(String(CONTRACT_GLYPHS.cashback.icon.displayName ?? "")), `Cashback is HandCoins (${CONTRACT_GLYPHS.cashback.icon.displayName})`);
  check(CONTRACT_GLYPHS.gold.icon.displayName === "Coins", `Gold is Coins — gold-toned, not the retired AlarmClock (${CONTRACT_GLYPHS.gold.icon.displayName})`);
  check(CONTRACT_GLYPHS.gold.tone === "gold", "and Gold's tone is gold");
  check(CONTRACT_GLYPHS.bigRed.icon.displayName === "Target" && CONTRACT_GLYPHS.bigRed.tone === "rose", "Big Red is Target, rose");
  check(MARKETING_GLYPH.icon.displayName === "Megaphone" && MARKETING_GLYPH.tone === "blue", "Marketing is Megaphone, blue");
  check(AGENT_GLYPH.icon.displayName === "Bot", "Agent is Bot");
  // lucide 0.451 ships CandlestickChart as an alias of ChartCandlestick (the
  // renamed icon), so the component reports the NEW name; either is the same
  // glyph and either is accepted.
  check(
    /^(CandlestickChart|ChartCandlestick)$/.test(String(STOCK_GLYPH.icon.displayName)),
    `the stock chip is the candlestick glyph (${STOCK_GLYPH.icon.displayName})`
  );
  for (const [k, v] of Object.entries(BADGE_INFO)) {
    check(!/on top/i.test(v), `BADGE_INFO.${k} never says "on top"`);
  }
  // The copy is EXECUTED here, so these pin the rendered sentence — with its
  // percentages derived from fees.ts, which verify-usd-surfaces §8a requires.
  check(/route to traders/i.test(BADGE_INFO.cashback) && /paid back to the trader/i.test(BADGE_INFO.cashback) && BADGE_INFO.cashback.includes(TRADE_FEE_LABEL), `Cashback copy: creator fees route to traders — paid back to the trader who paid them; only the ${TRADE_FEE_LABEL} total applies`);
  check(tradeFeeLabelFor("solana") === TRADE_FEE_LABEL && tradeFeeLabelFor("robinhood") === TRADE_FEE_LABEL, `and the one total label is honest for both chains (${TRADE_FEE_LABEL})`);
  check(/reflect to holders/i.test(BADGE_INFO.gold) && /0\.80%/.test(BADGE_INFO.gold) && /0\.60%/.test(BADGE_INFO.gold), "Gold copy: reflections to holders, and the hour prices 0.80% / 0.60%");
  check(goldHourFeeLabelFor("solana") === "0.80%" && goldHourFeeLabelFor("robinhood") === "0.60%", `Gold's hour: ${goldHourFeeLabelFor("solana")} Solana / ${goldHourFeeLabelFor("robinhood")} Robinhood (spec §1.2: 1.3% − creator leg)`);
  for (const c of ["solana", "robinhood"] as const) {
    check(sigmaFeeLabelFor(c) === platformFeeLabelFor(c), `[${c}] the hour's Sigma-take rule equals fees.ts platformFeeLabelFor (${sigmaFeeLabelFor(c)})`);
  }
  // No typed percentage in the module's copy — only labels.
  const badgesSrc = stripComments(read("src/lib/launchpad/badges.ts"));
  check(!/\b\d+(\.\d+)?%/.test(badgesSrc.replace(/20\/80 to 80\/20/g, "")), "badges.ts types no percentage of its own (every rate is a fees.ts label)");
  check(!/airdrop/i.test(Object.values(BADGE_INFO).join(" ")), "and the word \"airdrop\" appears in no badge copy");
}

/* ── 3. Static: the data path ──────────────────────────────────────────── */
console.log("\n── 3. Real flags only — no hashed feature anywhere under src/ ──");
function walk(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next" || e.name.startsWith(".next-")) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(rel, ext));
    else if (ext.test(e.name)) out.push(rel);
  }
  return out;
}
const SRC = walk("src", /\.(ts|tsx)$/);
{
  // The literal the spec names, anywhere.
  const rolls = SRC.filter((f) => /unit\(mint,\s*2[1-5]1\)/.test(stripComments(read(f))));
  check(rolls.length === 0, "no `unit(mint, 2x1)` feature roll survives (the five salts that seeded cashback/bigRed/goldenHour/agent/pairUsdc)", rolls.join(", "));
  // And no `features: { … }` literal anywhere calls a hash/unit/rnd function.
  const hashedFeatureBlocks: string[] = [];
  for (const f of SRC) {
    const src = stripComments(read(f));
    const re = /features:\s*\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      if (/\b(unit|hash|rnd|range|seeded\w*)\(/.test(m[1]!)) hashedFeatureBlocks.push(`${f}: ${m[1]!.trim().slice(0, 80)}`);
    }
  }
  check(hashedFeatureBlocks.length === 0, "no `features: {…}` literal under src/ derives a flag from a hash", hashedFeatureBlocks.join("\n        "));
  // terminalData's fold reads the launch object.
  const td = stripComments(read("src/components/launchpad/terminalData.ts"));
  check(/features:\s*featuresFromLaunch\(launch\)/.test(td), "terminalData folds features FROM THE LAUNCH OBJECT (featuresFromLaunch)");
  check(!/features:\s*\{[^}]*unit\(/.test(td), "and its features literal has no unit() roll");
  // The screener fixture universe rolls none either.
  const dsd = stripComments(read("src/components/launchpad/dexScreenerData.ts"));
  check(!/hash\(t \+ ":contract"\)/.test(dsd) && !/hash\(t \+ ":usdc"\)/.test(dsd), "dexScreenerData rolls no contract perk or USDC pair off the ticker hash");
  check(/resolveTokenBadges\(/.test(dsd), "and its rows' features come from the resolver (featuresFor)");
  check(/contract: TokenContractBadge \| null/.test(dsd), "and the row's contract union is the resolver's (cashback | gold | bigRed) — goldenHour retired");
  // serializeForCard returns features.
  const ser = stripComments(read("src/lib/launchpad/serialize.ts"));
  check(/features:\s*\{/.test(ser) && /quoteAssetKey:/.test(ser), "serializeForCard returns `features` and `quoteAssetKey`");
  check(/gold: row\.gold/.test(ser) && /goldenHour: row\.goldenHour/.test(ser), "and reads gold AND the legacy goldenHour off the row");
  // The LIVE board mapper folds the pair key into the entry's features. §1
  // above hands `quoteAssetKey` straight to the pure resolver, which proves
  // the rule but not the data path: /api/terminal/board serializes the key
  // BESIDE `features`, TerminalTokenRow and TokenTradingView read it off
  // `entry.features`, and a bare `{ ...api.features }` spread dropped it one
  // hop before the resolver while this gate stayed green. Pin the fold.
  const mapper = stripComments(read("src/lib/terminal/source.ts"));
  check(
    /features:\s*\{\s*\.\.\.api\.features,\s*quoteAssetKey:\s*api\.quoteAssetKey(\s*\?\?\s*null)?\s*,?\s*\}/.test(mapper),
    "mapApiTokenToEntry folds api.quoteAssetKey into entry.features (the board row's STOCK chip has data)"
  );
  check(!/features:\s*\{\s*\.\.\.api\.features\s*\}/.test(mapper), "and no bare `{ ...api.features }` spread survives in the live mapper");
  // And the board route puts the key on the wire where the mapper reads it.
  const board = stripComments(read("src/app/api/terminal/board/route.ts"));
  check(/quoteAssetKey:\s*row\.quoteAssetKey/.test(board), "/api/terminal/board serializes quoteAssetKey off the TokenLaunch row");
  // `features.marketing` is the PRESENCE of the MarketingCampaign relation
  // (serialize.ts), so it can only be true where the Prisma read includes it.
  // The screener join (useDexRows → /live) and the cold ?token= deep link
  // (/[mint] → terminalEntryFromLaunch) shipped bare rows, and a real
  // allocation read as "no allocation" on those surfaces while the board
  // showed the Megaphone. Pin the include on every route behind a §6.1 surface.
  for (const f of [
    "src/app/api/launchpad/live/route.ts",
    "src/app/api/launchpad/[mint]/route.ts",
    "src/app/api/launchpad/newest/route.ts",
    "src/app/api/terminal/board/route.ts",
  ]) {
    check(
      /marketingCampaign:\s*\{\s*select:\s*\{\s*id:\s*true\s*\}\s*\}/.test(stripComments(read(f))),
      `${f} includes marketingCampaign (its presence IS the Marketing glyph)`
    );
  }
}

/* ── 4. Static: every surface reads the badge module ───────────────────── */
console.log("\n── 4. Every badge surface reads the one resolver module ──");
{
  // The surfaces the spec names, and what each must import from the module.
  // `resolveTokenBadges` where the surface holds raw flags; the DEX screener's
  // rows are resolved at the join (dexScreenerData), so the screener itself
  // reads the glyph tables from the same module.
  const SURFACES: { file: string; needs: RegExp }[] = [
    { file: "src/components/cuecards/CreatorTokenCueCard.tsx", needs: /resolveTokenBadges/ },
    { file: "src/components/launchpad/TerminalTokenRow.tsx", needs: /resolveTokenBadges/ },
    { file: "src/components/launchpad/TokenTradingView.tsx", needs: /resolveTokenBadges/ },
    { file: "src/components/launchpad/dexScreenerData.ts", needs: /resolveTokenBadges/ },
    { file: "src/components/launchpad/DexScreener.tsx", needs: /CONTRACT_GLYPHS/ },
    { file: "src/components/launchpad/TrendingCueRail.tsx", needs: /resolveTokenBadges/ },
    { file: "src/components/feed/CreatorTokenTimelineList.tsx", needs: /resolveTokenBadges/ },
    { file: "src/components/dashboard/DashboardPanels.tsx", needs: /resolveTokenBadges/ },
  ];
  for (const s of SURFACES) {
    const src = stripComments(read(s.file));
    const imports = /from "@\/lib\/launchpad\/badges"/.test(src);
    check(imports && s.needs.test(src), `${s.file} imports the badge module (${s.needs.source})`);
  }
  // And none of them keeps a private ladder on the raw flags or the retired
  // clock glyph.
  const LADDER = /features\.goldenHour\s*\?/;
  for (const s of SURFACES) {
    const src = stripComments(read(s.file));
    check(!LADDER.test(src), `${s.file} has no private goldenHour-first ladder`);
    check(!/\bAlarmClock\b/.test(src), `${s.file} no longer draws the Golden Hour clock`);
  }
  // The dashboard chips: one destination chip from the resolver, and an
  // HONEST plain state for an all-false row. Flipped deliberately 2026-10-11:
  // this used to pin the absence of any empty state ("a plain launch is a
  // Cashback launch"), which is the reading the resolver pass retired — a
  // plain launch pays its creator and promises nothing, so the chip must say
  // "Plain", gated on the resolver's null, and never fall through to a kind.
  // "No add-ons" stays forbidden for a different reason: the add-ons (Degen,
  // Whitelist, Agent, Stock pair) are orthogonal to the destination, so a
  // plain launch may well have some.
  const dash = stripComments(read("src/components/dashboard/DashboardPanels.tsx"));
  check(!/No add-ons/.test(dash), "the dashboard chips have no \"No add-ons\" state — the add-ons are orthogonal to the (possibly absent) destination");
  check(/CONTRACT_GLYPHS\[badges\.contract\]\.label/.test(dash), "and the destination chip's label is the resolver's");
  check(
    /badges\.contract\s*\?\s*CONTRACT_GLYPHS\[badges\.contract\]\.label\s*:\s*"Plain"/.test(dash),
    "and an all-false row renders the honest \"Plain\" chip — gated on the resolver's null, never a Cashback fallthrough"
  );
  check(!/\bairdrop\b/i.test(dash), "and the dashboard chips never say \"airdrop\"");
}

/* ── 5. Static: the chain pill on the five surfaces ────────────────────── */
console.log("\n── 5. The chain pill — bottom-right of the token graphic on every surface ──");
{
  // Stripped: both components SAY "never rounded-full" in their header, and a
  // check that reads the comment would fail on the sentence that states the
  // rule.
  const pill = stripComments(read("src/components/launchpad/ChainPill.tsx"));
  check(/-bottom-1 -right-1/.test(pill), "ChainPill's corner class is bottom-right");
  check(/<svg/.test(pill) && !/<img|src=["']\/chains/.test(pill), "and it is inline SVG — no external image");
  check(!/rounded-full/.test(pill), "and it is square (no rounded-full) per the branding gate");
  check(/data-testid="chain-pill"/.test(pill) && /data-chain=\{chain\}/.test(pill), "and it stamps data-testid/data-chain for tests");
  const MOUNTS: { file: string; min: number; why: string }[] = [
    { file: "src/components/cuecards/CreatorTokenCueCard.tsx", min: 2, why: "grid + timeline layouts" },
    { file: "src/components/launchpad/TerminalTokenRow.tsx", min: 1, why: "board row art" },
    { file: "src/components/launchpad/DexScreener.tsx", min: 1, why: "DEX row avatar" },
    { file: "src/components/launchpad/TokenTradingView.tsx", min: 1, why: "trading view header art" },
  ];
  for (const m of MOUNTS) {
    const src = stripComments(read(m.file));
    const n = (src.match(/<ChainPill\b/g) ?? []).length;
    check(n >= m.min, `${m.file}: <ChainPill> mounted ${n}× (${m.why}, needs ≥ ${m.min})`);
  }
  // The LIVE pill stays in its top corner — nothing moved it to the bottom.
  const cue = stripComments(read("src/components/cuecards/CreatorTokenCueCard.tsx"));
  check(/top-2 inline-flex items-center gap-1\.5 rounded-md bg-black\/65/.test(cue), "the cue card's LIVE/PRESALE pill still lives in a TOP corner");
  // The bonding Sigma mark ceded the bottom-right corner (both copies).
  for (const f of ["src/components/launchpad/TerminalTokenRow.tsx", "src/components/cuecards/CreatorTokenCueCard.tsx"]) {
    const src = stripComments(read(f));
    check(/-bottom-1 -left-1/.test(src) && !/absolute -bottom-1 -right-1 (z-\[8\] )?inline-flex rounded-md ring-1 ring-black\/60/.test(src), `${f}: the bonding Sigma mark sits bottom-LEFT, leaving bottom-right to the pill`);
  }
  // The stock chip exists and is square.
  const chip = stripComments(read("src/components/launchpad/StockPairChip.tsx"));
  check(/STOCK/.test(chip) && /STOCK_GLYPH/.test(chip) && !/rounded-full/.test(chip), "StockPairChip says STOCK with the candlestick glyph, square corners");

  // 2026-10-11 (founder: Pepe on Ethereum wore a Solana plate on the DEX). No
  // chain's graphic may stand in for another's, on the plate or the pill.
  const dexScreener = stripComments(read("src/components/launchpad/DexScreener.tsx"));
  check(!/CHAIN_FALLBACK_SRC/.test(dexScreener) && !/\?\?\s*["']\/chains\//.test(dexScreener), "DexScreener: a chain with no uploaded plate never borrows another chain's plate (no CHAIN_FALLBACK_SRC)");
  check(/function DexChainPlate\(/.test(dexScreener) && (dexScreener.match(/<DexChainPlate\b/g) ?? []).length === 2, "and both row layouts render the far-left plate through DexChainPlate (img when uploaded, an honest stand-in otherwise)");
  const badgesHelpers = stripComments(read("src/lib/launchpad/badges.ts"));
  check(/export function isExternalPairChain\(/.test(badgesHelpers) && ["base", "bnb", "ethereum", "hyperevm"].every((c) => badgesHelpers.includes(`chain === "${c}"`)), "isExternalPairChain names all four EVM pair chains (base, bnb, ethereum, hyperevm) — the ONE list");
  check(/export function chainPillFor\(/.test(badgesHelpers), "chainPillFor exists: no pill for an external pair, the badge chain otherwise");
  for (const f of ["src/components/launchpad/TokenTradingView.tsx", "src/components/launchpad/TerminalTokenRow.tsx"]) {
    const src = stripComments(read(f));
    check(/<ChainPill chain=\{chainPillFor\(launch\.chain\)\} \/>/.test(src) && !/<ChainPill chain=\{badgeChainFrom\(/.test(src), `${f}: the pill reads chainPillFor(launch.chain), never badgeChainFrom directly`);
  }
  const adaptersSrc = stripComments(read("src/components/cuecards/adapters.ts"));
  check(/isExternalPairChain/.test(adaptersSrc) && !/function isExternalPairChain\(/.test(adaptersSrc) && /pairChain: l\.chain/.test(adaptersSrc), "the cue-card adapter uses the shared isExternalPairChain and carries pairChain onto the VM");
  check(/vm\.chain \?\? vm\.pairChain \?\? "solana"/.test(cue), "toQuotedLaunch keeps an external pair external — a quoted Ethereum pair never becomes a Solana row");
}

/* ── 6. Static: fee copy never says "on top" ───────────────────────────── */
console.log("\n── 6. No user-visible fee copy says \"on top\" ──");
{
  // Scoped per spec §6.2: fees.ts, the create form's fee lines, TerminalTokenRow
  // FEATURE_INFO, the dashboard fee copy. The Marketing "minted on top of the
  // curve supply" phrasing is about SUPPLY and is allowed, so a line that
  // mentions supply is exempt; a line mentioning a fee, a percentage or the
  // creator is not.
  const SCOPE = [
    "src/lib/launchpad/fees.ts",
    "src/components/launchpad/LaunchCreateInline.tsx",
    "src/components/launchpad/TerminalTokenRow.tsx",
    "src/components/dashboard/DashboardPanels.tsx",
    "src/lib/launchpad/badges.ts",
  ];
  for (const f of SCOPE) {
    const bad = stripComments(read(f))
      .split("\n")
      .map((ln, i) => ({ ln, i }))
      .filter(({ ln }) => /on top/i.test(ln) && /fee|%|creator/i.test(ln) && !/supply/i.test(ln));
    check(bad.length === 0, `${f}: no fee line says "on top"`, bad.map((b) => `L${b.i + 1}: ${b.ln.trim().slice(0, 100)}`).join("\n        "));
  }
  // FEATURE_INFO specifically — the popover a trader reads.
  const row = stripComments(read("src/components/launchpad/TerminalTokenRow.tsx"));
  const infoStart = row.indexOf("export const FEATURE_INFO");
  const infoEnd = row.indexOf("};", infoStart);
  const info = infoStart < 0 ? "" : row.slice(infoStart, infoEnd);
  check(info.length > 0, "TerminalTokenRow FEATURE_INFO was found");
  check(/Cashback:\s*BADGE_INFO\.cashback/.test(info), "FEATURE_INFO.Cashback is BADGE_INFO.cashback (one source: creator fees route to traders)");
  check(/Gold:\s*BADGE_INFO\.gold/.test(info), "FEATURE_INFO.Gold is BADGE_INFO.gold (one source: all creator fees reflect to holders)");
  check(/"Big Red":\s*BADGE_INFO\.bigRed/.test(info) && /"Marketing Allocation":\s*BADGE_INFO\.marketing/.test(info), "and Big Red / Marketing read the same table");
  check(!/"Golden Hour":/.test(info), "FEATURE_INFO carries no standalone \"Golden Hour\" entry (merged into Gold)");
  check(!/on top/i.test(info) && !/Not active|not available/i.test(info), "and FEATURE_INFO never says \"on top\" or \"not available\"");
}

console.log("");
if (failures > 0) {
  console.log(`${failures} failure(s). The badge system drifted.\n`);
  process.exit(1);
}
console.log("Badges hold: one resolver, real flags, one pill, honest copy.\n");
process.exit(0);
