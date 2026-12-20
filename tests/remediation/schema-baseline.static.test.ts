// M6: the schema baseline is a reference snapshot. Static checks that the
// file cannot be applied by mistake. Offline.
// Run: npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const SNAPSHOTS = readdirSync("prisma/sql/baseline")
  .filter((f) => /^schema-baseline-.*\.sql$/.test(f))
  .sort();

test("M6: the original snapshot and the newest one are both present", () => {
  assert.ok(SNAPSHOTS.includes("schema-baseline-2026-12-19.sql"), "the first snapshot is kept");
  assert.ok(SNAPSHOTS.includes("schema-baseline-2026-12-19-perps-fill-ledger.sql"), "the snapshot the README compares against");
});

for (const file of SNAPSHOTS) test(`M6: the schema baseline ${file} refuses to run and never commits`, () => {
  const sql = readFileSync(`prisma/sql/baseline/${file}`, "utf8");
  const statements = sql.split("\n").filter((l) => l.trim() !== "" && !l.trimStart().startsWith("--"));
  assert.equal(statements[0], "BEGIN;", "the first statement opens a transaction");
  assert.match(statements[1], /^DO \$\$ BEGIN RAISE EXCEPTION /, "the second statement fails on purpose");
  assert.doesNotMatch(sql, /^\s*(COMMIT|END|ROLLBACK)\s*;/im, "nothing ends the transaction");
  assert.doesNotMatch(
    sql,
    /^\s*(DROP|TRUNCATE|DELETE|UPDATE|INSERT|GRANT|REVOKE)\s/im,
    "the snapshot only declares: it removes, rewrites and grants nothing"
  );
  assert.match(sql, /^-- >>> generated output starts below this line$/m, "the marker the README's comparison cuts at");
});
