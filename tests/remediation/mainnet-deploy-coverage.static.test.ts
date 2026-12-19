// Mainnet deploy coverage (H4): every program crate in the workspace is either
// a WHITELIST row in scripts/mainnet-deploy.sh or named on an "# EXCLUDED:"
// line there. Static and offline: the script is read, never run.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const SCRIPT = "scripts/mainnet-deploy.sh";
const script = readFileSync(SCRIPT, "utf8");

/** The library name of every crate under programs/ (what Anchor calls it). */
const crates = readdirSync("programs", { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`programs/${d.name}/Cargo.toml`))
  .map((d) => {
    const cargo = readFileSync(`programs/${d.name}/Cargo.toml`, "utf8");
    const lib = cargo.match(/^\[lib\][^[]*?^name\s*=\s*"([a-z0-9_]+)"/m);
    return lib ? lib[1] : d.name.replace(/-/g, "_");
  })
  .sort();

/** Rows of the WHITELIST array: "name|crate dir|.so|declare_id file|id". */
const whitelistBlock = script.match(/^WHITELIST=\(\n([\s\S]*?)^\)/m);
const whitelist = (whitelistBlock ? whitelistBlock[1] : "")
  .split("\n")
  .map((l) => l.trim().match(/^"([a-z0-9_]+)\|([^|]+)\|/))
  .filter((m): m is RegExpMatchArray => m !== null)
  .map((m) => ({ name: m[1], dir: m[2] }));

/** "# EXCLUDED: <program> — <reason>" lines. */
const excluded = script
  .split("\n")
  .map((l) => l.match(/^# EXCLUDED: ([a-z0-9_]+) — (.+)$/))
  .filter((m): m is RegExpMatchArray => m !== null)
  .map((m) => ({ name: m[1], reason: m[2].trim() }));

test("H4: the workspace has program crates and the script has a whitelist", () => {
  assert.ok(crates.length > 0, "no crate found under programs/");
  assert.ok(whitelist.length > 0, `${SCRIPT}: the WHITELIST array was not found`);
});

test("H4: every program crate is whitelisted or excluded with a reason", () => {
  const covered = new Set([...whitelist.map((w) => w.name), ...excluded.map((e) => e.name)]);
  const missing = crates.filter((c) => !covered.has(c));
  assert.deepEqual(
    missing,
    [],
    `${SCRIPT} says nothing about: ${missing.join(", ")}. Add a WHITELIST row or an "# EXCLUDED: <program> — <reason>" line.`
  );
  for (const e of excluded) assert.ok(e.reason.length >= 10, `${e.name}: the EXCLUDED line needs a reason`);
});

test("H4: no program is on both lists, and no line names a crate that is gone", () => {
  const listed = whitelist.map((w) => w.name);
  for (const e of excluded) {
    assert.ok(!listed.includes(e.name), `${e.name} is both whitelisted and excluded`);
    assert.ok(crates.includes(e.name), `${e.name} is excluded but is not a crate under programs/`);
  }
  assert.equal(new Set(excluded.map((e) => e.name)).size, excluded.length, "an EXCLUDED line is repeated");
  // A whitelisted program outside programs/ (the diamonds workspace) names its
  // own crate folder in the row.
  for (const w of whitelist) assert.ok(existsSync(`${w.dir}/Cargo.toml`), `${w.name}: ${w.dir} has no Cargo.toml`);
});
