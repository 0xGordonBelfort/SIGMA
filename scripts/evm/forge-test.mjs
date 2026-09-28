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

// ── AN ABSTRACT SPEC MUST NOT OUTLIVE THE CONTRACT IT SPECIFIES, UNBOUND ────
// test/evm/BagworkSpec.t.sol is an ABSTRACT suite: forge compiles it and runs
// none of it, by design, because no Bagwork contract exists yet and a test
// that imported one would take this whole gate down. The hazard is the day
// after the contract lands: the suite keeps compiling, keeps running nothing,
// and reads as green. So: a Bagwork contract under contracts/evm with no
// concrete `is BagworkSpec` binding under test/evm is a FAIL here, naming what
// to write. The abstract declaration is `BagworkSpec is Test` and does not
// match the binding pattern.
{
  // Comments come off first. Measured before this line existed: the spec's own
  // doc comment spells out the binding declaration the implementer should
  // write, the scan matched THAT, and an unbound stub sailed through green.
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const walk = (dir) => {
    const abs = join(ROOT, dir);
    if (!existsSync(abs)) return [];
    return readdirSync(abs)
      .filter((f) => f.endsWith(".sol"))
      .map((f) => ({ file: join(dir, f), src: stripComments(readFileSync(join(abs, f), "utf8")) }));
  };
  const contracts = walk("contracts/evm").filter(({ src }) => /\bcontract\s+\w*Bagwork\w*\b/.test(src));
  const bindings = walk("test/evm").filter(({ src }) => /\bcontract\s+\w+\s+is\s+(?:[\w\s,]*\b)?BagworkSpec\b/.test(src));
  if (contracts.length > 0 && bindings.length === 0) {
    console.error("\n✗ a Bagwork contract exists but the Bagwork spec is not bound to it.\n");
    console.error(`  contract(s): ${contracts.map((c) => c.file).join(", ")}`);
    console.error("  test/evm/BagworkSpec.t.sol is abstract and runs nothing on its own. Add");
    console.error("    contract SigmaBagworkSpecTest is BagworkSpec { …bind the hooks… }");
    console.error("  under test/evm so its seventeen specs execute against the real contract.");
    console.error("  See BAGWORK_CONTRACT_SPEC.md §0.\n");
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
