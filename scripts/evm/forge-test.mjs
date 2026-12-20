#!/usr/bin/env node
// Run the Foundry (forge) test suite as a gate in the verify:all chain.
//
// ── WHY THIS WRAPPER EXISTS, AND IS NOT JUST `forge test` ────────────────────
// foundryup installs `forge` into ~/.foundry/bin, and that directory is NOT on
// the PATH npm hands a script. Measured on this machine: `command -v forge`
// returns nothing from a login zsh, nothing under `npm exec`, and nothing from
// plain sh — while the binary sits at ~/.foundry/bin/forge the whole time. A
// bare `forge test` in package.json therefore dies with "command not found" on
// the very machine that HAS Foundry installed, and takes the entire verify:all
// chain red with it for a reason that has nothing to do with the code under
// test. That is precisely how a gate teaches people to ignore it.
//
// ── WHY IT FAILS INSTEAD OF SKIPPING ─────────────────────────────────────────
// The obvious alternative — exit 0 with "Foundry not installed, skipping" —
// is worse. These tests are the ONLY execution coverage of the referral-paid
// path: every EVM harness passes address(0), so the folded branch is the only
// one they ever run. Without the tests below, a mutation that pays a referrer
// while treasury still takes 40/130 — routing 140 bps of a 130 bps charge —
// leaves every other gate green. A gate that silently skips when its tool is
// missing is not coverage, which is the whole reason these were wired in.
//
// So: resolve the binary from the places it actually lands, and if it is truly
// absent, fail with the install command rather than pretending to pass.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// PATH first so an explicitly-installed forge always wins over a stray copy,
// then the locations foundryup and the package managers actually use.
function resolveForge() {
  const onPath = spawnSync("sh", ["-c", "command -v forge"], { encoding: "utf8" });
  if (onPath.status === 0 && onPath.stdout.trim()) return onPath.stdout.trim();
  for (const candidate of [
    join(homedir(), ".foundry", "bin", "forge"),
    "/opt/homebrew/bin/forge",
    "/usr/local/bin/forge",
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const forge = resolveForge();
if (!forge) {
  console.error("\n✗ forge not found — the Solidity tests cannot run.\n");
  console.error("  These are the only execution coverage of the referral-paid fee path.");
  console.error("  Skipping them would leave a 10 bps mis-route green across every gate.\n");
  console.error("  Install Foundry, then re-run:");
  console.error("    curl -L https://foundry.paradigm.xyz | bash && foundryup\n");
  process.exit(1);
}

// ── A GOLD CONTRACT WITH NO SUITE IS A FAIL, NOT A QUIET GREEN ───────────────
// The Gold contracts (SigmaGoldToken, SigmaGoldFactory, the curve/pool hour
// rule) have exactly one execution proof: test/evm/SigmaGold.t.sol. Nothing
// else in the repo drives them — both @ethereumjs harnesses create plain
// markets, and verify-bigred pins the pool's splitter line by line but never
// runs it. So a Gold contract under contracts/evm with no test under test/evm
// that imports it would leave `forge test` green while the reflection math and
// the hour waiver ran nowhere. Same shape as the Bagwork binding guard on
// claude/bagwork-spec, for the same reason: a suite that can be deleted
// without a gate noticing is not coverage.
{
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const walk = (dir) => {
    const abs = join(ROOT, dir);
    if (!existsSync(abs)) return [];
    return readdirSync(abs)
      .filter((f) => f.endsWith(".sol"))
      .map((f) => ({ file: join(dir, f), src: stripComments(readFileSync(join(abs, f), "utf8")) }));
  };
  const contracts = walk("contracts/evm").filter(({ src }) => /\bcontract\s+SigmaGold\w*\b/.test(src));
  const suites = walk("test/evm").filter(({ src }) => /import\s*\{[^}]*\bSigmaGoldToken\b[^}]*\}/.test(src));
  if (contracts.length > 0 && suites.length === 0) {
    console.error("\n✗ a Gold contract exists but no Foundry suite imports SigmaGoldToken.\n");
    console.error(`  contract(s): ${contracts.map((c) => c.file).join(", ")}`);
    console.error("  test/evm/SigmaGold.t.sol is the only execution coverage of the reflection");
    console.error("  accumulator and the hour waiver. Restore it, or write its replacement, under");
    console.error("  test/evm so the Gold contracts actually run. See docs/TOKEN_CONTRACTS_SPEC.md §4.\n");
    process.exit(1);
  }

  // ── THE BAGWORK BINDING GUARD, WHICH BagworkSpec.t.sol ALREADY PROMISES ────
  // test/evm/BagworkSpec.t.sol is ABSTRACT: forge compiles it but cannot
  // deploy it, so its thirty-eight specs run ONLY through a concrete
  // `contract … is BagworkSpec` binding. Delete that one binding and every
  // spec stops running while `forge test` stays green and the suite count
  // barely moves — the exact failure mode the Gold guard above exists for, and
  // worse here, because the file that would be left behind still reads like
  // coverage.
  //
  // That file's own docblock states this gate exists ("scripts/evm/forge-test.mjs
  // refuses to run while a Bagwork contract exists under contracts/evm with no
  // such binding, so this file cannot be left silently dormant"). It did not,
  // on this branch — the guard was written on claude/bagwork-spec and only its
  // mention travelled, in the comment above. A spec docblock describing a gate
  // that is not there is worse than no claim at all, so here it is.
  const bagworkContracts = walk("contracts/evm").filter(({ src }) => /\bcontract\s+SigmaBagwork\w*\b/.test(src));
  const bagworkBindings = walk("test/evm").filter(({ src }) => /\bcontract\s+\w+\s+is\s+[^{]*\bBagworkSpec\b/.test(src));
  if (bagworkContracts.length > 0 && bagworkBindings.length === 0) {
    console.error("\n✗ a Bagwork contract exists but no Foundry suite binds BagworkSpec.\n");
    console.error(`  contract(s): ${bagworkContracts.map((c) => c.file).join(", ")}`);
    console.error("  test/evm/BagworkSpec.t.sol is ABSTRACT — its specs run only through a");
    console.error("  concrete `contract … is BagworkSpec` binding (test/evm/SigmaBagworkSpec.t.sol).");
    console.error("  Without one, every Bagwork spec is dormant and forge test stays green.");
    console.error("  Restore the binding, or write its replacement, under test/evm.\n");
    process.exit(1);
  }

  // ── THE THESIS ESCROW BINDING GUARD (EVM-STOCK-ESCROW-SPEC, "Gates") ───────
  // contracts/evm/SigmaThesisEscrow.sol is ABSTRACT: forge cannot deploy it, so
  // the foundation's own rules (custody, settlement, the override) run through
  // a concrete `contract … is SigmaThesisEscrow` under test/evm
  // (ThesisEscrowHarness, test/evm/SigmaThesisEscrowMocks.sol), driven by an
  // offline suite (test/evm/SigmaThesisEscrow.t.sol). The deployable escrow,
  // SigmaThesisMarkets (the order book, THESIS-BOOK-SPEC.md), is guarded below
  // too. Delete a suite and forge test stays green while the code runs nowhere.
  // The fork suite does not count: it skips itself unless SIGMA_OP_FORK_RPC is
  // set.
  const thesisContracts = walk("contracts/evm").filter(({ src }) => /\babstract\s+contract\s+SigmaThesisEscrow\b/.test(src));
  const thesisBindings = walk("test/evm").flatMap(({ src }) =>
    [...src.matchAll(/\bcontract\s+(\w+)\s+is\s+[^{]*\bSigmaThesisEscrow\b/g)].map((m) => m[1]),
  );
  const thesisSuites = walk("test/evm").filter(
    ({ src }) =>
      /\bcontract\s+\w+\s+is\s+[^{]*\bTest\b/.test(src) &&
      !/\bcreate(?:Select)?Fork\b/.test(src) &&
      thesisBindings.some((name) => new RegExp(`\\b${name}\\b`).test(src)),
  );
  if (thesisContracts.length > 0 && (thesisBindings.length === 0 || thesisSuites.length === 0)) {
    console.error("\n✗ SigmaThesisEscrow exists but no offline Foundry suite binds and drives it.\n");
    console.error(`  contract(s): ${thesisContracts.map((c) => c.file).join(", ")}`);
    console.error(`  bindings found: ${thesisBindings.length ? thesisBindings.join(", ") : "none"}`);
    console.error("  The escrow is ABSTRACT: it runs only through a concrete `contract … is");
    console.error("  SigmaThesisEscrow` (test/evm/SigmaThesisEscrowMocks.sol) and a suite that");
    console.error("  uses it without forking (test/evm/SigmaThesisEscrow.t.sol). Restore them, or");
    console.error("  write their replacements, under test/evm.\n");
    process.exit(1);
  }

  // The deployable thesis escrow needs an offline suite that deploys IT, not
  // only the foundation's stand-in: the harness above satisfies the binding
  // guard on its own, so deleting the order book's suite would otherwise
  // leave CI green with the book running nowhere.
  const bookContracts = walk("contracts/evm").filter(({ src }) => /\bcontract\s+SigmaThesisMarkets\b/.test(src));
  const bookSuites = walk("test/evm").filter(
    ({ src }) =>
      /\bcontract\s+\w+\s+is\s+[^{]*\bTest\b/.test(src) &&
      !/\bcreate(?:Select)?Fork\b/.test(src) &&
      /\bnew\s+SigmaThesisMarkets\s*\(/.test(src),
  );
  if (bookContracts.length > 0 && bookSuites.length === 0) {
    console.error("\n✗ SigmaThesisMarkets exists but no offline Foundry suite deploys it.\n");
    console.error(`  contract(s): ${bookContracts.map((c) => c.file).join(", ")}`);
    console.error("  The order book's rules (THESIS-BOOK-SPEC.md R1–R11) run only through a suite");
    console.error("  that deploys the escrow without forking (test/evm/SigmaThesisMarkets.t.sol).");
    console.error("  Restore it, or write its replacement, under test/evm.\n");
    process.exit(1);
  }
}

// foundry.toml lives at the repo root and its `src`/`test`/`remappings` are all
// root-relative, so the working directory is load-bearing, not incidental.
const run = spawnSync(forge, ["test"], { cwd: ROOT, stdio: "inherit" });
if (run.error) {
  console.error(`\n✗ could not execute ${forge}: ${run.error.message}\n`);
  process.exit(1);
}
process.exit(run.status ?? 1);
