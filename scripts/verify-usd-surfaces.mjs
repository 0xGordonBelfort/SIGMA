#!/usr/bin/env node
// Phase 7 gate — no raw native unit reaches the eye on any surface this branch
// added, and the create-screen promise stays true.
//
// ── WHY A SCRIPT AND NOT A CODE REVIEW ──
// The USD rule has been broken three times in this repo's history by code that
// looked fine in review: a hardcoded "~$0.01" network fee, a portfolio row
// rendering "-7.6 ◎" through a flag-independent path, and a create screen
// promising that network costs were included when nothing added them. Each was
// found by an audit long after it shipped. A grep that runs on every commit is
// worth more than another careful reading.
//
// Usage: node scripts/verify-usd-surfaces.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

/** Strip comments so a WARNING about native units is not mistaken for one.
 *
 *  Line comments are stripped wherever they START, not only at the beginning of
 *  a line — JSX puts them mid-expression (`? // WAS: …`), and a line-anchored
 *  version silently missed exactly those. The `[^:]` guard keeps `https://`
 *  intact, which is the one place a bare `//` legitimately appears inside a
 *  string in these files. */

// Surfaces this branch added or changed that a user can actually see.
const USER_FACING = [
  "src/components/collections/CreateCollectionModal.tsx",
  "src/components/launchpad/LaunchCreateInline.tsx",
  "src/app/api/treasury/summary/route.ts",
  "src/app/api/launchpad/chains/route.ts",
  "src/app/api/mint/chains/route.ts",
  // The list omitted every price WRITER this branch added — and a writer that
  // puts a native figure in a USD column is the same defect as a component
  // that renders one, arriving one step earlier.
  "src/lib/evm/indexMarkets.ts",
  "src/lib/treasury/report.ts",
  "src/app/api/terminal/board/route.ts",
];

console.log("\n── 1. No raw native AMOUNT is rendered ──");
// Formatters that turn wei/lamports into a human number. If one of these is
// called in a component, something native is about to be displayed.
const FORMATTERS = /\b(formatEther|formatUnits|parseEther|parseUnits|lamportsToSol|formatSol)\s*\(/;
for (const f of USER_FACING) {
  const src = stripComments(read(f));
  check(!FORMATTERS.test(src), `${f}: no native formatter called`, src.match(FORMATTERS)?.[0]);
}

console.log("\n── 2. No native ticker or glyph in rendered strings ──");
// A chain NAME in a picker is allowed — that is the user choosing where their
// contract lives. A native ticker in a PRICE is not. These patterns target the
// second: a symbol adjacent to a number or interpolation.
const TICKER_IN_VALUE = /\$\{[^}]*\}\s*(ETH|SOL|BNB|HYPE|wei|gwei|lamports)\b|\b\d+(\.\d+)?\s*(ETH|SOL|BNB|HYPE)\b|◎|Ξ/;
for (const f of USER_FACING) {
  const src = stripComments(read(f));
  const hit = src.match(TICKER_IN_VALUE);
  check(!hit, `${f}: no native ticker beside a value`, hit ? `matched: ${hit[0]}` : undefined);
}

console.log("\n── 3. The create-screen gas promise stays honest ──");
// Comments are stripped FIRST. The modal deliberately documents the removed
// claim ("WAS: Network costs are included…") so the next person does not
// reintroduce it; that note is the opposite of a regression, and a check that
// flagged it would train people to delete the explanation.
const modal = stripComments(read("src/components/collections/CreateCollectionModal.tsx"));
check(
  !/Network costs are included/.test(modal),
  "the removed claim has not come back in rendered copy"
);
check(
  /Minters pay their own network fee/.test(modal),
  "it still says who actually pays the network fee"
);

console.log("\n── 4. Treasury figures cross the wire as dollars ──");
const treasuryRoute = read("src/app/api/treasury/summary/route.ts");
check(
  /\$\$\{|`\$\$\{|\$\{\(Number\(micro\)/.test(treasuryRoute) || /toFixed\(2\)/.test(treasuryRoute),
  "the route formats dollars server-side rather than shipping micro-USD"
);
check(
  !/lamports|wei\b/.test(stripComments(treasuryRoute)),
  "no native unit name appears in the response shape"
);

console.log("\n── 5. Unpriceable is NULL, never zero ──");
const report = stripComments(read("src/lib/treasury/report.ts"));
check(
  /unclaimedMicroUsd:\s*null/.test(report),
  "a leg that cannot be priced is null"
);
check(
  /degraded\s*\?\s*null/.test(report),
  "a partial total is withheld rather than presented as a total"
);
check(
  !/unclaimedMicroUsd:\s*0n/.test(report),
  "no failure path substitutes 0 for an unknown balance"
);
// The LP-reserve rule moved the protocol leg out of claimable[] and into each
// market's reserve. A reader that only sums claimable[] under-reports the
// protocol's earnings for the whole bonding phase while still looking right.
check(
  /heldMicroUsd/.test(report) && /protocolFeeReserve/.test(report),
  "the report sums the HELD protocol leg, not just the claimable balance"
);
check(
  /heldMarketsScanned/.test(report),
  "the held scan reports its bound, so an under-count is visible"
);
check(
  /l\.unclaimedMicroUsd === null \|\| l\.heldMicroUsd === null/.test(report),
  "a missing held figure degrades the total too, rather than silently omitting it"
);

console.log("\n── 6. Deploy tooling takes USD, derives the native amount ──");
for (const f of ["scripts/evm/deploy-nft-collection.ts", "scripts/evm/deploy-launchpad.ts"]) {
  const src = read(f);
  check(/--eth-usd/.test(src), `${f}: requires an explicit USD rate`);
  // Comments stripped for the same reason as above: the NFT script's header
  // says "`--price-eth` does not exist", which is documentation of the rule,
  // not a violation of it. What matters is that no arg() call reads one.
  check(
    !/arg\(\s*["']price-eth["']\s*\)/.test(stripComments(src)),
    `${f}: offers no way to type a native price`
  );
}

console.log("\n── 7. Fee resolution is CHAIN-AWARE at every call site ──");
// The bonding and DEX schedules differ by chain. A resolver called without a
// chain silently returns the SOLANA tier, which on a Robinhood token
// understates the creator by 20 bps and invents a $15M cliff the EVM pool does
// not have. This is the check that stops a new surface repeating it.
{
  const RESOLVERS = /(resolveFeeTier|getTokenTradeFees)\s*\(/;
  const CALLERS = [
    "src/components/launchpad/TokenTradingView.tsx",
    "src/components/launchpad/TerminalTokenRow.tsx",
    "src/components/launchpad/DexScreener.tsx",
  ];
  for (const f of CALLERS) {
    const src = stripComments(read(f));
    // PER CALL SITE, not per file. This asked "does this file call a resolver
    // anywhere, and does it mention toFeeChain anywhere", so a second,
    // chain-blind call added beside a chain-aware one kept it green. Each file
    // has exactly one call site today, so it held by luck of arity.
    const sites = src.match(new RegExp(RESOLVERS.source, "g")) ?? [];
    const chained = src.match(/toFeeChain\(/g) ?? [];
    check(
      sites.length === 0 || chained.length >= sites.length,
      `${f}: every fee-resolver call site passes a chain (${sites.length} call(s), ${chained.length} toFeeChain)`,
      "a resolver call with no toFeeChain() beside it"
    );
  }
  // ⚠️ AND THE SCREENER MUST SAY THE ROWS ARE NOT OURS.
  // Every /api/market-tokens row is isSigma:false. Without the flag they all
  // resolved to Sigma's PLATFORM bonding tier and the Buy popover quoted 1.30%
  // with a Creator leg on someone else's Base pair.
  {
    const dex = stripComments(read("src/components/launchpad/DexScreener.tsx"));
    check(
      /isPlatformLaunch: row\.isSigma,/.test(dex),
      "DexScreener passes isPlatformLaunch from the row, so external pairs get the non-platform schedule"
    );
  }

  // The LIVE path must carry a chain too. The three files above read
  // `launch.chain`, which was optional and never set on the terminal pipeline —
  // so toFeeChain() returned "solana" for every live row and the whole
  // chain-aware model was inert on the busiest surface in the app. Checking
  // only the consumers missed that entirely.
  const src = stripComments(read("src/lib/terminal/source.ts"));
  check(
    /chain\?:\s*"solana"\s*\|\s*"robinhood"/.test(src),
    "TerminalApiToken carries a chain"
  );
  check(
    /chain:\s*api\.chain/.test(src),
    "mapApiTokenToEntry puts it on the launch object the cards read"
  );
  const board = stripComments(read("src/app/api/terminal/board/route.ts"));
  check(
    /chain:\s*row\.chain/.test(board),
    "the board route stamps it from the row, so live entries are not all Solana"
  );

  // Any surface rendering the bare Solana label must say so, since it cannot
  // know the chain.
  const dash = stripComments(read("src/components/dashboard/DashboardPanels.tsx"));
  // EVERY RENDERED USE, not the file as a whole. This was
  // `!hasLabel || /\(Solana\)/` — file-wide presence of the word anywhere — so
  // ONE qualified call site satisfied it for all of them, and a second
  // unqualified one sat beside Big Red copy that is not Solana-only. The
  // one-of-N shape, in a gate rather than in the code.
  //
  // The lookbehind matters: DEX_CREATOR_FEE_LABEL ends in the same characters
  // and this check has no opinion about it. The import line is excluded too —
  // it names the symbol without rendering it.
  const labelUses = dash
    .split("\n")
    .filter((l) => /(?<!DEX_)CREATOR_FEE_LABEL/.test(l) && !/^\s*import\b/.test(l));
  const unscoped = labelUses.filter((l) => !/Solana/.test(l));
  check(
    labelUses.length > 0 && unscoped.length === 0,
    `every rendered CREATOR_FEE_LABEL names its chain (${labelUses.length} use(s))`,
    `unscoped: ${unscoped.map((l) => l.trim()).join(" | ")}`
  );
}

{
  // ── DEPLOY SCRIPTS MUST NOT SEND WITHOUT --execute ──
  // Every one of these writes an IMMUTABLE on-chain constant. A script that
  // signs on a bare invocation turns a typo in an exploratory command into a
  // permanent deployment.
  console.log("\n── 9. Deploy scripts are dry by default ──");
  for (const f of [
    "scripts/evm/deploy-launchpad.ts",
    "scripts/evm/deploy-pool.ts",
    "scripts/evm/deploy-nft-collection.ts",
  ]) {
    const src = stripComments(read(f));
    check(
      /const EXECUTE = process\.argv\.includes\("--execute"\);/.test(src),
      `${f}: reads an --execute flag`
    );
    check(/DRY RUN/.test(read(f)), `${f}: says so, rather than exiting silently`);
    // The RETURN matters more than the message: printing "DRY RUN" and then
    // signing anyway is the failure this check exists for.
    check(
      /if \(!EXECUTE\) \{[\s\S]{0,200}?return;/.test(src),
      `${f}: and RETURNS on the dry path before any signing`
    );
  }
  // The pool factory has to be visible before signing: a zero re-opens the fund
  // trap migrateStalled exists to close, and an operator cannot check what the
  // script does not print.
  const dl = stripComments(read("scripts/evm/deploy-launchpad.ts"));
  // ⚠️ ECHOING IT IS NOT ENOUGH. poolFactory is IMMUTABLE with no setter: a zero
  // re-opens the fund trap migrateStalled exists to close, and a non-zero but
  // WRONG address (an EOA, or the factory on another chain) rendered as
  // configured with no warning at all. Refuse by default, and verify code.
  check(
    /if \(!poolFactoryEnv && !acceptNoFactory\) \{[\s\S]{0,400}?die\(/.test(dl),
    "deploy-launchpad REFUSES when the pool factory is unset, rather than defaulting to zero"
  );
  check(
    /--no-pool-factory/.test(dl),
    "and accepting that trade-off needs an explicit flag — a typed decision, like --execute"
  );
  check(
    /getCode\(\{ address: poolFactoryEnv[\s\S]{0,300}?has NO CODE on chain/.test(dl),
    "and it verifies the address is a CONTRACT, not merely well-formed"
  );
  check(
    dl.indexOf("has NO CODE on chain") < dl.indexOf("DRY RUN — nothing was sent"),
    "with that check BEFORE the dry-run return — a dry run exists to catch exactly this"
  );
}

console.log(
  failures === 0
    ? "\nUSD rule holds on every surface this branch touched.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
