/**
 * verify-lint-baseline — the number of lint errors may fall, never rise.
 *
 * ── WHY ──
 * The old code has some hundred lint errors, most of them `any`. Lint could
 * therefore only warn in CI, and a new error went in unseen among the old ones.
 * scripts/lint-baseline.json holds how many there are, file by file and kind by
 * kind; this compares.
 *
 * ── WHAT IT SAYS ──
 *   More of any kind than written down: it fails, and names the files that have
 *   more than they had. Kind by kind, so that a cleaned-up `any` does not pay
 *   for a hook behind a condition. Code that moves to another file is not new.
 *   Fewer: it passes, and asks for the lower number to be written down:
 *
 *     npm run verify:lint-baseline -- --record
 *
 *   --record only ever lowers. A number that has to go up (ESLint has learned a
 *   new rule, say) goes into the JSON by hand, in a commit that says why.
 *
 * Warnings are counted in the last line and hold nothing back.
 *
 * ESLint keeps what it found in .next/cache (git-ignored) and reads only the
 * files whose text has changed since.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { ESLint } from "eslint";

const ROOT = join(__dirname, "..");
const WRITTEN = join(ROOT, "scripts/lint-baseline.json");

/** file → kind of error → how many. */
type Counts = Record<string, Record<string, number>>;
type More = { kind: string; was: number; is: number; files: string[] };

let passed = 0;
let failed = 0;
function check(ok: boolean, msg: string, detail = ""): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}

function byKind(counts: Counts): Map<string, number> {
  const out = new Map<string, number>();
  for (const kinds of Object.values(counts)) for (const [kind, n] of Object.entries(kinds)) out.set(kind, (out.get(kind) ?? 0) + n);
  return out;
}
const sum = (counts: Counts) => [...byKind(counts).values()].reduce((a, b) => a + b, 0);

/** The kinds there are more of than before, each with the files that have more of it. */
function more(before: Counts, now: Counts): More[] {
  const was = byKind(before);
  return [...byKind(now)]
    .filter(([kind, n]) => n > (was.get(kind) ?? 0))
    .map(([kind, n]) => ({
      kind,
      was: was.get(kind) ?? 0,
      is: n,
      files: Object.keys(now).filter((f) => (now[f][kind] ?? 0) > (before[f]?.[kind] ?? 0)),
    }));
}

/** The comparison itself, on made-up counts. */
function theComparison(): void {
  const before: Counts = { "a.ts": { any: 2 }, "b.ts": { any: 1, hooks: 1 } };
  const said = (now: Counts) => more(before, now).map((m) => `${m.kind} ${m.was}>${m.is} ${m.files.join("+")}`).join(", ");
  const cases: [string, Counts, string][] = [
    ["as many as before", before, ""],
    ["fewer", { "a.ts": { any: 1 } }, ""],
    ["moved to another file", { "c.ts": { any: 3, hooks: 1 } }, ""],
    ["one more in a file that had some", { ...before, "a.ts": { any: 3 } }, "any 3>4 a.ts"],
    ["one in a new file", { ...before, "c.ts": { any: 1 } }, "any 3>4 c.ts"],
    ["a new kind", { ...before, "a.ts": { any: 2, parse: 1 } }, "parse 0>1 a.ts"],
    ["one kind fewer, another more", { "b.ts": { any: 1, hooks: 2 } }, "hooks 1>2 b.ts"],
  ];
  const wrong = cases.filter(([, now, want]) => said(now) !== want).map(([name, now]) => `${name}: ${said(now) || "nothing"}`);
  check(wrong.length === 0, `the comparison, on ${cases.length} made-up counts`, wrong.join("; "));
}

async function main(): Promise<void> {
  const record = process.argv.includes("--record");
  theComparison();

  const results = await new ESLint({
    cwd: ROOT,
    cache: true,
    cacheLocation: join(ROOT, ".next/cache/lint-baseline.json"),
    // By text, not by date: a fresh checkout has new dates and the same text.
    cacheStrategy: "content",
  }).lintFiles(["."]);

  const now: Counts = {};
  const lines: Record<string, Record<string, number[]>> = {};
  const read = new Set<string>();
  let warnings = 0;
  for (const r of results) {
    const file = relative(ROOT, r.filePath).split(sep).join("/");
    read.add(file);
    warnings += r.warningCount;
    for (const m of r.messages) {
      if (m.severity !== 2) continue;
      const kind = m.ruleId ?? "does not parse";
      (now[file] ??= {})[kind] = (now[file][kind] ?? 0) + 1;
      ((lines[file] ??= {})[kind] ??= []).push(m.line ?? 0);
    }
  }

  const first = !existsSync(WRITTEN);
  const before: Counts = first ? {} : (JSON.parse(readFileSync(WRITTEN, "utf8")) as Counts);
  if (first && !record) check(false, "scripts/lint-baseline.json is there", "write it: npm run verify:lint-baseline -- --record");

  // A file that is no longer read would take its errors out of the count unseen.
  const unread = Object.keys(before).filter((f) => !read.has(f) && existsSync(join(ROOT, f)));
  check(unread.length === 0, "every file with errors written down is still linted", unread.join(", "));

  if (!first) {
    const risen = more(before, now);
    check(
      risen.length === 0,
      `no kind of error has become more (${sum(now)} now, ${sum(before)} written down)`,
      risen
        .map((m) => `${m.kind}: ${m.is}, was ${m.was}\n${m.files.map((f) => `          ${f}:${lines[f][m.kind].join(", ")}`).join("\n")}`)
        .join("\n        ")
    );
  }

  if (failed > 0) {
    // Nothing is written down from a run that failed.
  } else if (record) {
    const files = Object.keys(now).sort();
    const sorted = Object.fromEntries(files.map((f) => [f, Object.fromEntries(Object.entries(now[f]).sort(([a], [b]) => (a < b ? -1 : 1)))]));
    writeFileSync(WRITTEN, `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`  wrote scripts/lint-baseline.json: ${sum(now)} errors in ${files.length} files`);
  } else if (sum(now) < sum(before)) {
    console.log(`  ${sum(before) - sum(now)} fewer than written down. Keep it that way: npm run verify:lint-baseline -- --record`);
  }

  console.log(`\n${failed === 0 ? "ok" : "FAILED"} — ${passed} passed, ${failed} failed (${read.size} files, ${warnings} warnings)`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
