#!/usr/bin/env npx tsx
// The badge system: one resolver, real flags, one chain pill, honest copy.
// docs/TOKEN_CONTRACTS_SPEC.md §6.1 / §6.2; the vocabulary after the fee-split
// pivot is docs/fee-split-pivot-2026-10-11.md §6.1 T4.
//
// ── WHY A GATE ──
// Before this pass five surfaces each carried their own glyph ladder and the
// Terminal board HASHED three contract flags from the mint, so the same token
// wore a different contract on the board, its cue card and its trading view.
// Nothing on screen says "this icon was invented"; a hashed flag and a real
// one render identically. So the rule is enforced, not remembered:
//
//   1. The resolver's rule is executed for every combination that matters —
//      a split present or absent (and partial), the legacy Gold flags, Big Red
//      armed, the orthogonal marketing/agent flags, an equity vs non-equity
//      quote, both chains.
//   2. Static checks pin the data path: no `unit(mint, …)` feature roll under
//      src/, serializeForCard carries `features` with the three split
//      columns, every badge surface reads the badge module, the chain pill is
//      mounted on the five surfaces, and no fee copy says "on top".
//
// Usage: npx tsx scripts/verify-badges.ts        # or: npm run verify:badges

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  AGENT_GLYPH,
  BADGE_INFO,
  CONTRACT_GLYPHS,
  HANDED_OVER_INFO,
  HANDED_OVER_NO_HOUR_INFO,
  HANDED_OVER_RECIPIENT_NOTE,
  MARKETING_GLYPH,
  STOCK_GLYPH,
  badgeChainFrom,
  badgeInfoFor,
  goldHourFeeLabelFor,
  handedOverBadgeInfo,
  handedOverInfo,
  handedOverNoHourInfo,
  legacyGoldSplitFor,
  platformFeeLabelFor,
  resolveTokenBadges,
  sigmaFeeLabelFor,
  splitBadgeInfo,
  splitFromFeatures,
  type BadgeChain,
  type TokenBadgeInput,
} from "../src/lib/launchpad/badges";
import {
  FEE_TIERS,
  TRADE_FEE_LABEL,
  bondingTierFor,
  creatorLegBpsFor,
  feeLabel,
  goldHourTradeFeeLabelFor,
  splitSummaryLabelFor,
  tierGoldHourTradeFeeLabel,
  tierTradeFeeLabel,
  tradeFeeLabelFor,
  computeTradeFeesForTier,
  type LaunchSplitBps,
} from "../src/lib/launchpad/fees";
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

  // A valid split per chain — the founder's worked example on Solana (10 / 20
  // / 20 of 50), its 70-bps twin on Robinhood. The resolver does not check
  // the sum (the chain and the form do); it reads the three columns.
  const SPLIT: Record<BadgeChain, LaunchSplitBps> = {
    solana: { teamBps: 10, devBps: 20, holdersBps: 20 },
    robinhood: { teamBps: 10, devBps: 40, holdersBps: 20 },
  };
  for (const chain of CHAINS) {
    const split = SPLIT[chain];
    const leg = creatorLegBpsFor(chain);
    // The split alone → the Split glyph, the split reported back verbatim.
    const s = resolveTokenBadges({ ...split, chain });
    check(s.contract === "split" && JSON.stringify(s.split) === JSON.stringify(split), `[${chain}] the three split columns → split, the split echoed`);
    // Big Red armed → bigRed, with or without a split (and the split still reported).
    check(resolveTokenBadges({ bigRed: true, chain }).contract === "bigRed", `[${chain}] bigRed alone → bigRed (a legacy Big Red row: no split)`);
    const br = resolveTokenBadges({ ...split, bigRed: true, chain });
    check(br.contract === "bigRed" && JSON.stringify(br.split) === JSON.stringify(split), `[${chain}] split + bigRed → bigRed wins the slot (the flagship; it redirects the dev share), the split still reported beside it`);
    // Legacy Gold reads as the split it is on chain: the whole leg to holders.
    const g = resolveTokenBadges({ gold: true, chain });
    check(g.contract === "split" && JSON.stringify(g.split) === JSON.stringify({ teamBps: 0, devBps: 0, holdersBps: leg }), `[${chain}] legacy gold → split 0 / 0 / ${leg} (the whole leg to holders — what a pre-pivot Gold market pays)`);
    check(resolveTokenBadges({ goldenHour: true, chain }).contract === "split", `[${chain}] legacy goldenHour → the same split reading`);
    check(JSON.stringify(legacyGoldSplitFor(chain)) === JSON.stringify({ teamBps: 0, devBps: 0, holdersBps: leg }), `[${chain}] legacyGoldSplitFor is 0 / 0 / creatorLegBpsFor (${leg})`);
    // A row with its own split AND a stale legacy gold flag: the columns win.
    check(JSON.stringify(resolveTokenBadges({ ...split, gold: true, chain }).split) === JSON.stringify(split), `[${chain}] the row's own columns beat a stale legacy gold flag`);
    // Nothing set — a legacy plain row — is PLAIN: contract null, split null, no glyph.
    const plain = resolveTokenBadges({ chain });
    check(plain.contract === null && plain.split === null, `[${chain}] no columns, no flags → null (a legacy plain row — no contract glyph, no split)`);
    check(
      resolveTokenBadges({ gold: false, bigRed: false, goldenHour: false, chain }).contract === null,
      `[${chain}] all legacy flags false → null (plain)`
    );
    // A PARTIAL split is not a split: one or two columns read as legacy.
    check(resolveTokenBadges({ teamBps: 10, chain }).contract === null && resolveTokenBadges({ teamBps: 10, devBps: 20, chain }).contract === null, `[${chain}] one or two columns → null — a row is a split launch only with all three`);
    check(resolveTokenBadges({ teamBps: null, devBps: null, holdersBps: null, chain }).contract === null, `[${chain}] three NULL columns (a pre-pivot row through the serializer) → null`);
    // Orthogonal flags never change the contract and are reported on their own.
    const withExtras = resolveTokenBadges({ ...split, marketing: true, tokenizedAgent: true, chain });
    check(withExtras.contract === "split" && withExtras.marketing && withExtras.agent, `[${chain}] marketing + agent ride beside the contract, never replace it (a marketing allocation shares the split's composite hook, O1)`);
    const bare = resolveTokenBadges({ ...split, chain });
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
  // splitFromFeatures: the one reader every fee surface shares with the resolver.
  check(
    JSON.stringify(splitFromFeatures({ teamBps: 10, devBps: 20, holdersBps: 20 })) === JSON.stringify(SPLIT.solana) &&
      splitFromFeatures({ teamBps: 10, devBps: 20 }) === null &&
      splitFromFeatures({ teamBps: 10, devBps: 20, holdersBps: null }) === null &&
      splitFromFeatures(null) === null &&
      splitFromFeatures(undefined) === null,
    "splitFromFeatures reads all three numbers or nothing — null for a partial, a NULL column, or no features at all"
  );
  // Exhaustive: every split state × legacy gold × goldenHour × bigRed resolves
  // to the rule, with no exception — and the nothing-set corner resolves to
  // null, not to a default.
  const SPLIT_STATES: Array<LaunchSplitBps | null> = [
    null,
    { teamBps: 10, devBps: 20, holdersBps: 20 },
    { teamBps: 0, devBps: 50, holdersBps: 0 },
    { teamBps: 50, devBps: 0, holdersBps: 0 },
    { teamBps: 0, devBps: 0, holdersBps: 50 },
  ];
  let combos = 0;
  // The grant axis joined 2026-11-06 (Zero Capital, docs/zero-capital-launch-
  // 2026-11-06.md §5.4): a row carrying its grant (3% of final supply) is `zeroCap` unless Big
  // Red is armed (bigRed > zeroCap > split — Big Red redirects money per trade
  // and stays flagship; the grant is a supply fact). The split is reported
  // beside it either way, so expectSplit does not change with the grant.
  for (const split of SPLIT_STATES) for (const gold of [false, true]) for (const bigRed of [false, true]) for (const goldenHour of [false, true]) for (const zeroCapGrant of [null, "30927835051546"]) {
    const input: TokenBadgeInput = { ...(split ?? {}), gold, bigRed, goldenHour, zeroCapGrant, chain: "solana" };
    const expect = bigRed ? "bigRed" : zeroCapGrant ? "zeroCap" : split || gold || goldenHour ? "split" : null;
    const expectSplit = split ?? (gold || goldenHour ? legacyGoldSplitFor("solana") : null);
    const got = resolveTokenBadges(input);
    if (got.contract !== expect || JSON.stringify(got.split) !== JSON.stringify(expectSplit)) {
      check(false, `combination ${JSON.stringify(input)} → ${got.contract} / ${JSON.stringify(got.split)}, expected ${expect} / ${JSON.stringify(expectSplit)}`);
    }
    combos++;
  }
  check(combos === 80, `all ${combos} split/legacy/bigRed/zeroCap combinations follow the rule`);
  // badgeChainFrom: the only non-Solana answer is Robinhood.
  check(badgeChainFrom("robinhood") === "robinhood" && badgeChainFrom("solana") === "solana", "badgeChainFrom maps the two Sigma chains");
  check(badgeChainFrom(undefined) === "solana" && badgeChainFrom(null) === "solana", "and a fixture with no chain is a Solana row");
}

/* ── 2. The glyph set and its copy ─────────────────────────────────────── */
console.log("\n── 2. One glyph per badge, and copy that never says \"on top\" ──");
{
  check(CONTRACT_GLYPHS.split.icon.displayName === "Split" && CONTRACT_GLYPHS.split.tone === "gold", `Split is lucide Split, amber (${CONTRACT_GLYPHS.split.icon.displayName}, ${CONTRACT_GLYPHS.split.tone})`);
  check(CONTRACT_GLYPHS.bigRed.icon.displayName === "Target" && CONTRACT_GLYPHS.bigRed.tone === "rose", "Big Red is Target, rose");
  // Zero Capital joined 2026-11-06 as the third kind: lucide Gift, emerald —
  // the grant is a supply fact, not a fee rule, so it is neither amber nor rose.
  check(CONTRACT_GLYPHS.zeroCap.icon.displayName === "Gift" && CONTRACT_GLYPHS.zeroCap.tone === "green", `Zero Capital is Gift, green (${CONTRACT_GLYPHS.zeroCap.icon.displayName}, ${CONTRACT_GLYPHS.zeroCap.tone})`);
  check(Object.keys(CONTRACT_GLYPHS).sort().join(",") === "bigRed,split,zeroCap", `the contract glyph set is exactly split + bigRed + zeroCap (${Object.keys(CONTRACT_GLYPHS).join(", ")}) — Cashback's HandCoins and Gold's Coins left with their kinds`);
  check(MARKETING_GLYPH.icon.displayName === "Megaphone" && MARKETING_GLYPH.tone === "blue", "Marketing is Megaphone, blue");
  // The split glyph keeps "Split", not "Gold Standard" (docs/pre-launch-
  // marketing-2026-10-17.md §3.1 read-back, checked 2026-10-17): the resolver's
  // `split` is true for EVERY unarmed split row — a holders-0 launch whose Big
  // Red is not armed (Robinhood, or a failed configure_big_red) included — so
  // the label "Gold Standard" would name a Gold launch that pays holders
  // nothing. Relabel only together with a resolver that tells the two apart.
  const holdersZeroUnarmed = resolveTokenBadges({ teamBps: 10, devBps: 40, holdersBps: 0, chain: "solana" });
  check(
    holdersZeroUnarmed.contract === "split" && CONTRACT_GLYPHS.split.label === "Split",
    `a holders-0 unarmed split resolves to the split glyph (${holdersZeroUnarmed.contract}), so its label stays "Split" (${CONTRACT_GLYPHS.split.label}), never "Gold Standard"`
  );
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
  check(
    /divided at creation/i.test(BADGE_INFO.split) && /team wallet/i.test(BADGE_INFO.split) && /\bdev\b/i.test(BADGE_INFO.split) && /holders/i.test(BADGE_INFO.split) && /locked/i.test(BADGE_INFO.split) && BADGE_INFO.split.includes(TRADE_FEE_LABEL),
    `Split generic copy: the creator fee divided at creation between the team wallet, the dev and holders — locked; only the ${TRADE_FEE_LABEL} total applies`
  );
  check(/dev share/i.test(BADGE_INFO.bigRed) && /buyback/i.test(BADGE_INFO.bigRed), "Big Red copy: the DEV share funds the buyback pot (O3 — team and holders paid as usual)");
  check(/burns/i.test(BADGE_INFO.marketing) && !/reverts? to the founder/i.test(BADGE_INFO.marketing), "Marketing copy: an unmet threshold BURNS the allocation (O11) — nothing reverts to the founder");
  check(tradeFeeLabelFor("solana") === TRADE_FEE_LABEL && tradeFeeLabelFor("robinhood") === TRADE_FEE_LABEL, `and the one total label is honest for both chains (${TRADE_FEE_LABEL})`);
  // The ROW-AWARE Split copy: built from the split, never typed.
  const s = { teamBps: 10, devBps: 20, holdersBps: 20 };
  const rowInfo = splitBadgeInfo("solana", s);
  check(
    rowInfo.startsWith(`Creator fee split: ${splitSummaryLabelFor("solana", s)}`) && /locked at creation/i.test(rowInfo) && rowInfo.includes(goldHourTradeFeeLabelFor("solana", s)) && rowInfo.includes(TRADE_FEE_LABEL),
    `the row's Split popover prints its three shares (${splitSummaryLabelFor("solana", s)}), the hour's price (${goldHourTradeFeeLabelFor("solana", s)}) and the total`
  );
  const noHolders = splitBadgeInfo("solana", { teamBps: 10, devBps: 40, holdersBps: 0 });
  check(!/hour/i.test(noHolders) && noHolders.includes(TRADE_FEE_LABEL), "and a split with holders 0 mentions NO hour — such a launch has none");
  // TIER-AWARE (2026-11-16). The total and the hour's price are what a trade
  // costs NOW: with the tier the coin trades at, the sentence says the large
  // pool's figures; without one, the bonding stage's, as before.
  {
    const large = FEE_TIERS.dex_large;
    const largeInfo = splitBadgeInfo("solana", s, large);
    check(
      largeInfo ===
        "Creator fee split at this pool's size: team 0.01% · dev 0.02% · holders 0.02% — the proportions locked at creation, no setter. Inside the creator's hour the holders share is waived and trading costs 0.28%. The total is 0.30% while the pool stays this large, and never above 1.30%." &&
        largeInfo.includes(tierTradeFeeLabel(large)) && largeInfo.includes(tierGoldHourTradeFeeLabel(large, s)) && !largeInfo.includes(splitSummaryLabelFor("solana", s)) && !largeInfo.includes(goldHourTradeFeeLabelFor("solana", s)) && !/never rises/.test(largeInfo) &&
        splitBadgeInfo("solana", s, FEE_TIERS.dex_standard) === rowInfo && badgeInfoFor("split", "solana", s, large) === largeInfo &&
        splitBadgeInfo("solana", s, FEE_TIERS.nonplatform_solana) === rowInfo,
      `the row's Split popover is tier-aware: on a large pool it prints THAT pool's cuts (0.01 / 0.02 / 0.02, never the bonding shares beside a 0.30% total), ${tierGoldHourTradeFeeLabel(large, s)} in the hour and a total of ${tierTradeFeeLabel(large)} "while the pool stays this large" (the tier snaps back, so never "never rises"); on the standard pool, and on a tier with no creator fee, it is the bonding sentence`
    );
    // A HANDED-OVER coin: the total is the tier's, or it is not printed.
    const anyPct = /\d+(\.\d+)?%/;
    check(
      !anyPct.test(HANDED_OVER_INFO) && !anyPct.test(HANDED_OVER_NO_HOUR_INFO) && HANDED_OVER_INFO === handedOverInfo() && HANDED_OVER_NO_HOUR_INFO === handedOverNoHourInfo() &&
        handedOverInfo(tierTradeFeeLabel(large)).includes(`the ${tierTradeFeeLabel(large)} total is unchanged`) && !handedOverInfo(tierTradeFeeLabel(large)).includes(TRADE_FEE_LABEL) &&
        handedOverNoHourInfo(tierTradeFeeLabel(large)).includes(`the ${tierTradeFeeLabel(large)} total is unchanged at every hour`) &&
        handedOverBadgeInfo("split") === HANDED_OVER_INFO && handedOverBadgeInfo("split", large) === handedOverInfo(tierTradeFeeLabel(large)) &&
        handedOverBadgeInfo("zeroCap", large).endsWith(handedOverInfo(tierTradeFeeLabel(large))),
      `the handed-over sentences never state the bonding total on their own: with a tier they say ITS total (${tierTradeFeeLabel(large)} on a large pool), with none they print no figure at all`
    );
    // "A fee sharing list": the handover is known, the lock is not.
    check(
      !/locked fee sharing list/i.test(HANDED_OVER_INFO) && !/locked fee sharing list/i.test(HANDED_OVER_NO_HOUR_INFO) && !/locked/i.test(HANDED_OVER_RECIPIENT_NOTE) &&
        !/locked fee sharing list/.test(stripComments(read("src/components/gold/GoldRewardsBlock.tsx"))) &&
        !/locked fee sharing list/.test(stripComments(read("src/components/dashboard/DashboardPanels.tsx"))),
      "and a surface that knows only the handover says \"a fee sharing list\", never a \"locked\" one (a handed-over config can exist with its list not yet locked)"
    );
    // WHERE THE SHARE SCREEN SITS ON THE DASHBOARD (founder, 2026-11-16): in
    // its own "Fee sharing" tab, directly after Gold — one door to an
    // irreversible lock — and NOT in the Big Red tab, which keeps main's
    // layout. The loading skeleton mirrors the pill count by hand.
    {
      const panels = stripComments(read("src/components/dashboard/DashboardPanels.tsx"));
      const fnBody = (name: string) => {
        const at = panels.search(new RegExp(`(?:export )?function ${name}\\(`));
        if (at < 0) return "";
        const next = panels.slice(at + 1).search(/\n(?:export )?function \w+\(/);
        return next < 0 ? panels.slice(at) : panels.slice(at, at + 1 + next);
      };
      const tabs = stripComments(read("src/components/dashboard/DashboardTabs.tsx"));
      const view = stripComments(read("src/components/dashboard/DashboardView.tsx"));
      const skeleton = stripComments(read("src/app/(app)/dashboard/loading.tsx"));
      const keys = [...tabs.matchAll(/\{ key: "(\w+)", label: "([^"]+)"/g)].map((m) => `${m[1]}=${m[2]}`);
      check(
        (panels.match(/<FeeShareSetup\b/g) ?? []).length === 1 &&
          /<FeeShareSetup\b[^>]*surface="dashboard"[^>]*hideTitle/.test(fnBody("FeeSharingPanel")) &&
          !/onChainChange/.test(fnBody("FeeSharingPanel")) &&
          fnBody("BigRedPanel") !== "" && fnBody("BigRedCard") !== "" && ["BigRedPanel", "BigRedCard", "SolanaBigRedCard", "RobinhoodBigRedCard", "PreviewBigRedCard"].every((f) => !/FeeShar/.test(fnBody(f))) &&
          /\{tab === "feesharing" && \(\s*<PerTokenPanel[\s\S]{0,200}?<FeeSharingPanel\b/.test(view),
        "the dashboard mounts the share screen ONCE, in FeeSharingPanel (the Fee sharing tab, through PerTokenPanel, title in the tab's header, no cross-tab callback) and not in BigRedPanel"
      );
      check(
        keys.join(" ") ===
          "overview=Overview tokens=My launches membership=Membership liquidity=Pools bigred=Big Red gold=Gold feesharing=Fee sharing earnings=Earnings engagement=Engagement contracts=Contracts tools=Tools" &&
          /\{ key: "feesharing", label: "Fee sharing" \},/.test(tabs) &&
          (skeleton.match(/<div className="h-9 w-\d+ shrink-0 rounded-xl bg-\[#1e221e\]" \/>/g) ?? []).length === keys.length,
        `the Fee sharing tab sits directly after Gold, a plain pill (no dot), the other ten keys and labels unmoved, and the loading skeleton has one pill per tab (${keys.length})`
      );
    }
  }
  check(badgeInfoFor("split", "solana", s) === rowInfo && badgeInfoFor("split", "solana", null) === BADGE_INFO.split && badgeInfoFor("bigRed", "solana", s) === BADGE_INFO.bigRed, "badgeInfoFor picks the row-aware sentence for a split with its row, the generic table otherwise");
  // The hour's price, holders-dependent (O4): total − the HOLDERS share with a
  // split; the legacy whole-leg hour (lp + Sigma) for a pre-pivot Gold row.
  for (const c of ["solana", "robinhood"] as const) {
    const t = bondingTierFor(c);
    const split = c === "solana" ? s : { teamBps: 10, devBps: 40, holdersBps: 20 };
    check(
      goldHourFeeLabelFor(c, split) === feeLabel(t.totalBps - split.holdersBps) && goldHourFeeLabelFor(c, split) === goldHourTradeFeeLabelFor(c, split),
      `[${c}] the hour prices the total less the HOLDERS share with a split (${goldHourFeeLabelFor(c, split)})`
    );
    check(goldHourFeeLabelFor(c, { teamBps: 0, devBps: creatorLegBpsFor(c), holdersBps: 0 }) === tradeFeeLabelFor(c), `[${c}] and the full total when holders is 0 — no hour`);
    check(goldHourFeeLabelFor(c) === feeLabel(t.split.lp + t.split.house), `[${c}] and without a split the LEGACY whole-leg hour: lp + Sigma (${goldHourFeeLabelFor(c)}) — a pre-pivot Gold market`);
    check(sigmaFeeLabelFor(c) === platformFeeLabelFor(c), `[${c}] the hour's Sigma-take rule equals fees.ts platformFeeLabelFor (${sigmaFeeLabelFor(c)})`);
  }
  // No typed percentage in the module's copy — only labels.
  const badgesSrc = stripComments(read("src/lib/launchpad/badges.ts"));
  check(!/\b\d+(\.\d+)?%/.test(badgesSrc.replace(/20\/80 to 80\/20/g, "")), "badges.ts types no percentage of its own (every rate is a fees.ts label)");
  check(!/airdrop/i.test(Object.values(BADGE_INFO).join(" ")), "and the word \"airdrop\" appears in no badge copy (the marketing card carries the founder's airdrop copy; the badge popover does not)");
  // Moved 2026-11-06 by design: `zeroCap` is the third member (Zero Capital's
  // grant), the retired Cashback kind still named nowhere.
  check(/export type TokenContractBadge = "split" \| "bigRed" \| "zeroCap";/.test(badgesSrc) && !/cashback/i.test(badgesSrc), "and the vocabulary is `split | bigRed | zeroCap` with the retired kind not named anywhere in the module");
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
  check(rolls.length === 0, "no `unit(mint, 2x1)` feature roll survives (the five salts that seeded the retired kind/bigRed/goldenHour/agent/pairUsdc)", rolls.join(", "));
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
  // terminalData's fold reads the launch object — the three split columns included.
  const td = stripComments(read("src/components/launchpad/terminalData.ts"));
  check(/features:\s*featuresFromLaunch\(launch\)/.test(td), "terminalData folds features FROM THE LAUNCH OBJECT (featuresFromLaunch)");
  check(!/features:\s*\{[^}]*unit\(/.test(td), "and its features literal has no unit() roll");
  check(/teamBps: typeof f\?\.teamBps === "number" \? f\.teamBps : undefined/.test(td) && /holdersBps: typeof f\?\.holdersBps === "number"/.test(td), "and it carries the split columns as numbers-or-absent — never a default of zeros (a split that pays nobody)");
  // The screener fixture universe rolls none either; its Sigma fixtures carry
  // the ONE constant demo split rather than a rolled one.
  const dsd = stripComments(read("src/components/launchpad/dexScreenerData.ts"));
  check(!/hash\(t \+ ":contract"\)/.test(dsd) && !/hash\(t \+ ":usdc"\)/.test(dsd), "dexScreenerData rolls no contract perk or USDC pair off the ticker hash");
  check(/resolveTokenBadges\(/.test(dsd), "and its rows' features come from the resolver (featuresFor)");
  check(/contract: TokenContractBadge \| null/.test(dsd) && /split: LaunchSplitBps \| null/.test(dsd), "and the row's contract union is the resolver's (split | bigRed) with the resolver's split beside it");
  check(/export const DEMO_FIXTURE_SPLIT = \{ teamBps: 10, devBps: 20, holdersBps: 20 \} as const;/.test(dsd) && /features: \{ \.\.\.DEMO_FIXTURE_SPLIT \}/.test(dsd), "and every fixture Sigma row carries the founder's ONE worked split (10 / 20 / 20), never a rolled one");
  // serializeForCard returns features with the split columns.
  const ser = stripComments(read("src/lib/launchpad/serialize.ts"));
  check(/features:\s*\{/.test(ser) && /quoteAssetKey:/.test(ser), "serializeForCard returns `features` and `quoteAssetKey`");
  check(/teamBps: splitColumn\(row, "teamBps"\)/.test(ser) && /devBps: splitColumn\(row, "devBps"\)/.test(ser) && /holdersBps: splitColumn\(row, "holdersBps"\)/.test(ser), "and stamps the three split columns off the TokenLaunch row (splitColumn — numbers or absent)");
  check(/gold: row\.gold/.test(ser) && /goldenHour: row\.goldenHour/.test(ser), "and still reads the legacy gold AND goldenHour flags off the row");
  check(!/cashback/i.test(ser), "and no longer serializes the retired flag (the column stays in the schema, dead)");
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
  // And the board route puts the key and the split columns on the wire where the mapper reads them.
  const board = stripComments(read("src/app/api/terminal/board/route.ts"));
  check(/quoteAssetKey:\s*row\.quoteAssetKey/.test(board), "/api/terminal/board serializes quoteAssetKey off the TokenLaunch row");
  check(/teamBps: splitColumn\(row, "teamBps"\)/.test(board) && /holdersBps: splitColumn\(row, "holdersBps"\)/.test(board), "and the three split columns, through the same reader the serializer uses");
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
  // And none of them keeps a private ladder on the raw flags, the retired
  // clock glyph, or the retired kind.
  const LADDER = /features\.goldenHour\s*\?/;
  for (const s of SURFACES) {
    const src = stripComments(read(s.file));
    check(!LADDER.test(src), `${s.file} has no private goldenHour-first ladder`);
    check(!/\bAlarmClock\b/.test(src), `${s.file} no longer draws the Golden Hour clock`);
    check(!/cashback/i.test(src), `${s.file} does not name the retired kind`);
  }
  // The fee surfaces divide the leg by the SAME split the resolver reads —
  // never a re-derivation from the raw row — and the Split tile's copy is
  // the row's own (badgeInfoFor), never the generic sentence.
  const row = stripComments(read("src/components/launchpad/TerminalTokenRow.tsx"));
  check(/\{ hasReferrer: true, split: splitFromFeatures\(features\) \}/.test(row), "TerminalTokenRow prices the trade with the row's split (splitFromFeatures) — the popover rows and the glyph agree");
  check(/desc=\{badgeInfoFor\(badges\.contract, badges\.chain, badges\.split, tradeFee\.tier\)\}/.test(row), "and its contract glyph's popover is row-aware (badgeInfoFor) and priced at the row's own tier, not the bonding stage");
  const dex = stripComments(read("src/components/launchpad/DexScreener.tsx"));
  check(/\{ hasReferrer: true, split: row\.features\.split \}/.test(dex), "DexScreener prices the trade with the joined row's split");
  check(/badgeInfoFor\(contract, badgeChainFrom\(row\.chain\), row\.features\.split\)/.test(dex), "and its contract tile's popover is row-aware (badgeInfoFor)");
  const ttv = stripComments(read("src/components/launchpad/TokenTradingView.tsx"));
  check(/badgeInfoFor\(badges\.contract, badges\.chain, badges\.split, tileTier\)/.test(ttv) && /handedOverBadgeInfo\(badges\.contract, tileTier\)/.test(ttv) && /const tileTier = contractTier\.known \? contractTier\.tier : null;/.test(ttv), "TokenTradingView's contract tile copy is row-aware (badgeInfoFor) and tier-aware: it prints a total only from a chain-read tier (`known`), never the bonding constant on an unread pool");
  check(/split=\{splitFromFeatures\(entry\.features\)\}/.test(ttv), "and it hands the row's split to GoldRewardsBlock, so the rewards copy prices the HOLDERS share");
  const rail = stripComments(read("src/components/launchpad/TrendingCueRail.tsx"));
  check(/\(entryBadges\(e\)\.split\?\.holdersBps \?\? 0\) > 0/.test(rail), "the Gold rail is every launch whose split pays holders a share (holdersBps > 0), read through the resolver");
  // The dashboard chips: one contract chip from the resolver, and an HONEST
  // plain state for a legacy row with nothing set. "No add-ons" stays
  // forbidden for a different reason: the add-ons (Degen, Whitelist, Agent,
  // Stock pair) are orthogonal to the contract, so a plain launch may well
  // have some.
  const dash = stripComments(read("src/components/dashboard/DashboardPanels.tsx"));
  check(!/No add-ons/.test(dash), "the dashboard chips have no \"No add-ons\" state — the add-ons are orthogonal to the (possibly absent) contract");
  check(/CONTRACT_GLYPHS\[badges\.contract\]\.label/.test(dash), "and the contract chip's label is the resolver's");
  check(
    /badges\.contract\s*\?\s*CONTRACT_GLYPHS\[badges\.contract\]\.label\s*:\s*"Plain"/.test(dash),
    "and a legacy row with nothing set renders the honest \"Plain\" chip — gated on the resolver's null, never a fallthrough to a kind"
  );
  check(/teamBps: features\.teamBps,\s*devBps: features\.devBps,\s*holdersBps: features\.holdersBps,/.test(dash), "and the chips hand the three split columns to the resolver");
  check(/const goldSplit = splitFromFeatures\(launch\.features\);/.test(dash) && /tierHoldersFeeLabel\(tier, goldSplit\)/.test(dash) && /tierGoldHourTradeFeeLabel\(tier, goldSplit\)/.test(dash), "and the Gold panel's copy prices the HOLDERS share and the hour from the row's split (legacy whole-leg copy only without one)");
  check(!/\bairdrop\b/i.test(dash), "and the dashboard chips never say \"airdrop\"");
  // GoldRewardsBlock: split-aware copy, no typed rate.
  const gold = stripComments(read("src/components/gold/GoldRewardsBlock.tsx"));
  check(/split \? tierHoldersFeeLabel\(tier, split\) : tierCreatorFeeLabel\(tier\)/.test(gold) && /split \? tierGoldHourTradeFeeLabel\(tier, split\) : tierCreatorLegWaivedFeeLabel\(tier\)/.test(gold), "GoldRewardsBlock prices what reflects and the hour from the row's split, falling back to the legacy whole leg");
  // THE TIER, NOT THE CURVE (2026-11-15). Both surfaces describe a LIVE coin,
  // so every rate they print is priced at the tier its pool is in
  // (useLaunchFeeTier). They used to price off the bonding tier and told a
  // large-pool trader "0.80% instead of 1.30%" where the chain charges 0.25%
  // instead of 0.30%. The bonding-only helpers must not come back on the
  // Solana path of either file.
  check(
    /const tier = useLaunchFeeTier\(/.test(gold) && /const tier = useLaunchFeeTier\(/.test(dash),
    "and both Gold surfaces resolve the tier the coin TRADES at (useLaunchFeeTier), not the bonding tier"
  );
  check(
    !/handedOverHourFeeLabelFor/.test(gold) && !/handedOverHourFeeLabelFor/.test(dash) &&
      !/goldHourFeeLabelFor\(launch\.chain/.test(dash) && !/holdersFeeLabelFor\(launch\.chain/.test(dash) &&
      !/goldHourFeeLabelFor\(badgeChain,/.test(gold) && !/holdersFeeLabelFor\(feeChain,/.test(gold),
    "and neither prices a live Solana coin's hour or holders share with a bonding-tier label"
  );
  // ⚠️ THIS PIN SAID THE OPPOSITE UNTIL 2026-11-15, AND WAS RIGHT THEN. It
  // required `pool.largeCap ? dex_large : dex_standard` and refused the word
  // "marketCap" in the hook: "that tier is the pool's own flag — never a
  // market-cap guess". While a stored flag decided the fee, a market cap in
  // this hook WAS a guess. The program no longer reads that flag
  // (docs/fee-split-pivot-2026-10-11.md §6.10): on every swap it derives the
  // tier from the pool's PRE-TRADE reserves and the mint's live supply against
  // a compiled lamport line. So the honest hook is now the one that reproduces
  // THAT — and the dishonest ones are (a) the stored `largeCap` byte, which
  // prices nothing, and (b) a USD market cap, which the chain cannot see.
  // THE FEES TAB FOLLOWS THE SPLIT AND THE HOUR (2026-11-16). On a coin that
  // is NOT handed over the tab used to print the whole creator leg as one row
  // and 1.30% at every hour. It now divides the leg by the row's locked split
  // (the same splitFromFeatures the board row and the rewards block read) and,
  // inside the creator's hour the CHAIN holds, takes the waived holders share
  // off the rate — on every tier.
  {
    const ttv = stripComments(read("src/components/launchpad/TokenTradingView.tsx"));
    const panel = ttv.slice(ttv.indexOf("export function FeesPanel("), ttv.indexOf("function FeeBreakdownRow("));
    check(ttv.indexOf("export function FeesPanel(") >= 0 && ttv.indexOf("function FeeBreakdownRow(") > ttv.indexOf("export function FeesPanel("), "the Fees tab pins read FeesPanel's own body (both markers found, in order)");
    check(/const splitInHour = !handedOver && splitHour\.inHour;/.test(panel) && /: splitInHour\s*\? computeTradeFeesForTier/.test(panel) && /const amounts = computeTradeFeeAmounts\(volumeUsd, breakdown\);/.test(panel), "the in-hour rate is applied only while the chain's hour runs on a coin that is not handed over, and the 24h dollar figures stay priced at the ordinary breakdown");
    // THE SHARED FEE POPOVER (board row Fast Buy, DEX screener Buy) does the
    // same — while it is open, and only then: a board of rows costs no reads.
    const rowSrc = stripComments(read("src/components/launchpad/TerminalTokenRow.tsx"));
    const pop = rowSrc.slice(rowSrc.indexOf("export function FeeHoverPopover("), rowSrc.indexOf("function FeeBreakdown("));
    const body = rowSrc.slice(rowSrc.indexOf("function FeeBreakdown("));
    check(rowSrc.indexOf("export function FeeHoverPopover(") >= 0 && rowSrc.indexOf("function FeeBreakdown(") > rowSrc.indexOf("export function FeeHoverPopover("), "the fee popover pins read FeeHoverPopover's own body (both markers found, in order)");
    check(
      /useHandover\(open \? mint : null\)/.test(pop) &&
        /useLaunchGoldHour\(\s*open \? mint : null,\s*feeChainOfTier\(rowTradeFee\.tier\),\s*open && !handover\.handedOver && !!rowSplit && rowSplit\.holdersBps > 0\s*\)/.test(pop) &&
        /splitHour\.inHour && rowSplit\s*\? computeTradeFeesForTier\(rowTradeFee\.tier, \{ hasReferrer: rowTradeFee\.hasReferrer, split: rowSplit, goldHour: true \}\)/.test(pop) &&
        /const liveTotalBps = fee\.totalBps - r\.waived;/.test(body) && /\{feeLabel\(liveTotalBps\)\}/.test(body) && !/\{feeLabel\(fee\.totalBps\)\}/.test(body) &&
        /row\.key === "holders" && r\.waived > 0 && "line-through/.test(body) &&
        body.includes('label: fee.split || fee.tier.referralInsideCreator ? "Team wallet" : "Referral",'),
      "the shared fee popover asks the chain's hour only while open, on a coin that is not handed over and has a holders share; inside it the headline is the total less the waived holders share and that share's figure is struck through; a split's team share is named Team wallet on every tier, the large pool included"
    );
    const dex = stripComments(read("src/components/launchpad/DexScreener.tsx"));
    check(/<FeeHoverPopover\s+ticker=\{launch\.ticker\}\s+tradeFee=\{tradeFee\}\s+mint=\{row\.isSigma \? launch\.mint : undefined\}/.test(dex) && /\{ hasReferrer: true, split: row\.features\.split \}/.test(dex), "and the DEX screener's Buy column goes through that same popover with the row's split and, for a Sigma launch only, its mint");
    const hourHook = stripComments(read("src/lib/gold/useLaunchGoldHour.ts"));
    check(
      /const split = handedOver \? null : splitFromFeatures\(entry\.features\);/.test(panel) &&
        /useLaunchGoldHour\(launch\.mint, feeChain, !handedOver && !!split && split\.holdersBps > 0\)/.test(panel) &&
        /computeTradeFeesForTier\(tier, \{ hasReferrer: false, split, goldHour: true \}\)/.test(panel) &&
        /const liveTotalBps = liveBreakdown\.totalBps - liveBreakdown\.recipients\.waived;/.test(panel) &&
        (panel.match(/feeLabel\(liveTotalBps\)/g) ?? []).length === 2 && !/feeLabel\(liveBreakdown\.totalBps\)/.test(panel) &&
        /breakdown\.recipients\.team > 0/.test(panel) && /breakdown\.recipients\.holders > 0/.test(panel),
      "the token page's Fees tab divides a not-handed-over coin's creator leg by its locked split (dev / team wallet / holders rows) and prints the LIVE rate — the total less the holders share while the creator's hour runs — in both the chip and the footer"
    );
    check(
      /readGoldConfig\(goldConnection\(\), mintPk\)/.test(hourHook) && /functionName: "goldHourUtc"/.test(hourHook) && /isGoldHour\(nowSecs, hourUtc\)/.test(hourHook) && /h <= MAX_HOUR_UTC/.test(hourHook) && !/goldHourUtc\s*\?\?|launch\.goldHourUtc/.test(hourHook),
      "and that hour is the CHAIN's (the mint's GoldConfig on Solana, the Gold token's goldHourUtc() on Robinhood; 255 reads as no hour) — never the launch row's mirror"
    );
    const s3 = { teamBps: 10, devBps: 20, holdersBps: 20 };
    const live = (tier: (typeof FEE_TIERS)[keyof typeof FEE_TIERS], goldHour: boolean) => {
      const b = computeTradeFeesForTier(tier, { hasReferrer: false, split: s3, goldHour });
      return b.totalBps - b.recipients.waived;
    };
    check(
      live(FEE_TIERS.bonding, false) === 130 && live(FEE_TIERS.bonding, true) === 110 && live(FEE_TIERS.dex_standard, true) === 110 && live(FEE_TIERS.dex_large, false) === 30 && live(FEE_TIERS.dex_large, true) === 28 &&
        live(FEE_TIERS.bonding, true) === 130 - 20 && computeTradeFeesForTier(FEE_TIERS.bonding, { hasReferrer: false, split: { teamBps: 0, devBps: 50, holdersBps: 0 }, goldHour: true }).recipients.waived === 0,
      "executed: a 10/20/20 split costs 1.30% outside the hour and 1.10% inside it on the curve and the standard pool, 0.30% and 0.28% past the cliff; a split with no holders share waives nothing"
    );
  }
  {
    const tierHook = stripComments(read("src/lib/launchpad/useLaunchFeeTier.ts"));
    const poolState = stripComments(read("src/lib/solana/dexPoolState.ts"));
    const decode = stripComments(read("src/lib/solana/dexPoolDecode.ts"));
    check(
      /fetchDexPoolState\(getConnection\(\), key\)/.test(tierHook) &&
        /state\.largeTier \? FEE_TIERS\.dex_large : FEE_TIERS\.dex_standard/.test(tierHook) && /!pool\.graduated/.test(tierHook),
      "and that tier is the RESERVE-DERIVED one: the hook reads the pool together with the mint's supply (fetchDexPoolState) and prices by `state.largeTier` — bonding until the pool is graduated"
    );
    check(
      !/\.largeCap\b/.test(tierHook) && !/marketCapUsd|MARKET_CAP_USD|resolveDexTier/.test(tierHook),
      "never the pool's stored large_cap byte (it prices nothing any more) and never a USD market-cap guess (the chain compares lamports)"
    );
    check(
      /dexPoolState\(pool, decodeMintSupply\(mintAcc\?\.data\), isQuotePool\)/.test(poolState) &&
        /const isQuotePool = !!poolQuoteAcc && poolQuoteAcc\.data\.length > 0;/.test(poolState) &&
        /largeTier: poolIsLargeCap\(pool, supply, isQuotePool\)/.test(decode) &&
        /if \(!pool\.graduated \|\| isQuotePool \|\| supply === null\) return false;\s*return isLargeCap\(supply, pool\.solReserves, pool\.tokenReserves\);/.test(decode) &&
        /if \(solReserves <= 0n \|\| tokenReserves <= 0n\) return false;\s*return supply \* solReserves >= LARGE_TIER_MARKET_CAP_LAMPORTS \* tokenReserves;/.test(decode),
      "`largeTier` is the program's own rule: supply × SOL reserves ≥ the line × token reserves (cross-multiplied, equality is LARGE), only for a graduated pool that is not a pair pool, from the mint's LIVE supply read with the pool"
    );
    const programLine = /pub const LARGE_TIER_MARKET_CAP_LAMPORTS: u64 = ([0-9_]+);/.exec(stripComments(read("programs/sigma-dex/src/constants.rs"), ".rs"))?.[1]?.replace(/_/g, "") ?? null;
    const clientLine = /export const LARGE_TIER_MARKET_CAP_LAMPORTS = ([0-9_]+)n;/.exec(decode)?.[1]?.replace(/_/g, "") ?? null;
    check(
      programLine !== null && programLine === "170455000000000" && clientLine === programLine,
      `and the line it compares against is the program's, mirrored to the lamport: LARGE_TIER_MARKET_CAP_LAMPORTS = ${clientLine} (sigma-dex: ${programLine}) — 170,455 SOL`
    );
  }
  check(!/\b0\.[58]%/.test(gold) && !/\b1\.3%/.test(gold), "and types no rate of its own (the 0.5% / 0.8% / 1.3% literals are gone)");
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
    { file: "src/components/launchpad/TokenTradingView.tsx", min: 1, why: "trading view header art" },
  ];
  for (const m of MOUNTS) {
    const src = stripComments(read(m.file));
    const n = (src.match(/<ChainPill\b/g) ?? []).length;
    check(n >= m.min, `${m.file}: <ChainPill> mounted ${n}× (${m.why}, needs ≥ ${m.min})`);
  }
  // The DEX row's corner is the POOL PAIR, not the chain (founder 2026-10-23,
  // beta item 18: the far-left plate already carries the chain). It wears the
  // ChainPill's corner class so the geometry is unchanged.
  {
    const dex = stripComments(read("src/components/launchpad/DexScreener.tsx"));
    // Founder 2026-10-24: the corner is the CHAIN badge again (the far-left
    // plate is gone), the pool pair rides its hover. Still the ChainPill
    // corner slot, still no <ChainPill>.
    check(!/<ChainPill\b/.test(dex) && /<DexChainBadge row=\{row\} compact=\{compact\} \/>/.test(dex) && /function DexChainBadge\(/.test(dex) && /CHAIN_PILL_CORNER_CLASS/.test(dex) && !/PairPill/.test(dex), "DexScreener: the row's corner is the chain badge in the ChainPill corner slot, the pool pair in its hover (no <ChainPill>, no PairPill)");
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
  check(!/DexChainPlate/.test(dexScreener) && /const src = meta\.src \?\? VENDOR_CHAIN_ICON\[chain\] \?\? null;/.test(dexScreener) && /chain === "ethereum" \? \(\s*<EthereumChainLogo/.test(dexScreener) && !/\.slice\(0, 1\)/.test(dexScreener.slice(dexScreener.indexOf("function DexChainBadge("), dexScreener.indexOf("function DexAvatar("))), "and the badge is always a chain's LOGO — the uploaded plate, Ethereum's inline mark, or the vendor's chain icon; never a letter, never another chain's image");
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
  check(/teamBps: feat\.teamBps,\s*devBps: feat\.devBps,\s*holdersBps: feat\.holdersBps,/.test(adaptersSrc), "and the adapter carries the three split columns onto the VM, so a quoted card wears the same Split glyph");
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
    "src/components/gold/GoldRewardsBlock.tsx",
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
  check(/Split:\s*BADGE_INFO\.split/.test(info), "FEATURE_INFO.Split is BADGE_INFO.split (one source: the creator fee divided team / dev / holders)");
  check(!/Cashback:/.test(info) && !/\bGold:/.test(info), "and it carries no Cashback or Gold entry — neither is a kind any more (Gold is the holders destination of every split)");
  // 2026-10-17 — MOVED BY DESIGN (the founder's retitle, docs/pre-launch-
  // marketing-2026-10-17.md §3.8). This pinned the literal key
  // "Marketing Allocation"; the label is now "Pre-launch marketing", and BOTH
  // string-keyed lookups (this table and TokenTradingView's) are keyed by the
  // glyph's own label so a future retitle cannot leave a popover with no
  // sentence — a Record<string, string> miss is undefined, never a type error.
  check(/"Big Red":\s*BADGE_INFO\.bigRed/.test(info) && /\[MARKETING_GLYPH\.label\]:\s*BADGE_INFO\.marketing/.test(info), "and Big Red / Pre-launch marketing read the same table (the marketing entry keyed by [MARKETING_GLYPH.label], never a literal)");
  check(MARKETING_GLYPH.label === "Pre-launch marketing", `the marketing glyph's label is the founder's title, sentence case ("${MARKETING_GLYPH.label}")`);
  const ttvInfo = stripComments(read("src/components/launchpad/TokenTradingView.tsx"));
  check(/glyphTile\(MARKETING_GLYPH, FEATURE_INFO\[MARKETING_GLYPH\.label\]\)/.test(ttvInfo), "and TokenTradingView looks its marketing tile's sentence up by MARKETING_GLYPH.label, never a literal");
  // No user-facing "Marketing Allocation" survives anywhere under src/: code
  // identifiers keep `marketing` (MarketingAllocationConfig, the error names —
  // no space, so they never match), comments may keep history, but no string
  // or JSX text names the old title.
  const oldTitle = SRC.filter((f) => /Marketing Allocation/.test(stripComments(read(f))));
  check(oldTitle.length === 0, "no file under src/ prints the old title \"Marketing Allocation\" outside a comment", oldTitle.join(", "));
  check(!/"Golden Hour":/.test(info), "FEATURE_INFO carries no standalone \"Golden Hour\" entry");
  check(!/on top/i.test(info) && !/Not active|not available/i.test(info), "and FEATURE_INFO never says \"on top\" or \"not available\"");
  // The breakdown rows read the split's names.
  check(/\{ key: "dev", label: "Dev", bps: r\.dev/.test(row) && /key: "holders",\s*label: "Holders"/.test(row) && /key: "team",/.test(row) && !/key: "cashback"/.test(row), "the fee breakdown's creator-leg rows are Dev / Holders / Team wallet — the split's names — and the retired rebate row is gone");
}

console.log("");
if (failures > 0) {
  console.log(`${failures} failure(s). The badge system drifted.\n`);
  process.exit(1);
}
console.log("Badges hold: one resolver, real flags, one pill, honest copy.\n");
process.exit(0);
