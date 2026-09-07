/**
 * Phase 2 gate — the Robinhood NFT path's invariants, asserted mechanically.
 *
 * ── WHAT THIS PROVES, AND WHAT IT CANNOT ──
 * It proves the SHAPE of the path: that the adapter reports the right
 * capabilities for each chain, that compression is refused off-Solana at every
 * layer that can refuse it, that the trait engine has no chain branch to get
 * wrong, and that the create flow reads readiness rather than a hardcoded list.
 *
 * It cannot prove a mint works, because that needs a deployed ERC-721 and a
 * funded wallet on 4663. Those are blocked on an operator. Everything this file
 * asserts is checkable from source, and is asserted here precisely so "the
 * Robinhood NFT path works" stops being a claim and starts being a check.
 *
 *   npx tsx scripts/verify-robinhood-nft.ts
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { adapterFor, adapterReadiness } from "../src/lib/mint/adapter";
import {
  isEvmMintChain,
  MINT_CHAINS,
  mintChainLabel,
  toMintChain,
  toSigmaChain,
} from "../src/lib/mint/chains";

// ONE stripper for every gate. See scripts/lib/strip-comments.mjs for what the
// two-line regex this file used to carry actually did to a source with `/*`
// inside a line comment.
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

let failures = 0;
function check(ok: boolean, msg: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
}

console.log("\n── 1. The chain registry knows Robinhood as an EVM mint chain ──");
check(MINT_CHAINS.includes("ROBINHOOD"), "ROBINHOOD is a MintChain");
check(isEvmMintChain("ROBINHOOD"), "ROBINHOOD routes through the EVM adapter");
check(toSigmaChain("ROBINHOOD") === "robinhood", "MintChain -> SigmaChain slug is 'robinhood'");
check(toMintChain("robinhood") === "ROBINHOOD", "SigmaChain -> MintChain round-trips");
check(
  toMintChain("base") === null && toMintChain("bsc") === null && toMintChain("hyperevm") === null,
  "base / bsc / hyperevm have no mint adapter, and say so with null"
);
check(mintChainLabel("ROBINHOOD") === "Robinhood Chain", `label is "${mintChainLabel("ROBINHOOD")}"`);

console.log("\n── 2. The adapter reports three capabilities, not one boolean ──");
const rh = adapterFor("ROBINHOOD").capabilities();
check(rh.read.ready, "ROBINHOOD reads are LIVE (an RPC is configured)");
check(!rh.deploy.ready, "ROBINHOOD deploy is refused (needs a funded operator key)");
check(!rh.mint.ready, "ROBINHOOD server-side mint is refused (the buyer signs, in their browser)");
check(
  !rh.deploy.ready && typeof (rh.deploy as { reason: string }).reason === "string" &&
    (rh.deploy as { reason: string }).reason.includes("deploy:evm:nft"),
  "the deploy refusal names the command that fixes it"
);
const sol = adapterFor("SOLANA").capabilities();
check(!sol.deploy.ready, "SOLANA deploy is refused (no creator-drop tree provisioned)");

console.log("\n── 3. adapterReadiness() has a consumer ──");
const rows = adapterReadiness();
check(rows.length === 3, `adapterReadiness returns ${rows.length} chains`);
check(
  rows.every((r) => typeof r.capabilities.deploy === "boolean"),
  "every row carries a deploy verdict the picker can gate on"
);
const routeSrc = read("src/app/api/mint/chains/route.ts");
check(routeSrc.includes("adapterReadiness"), "GET /api/mint/chains serves adapterReadiness()");
const modalSrc = stripComments(read("src/components/collections/CreateCollectionModal.tsx"));
check(modalSrc.includes("/api/mint/chains"), "CreateCollectionModal consumes that route");
check(
  modalSrc.includes("deployableChains.has(c)"),
  "the picker disables a chain the server did not mark deployable"
);
check(
  !modalSrc.includes('title={disabled ? reasonFor(c)'),
  "the reason is rendered as text, not as a title on a disabled button (which never fires)"
);

console.log("\n── 4. Compressed NFTs are Solana-only, at every layer ──");
// UI
check(
  modalSrc.includes('setCompressed(chain === "SOLANA")'),
  "modal FORCES the compressed STATE off-Solana, not just the control"
);
// API
const apiSrc = stripComments(read("src/app/api/collections/route.ts"));
check(
  apiSrc.includes('body.compressed && body.chain && body.chain !== "SOLANA"'),
  "POST /api/collections rejects compressed on a non-Solana chain"
);
check(
  apiSrc.includes("compressed: z.boolean().default(true)"),
  "compressed DEFAULTS true, so omitting it trips the guard rather than bypassing it"
);
// DB
const ddl = read("prisma/sql/2026-08-30-compression-solana-only.sql");
check(
  ddl.includes(`"chain" = 'SOLANA'`) && ddl.includes(`"compressed" = false`),
  "a CHECK constraint backs it in Postgres"
);
// Contract
// ⚠️ ANCHOR THE NEGATIVE. This was `!/compressed/` alone, against a file read
// with its OWN inline copy of the old two-line stripper. A purely negative check
// is satisfied by an EMPTY FILE — emptying SigmaNFTCollection.sol made no gate in
// the suite fail, so nothing was actually reading it. Assert the contract is
// there first, then that it has no compression surface.
const nftSol = stripComments(read("contracts/evm/SigmaNFTCollection.sol"), ".sol");
check(
  /contract SigmaNFTCollection is ERC721 \{/.test(nftSol) &&
    /function mint\(uint256 quantity\) external payable/.test(nftSol),
  "the ERC-721 is present and is the contract this section claims to check"
);
check(
  !/\bcompressed\b/i.test(nftSol),
  "and it exposes NO compression surface at all (a fourth place to get it wrong)"
);

console.log("\n── 5. The trait engine has no chain branch to get wrong ──");
for (const f of [
  "src/lib/mint/traits/generate.ts",
  "src/lib/mint/traits/render.ts",
  "src/lib/mint/traits/renderWorker.ts",
]) {
  // The `[^:]` guard matters: an unguarded `//` strip eats everything after
  // `https://` on any line containing a URL, silently deleting live code the
  // grep below was supposed to search.
  const src = read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  // Widened beyond five name literals: a chain branch can also arrive as a
  // MintChain/SigmaChain type, a caip2 string, or a chain-id number. Matching
  // only the names let any of those through.
  check(
    !/SOLANA|ROBINHOOD|ETHEREUM|solana|robinhood|ethereum|MintChain|SigmaChain|caip2|evmChainId|chainId|4663/.test(src),
    `${f} is chain-agnostic — the Robinhood path reuses it unchanged`
  );
}

console.log("\n── 6. Collections require a banner AND a main graphic ──");
// ⚠️ TERMINATED, not prefixed. `includes("… .max(600)")` is satisfied by
// `.max(600).optional()` — and "non-optional" is the whole claim, so the check
// could not see the one thing it was for. The trailing comma pins the end of
// the chain.
check(
  /bannerUrl: z\.string\(\)\.url\(\)\.max\(600\),/.test(apiSrc) &&
    /avatarUrl: z\.string\(\)\.url\(\)\.max\(600\),/.test(apiSrc),
  "both are non-optional on the server, not client-only"
);
check(
  modalSrc.includes("!!avatarUrl && !!bannerUrl"),
  "the client gates step 1 on both as well"
);

console.log("\n── 7. TOKEN launches require the same profile art, on BOTH chains ──");
// STRIPPED. This one was not, while its Robinhood sibling below was — so the
// launchOpensAt check matched a block comment NAMING the field and stayed
// green with all five lines that write it deleted. Same check, two chains,
// rigorous on one.
const metaSrc = stripComments(read("src/app/api/launchpad/metadata/route.ts"));
check(
  /imageUrl is required/.test(metaSrc) && /bannerUrl is required/.test(metaSrc),
  "the Solana token route rejects a launch with no graphic or no banner"
);
// Comments stripped: a note ABOUT an ownership check is not an ownership check,
// and §7's assertions previously matched either.
const evmRecord = stripComments(read("src/app/api/launchpad/evm/record/route.ts"));
// Same defect one layer down: an unanchored prefix that `.optional()`,
// `.nullish()` and `.default(null)` all slip past.
const required = (field: string, src: string) =>
  new RegExp(`${field}: z\\.string\\(\\)\\.url\\(\\)[^,\\n]*,`).test(src) &&
  !new RegExp(`${field}: z\\.string\\(\\)\\.url\\(\\)[^,\\n]*(optional|nullish|nullable|default)`).test(src);
check(
  required("imageUrl", evmRecord) && required("bannerUrl", evmRecord),
  "the Robinhood token route requires both too — not a door around the rule"
);
// Two independent proofs, and BOTH are required: the market must be real (chain
// read) AND the poster must own the creator wallet (linked-wallet lookup).
// Either alone leaves a squatting path — the first lets anyone claim a market
// they read off chain, the second lets anyone claim an address that does not
// exist.
check(
  /verifyMarketOnChain/.test(evmRecord),
  "the record route verifies the market exists on chain"
);
check(
  /CREATOR_NOT_YOUR_WALLET/.test(evmRecord) && /prisma\.wallet\.findFirst/.test(evmRecord),
  "and that the caller actually owns the creator address"
);
check(
  /community:\s*\{[\s\S]{0,400}?create:/.test(evmRecord),
  "a Robinhood launch auto-creates its community/chat room at creation"
);
check(
  /community:\s*\{[\s\S]{0,200}?upsert:/.test(metaSrc),
  "a Solana launch does the same"
);
// BOTH routes. Reading only the Solana one let the gate report the feature
// present while the Robinhood path had no timer at all — a check that passes
// for the wrong reason is worse than no check.
check(
  // A WRITE, not a mention — a bare identifier in code proves nothing either.
  /launchOpensAt:/.test(metaSrc) && /launchTimerHours/.test(metaSrc),
  "Solana: the 24-hour go-live timer is stored on the launch row"
);
check(
  /launchOpensAt/.test(evmRecord) && /launchTimerHours/.test(evmRecord),
  "Robinhood: the same timer is accepted and stored"
);

console.log(
  failures === 0
    ? "\nRobinhood NFT + token create path: all structural checks passed.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
