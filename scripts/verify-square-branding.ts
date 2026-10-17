#!/usr/bin/env node
// Profile pictures, token logos and pool graphics are SQUARE. Enforced, not remembered.
//
// ── WHY THIS EXISTS ──
// The rule was already the house standard: src/components/ui/Avatar.tsx line 1
// says "Square rounded-corner avatars — Sigma's signature look" and ~96 files
// use it. The rule still leaked, three times, because nothing stopped a
// component from ESCAPING the primitive with an inline radius:
//
//   components/bagwork/CircleAvatar.tsx   borderRadius: 9999   (deleted)
//   components/post/CreateClipModal.tsx   rounded-full PFP     (squared)
//   components/bagwork/SquareAvatar.tsx   stale prose          (corrected)
//
// Each escape was DOCUMENTED — the authors wrote down that they were dodging the
// primitive and why. Documented drift is still drift. A rule that lives only in
// a docblock is a rule that the next person can politely disagree with.
//
// ── WHAT IT CHECKS, AND WHY NOT "ALL AVATARS IMPORT Avatar.tsx" ──
// That stricter rule would be wrong: bagwork/SquareAvatar and brand/TileAvatar
// are legitimate separate components (different fallback behaviour, different
// call sites). Sameness of import is not the invariant. The invariant is that a
// CIRCULAR radius cannot appear without declaring itself, so this scans for
// circle-producing styles and requires each one to carry `// circle-ok: reason`.
//
// The one surviving circle is a webcam "bubble" LAYOUT option — one of three
// user-selectable video shapes, not a profile picture. It declares itself.
//
// Usage: npx tsx scripts/verify-square-branding.ts

import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "..");
let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

function walk(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next") continue;
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(rel));
    else if (/\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

const FILES = walk("src");

console.log("\n── 1. The house primitive is still square ──");
{
  const p = "src/components/ui/Avatar.tsx";
  const src = fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), "utf8") : "";
  check(!!src, `${p} exists`, src ? undefined : "the primitive ~96 files depend on is gone");
  if (src) {
    const circular = /borderRadius:\s*(9999|["']9999|["']50%)/.test(src) || /className=[^>]*rounded-full/.test(src);
    check(!circular, "and it does not render a circle");
    // The radius is an INLINE STYLE, so no caller can override it with a class.
    // That is what makes one edit here bind every call site — and what makes a
    // drift here invisible to any per-call-site review.
    check(/borderRadius:\s*Math\.max/.test(src),
      "and its radius is the inline Math.max(...) formula every call site inherits",
      "if this became a class, callers could silently override it");
  }
}

console.log("\n── 2. No circular escape without declaring itself ──");
// Circle-producing styles. `rounded-full` alone is NOT one: it is overwhelmingly
// pills, badges, dots and spinners (1,365 of them), and flagging those would
// make this gate noise that people learn to skip. Only flag it when it is on an
// element that renders an IMAGE, which is the branding surface.
const INLINE_CIRCLE = /borderRadius:\s*(?:9999|["']9999px?["']|["']50%["'])/;
const MARKER = /\/\/\s*circle-ok:/;

type Hit = { file: string; line: number; text: string; declared: boolean };
const hits: Hit[] = [];
// The longest image tag actually seen, and any tag that never closed. Both are
// asserted below: the first keeps the removed 14-line cap from being quietly
// reintroduced as a "surely nobody writes a tag that long", the second is the
// unresolvable case, which must fail rather than be judged on a fragment.
let longestTagLines = 0;
const unclosedTags: string[] = [];

for (const f of FILES) {
  const lines = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");

  // ⚠️ TWO BUGS LIVED HERE, BOTH FOUND BY TESTING THE GATE RATHER THAN TRUSTING IT.
  //  1. Requiring `rounded-full` and `<img` on the SAME line missed multi-line
  //     JSX — the single most likely way to re-circle a logo walked straight
  //     through the check built to stop it.
  //  2. The first fix over-corrected: it matched `<img>` written inside a
  //     COMMENT and then blamed a social-link pill 8 lines below. A gate that
  //     cries wolf is one people learn to skip, which is the same outcome as
  //     not having it.
  // So: strip comments, then join each image tag from `<` to its closing `>`
  // and test the whole tag as one string, attributing any hit to its opening line.
  const stripped = lines.map((l) => l.replace(/\/\/.*$/, "").replace(/\{?\/\*[\s\S]*?\*\/\}?/g, ""));
  const imageTagCircleLines = new Set<number>();
  stripped.forEach((ln, i) => {
    // `<img` at end-of-line is the common formatting, so the tag name must be
    // allowed to be followed by whitespace, `>`, `/` OR nothing at all. The
    // earlier `[\s>]` required a character and therefore missed every
    // prettier-formatted image in the tree.
    if (!/<(img|Image)(?=[\s>/]|$)/.test(ln)) return;
    // ⚠️ THE JOIN RAN TO A 14-LINE CAP AND TWO TAGS IN THIS TREE ARE LONGER.
    // Measured over 195 image tags in 115 files: the longest is 17 lines
    // (LivePredictionCard.tsx) and the next is 16 (DexScreener.tsx), so the cap
    // had -3 lines of headroom and the tail of both tags was invisible. Neither
    // tail happens to carry `rounded-full` today, so nothing is currently
    // mis-passed — but "the rule cannot see this region and says OK" is the
    // state, and adding a class to either tail would keep it green.
    //
    // A tag ends where the tag ends; the correct bound is the closing `>`, not a
    // line count. So scan to closure, and when a tag does NOT close, say so
    // rather than judging its first N lines and reporting a pass. That is the
    // third outcome a hard bound never has: closed / closed-and-circular /
    // could not be delimited.
    let tag = "";
    let closed = false;
    for (let k = i; k < stripped.length; k++) {
      tag += " " + stripped[k];
      if (/\/>|>/.test(stripped[k]!.slice(stripped[k]!.indexOf("<") + 1))) {
        closed = true;
        longestTagLines = Math.max(longestTagLines, k - i + 1);
        break;
      }
    }
    if (!closed) unclosedTags.push(`${f}:${i + 1} ${ln.trim().slice(0, 70)}`);
    if (/rounded-full/.test(tag)) imageTagCircleLines.add(i);
  });

  lines.forEach((ln, i) => {
    const inlineCircle = INLINE_CIRCLE.test(ln);
    const imageCircle = imageTagCircleLines.has(i);
    if (!inlineCircle && !imageCircle) return;
    // A declaration may sit on the line itself or in a comment block above it.
    // The window is 6 lines because a real justification wraps — the first
    // version allowed 2 and rejected a correctly-annotated site, which is a
    // gate failing an honest author and teaching them to distrust it.
    const declared =
      MARKER.test(ln) || [1, 2, 3, 4, 5, 6].some((k) => MARKER.test(lines[i - k] ?? ""));
    hits.push({ file: f, line: i + 1, text: ln.trim().slice(0, 90), declared });
  });
}

const undeclared = hits.filter((h) => !h.declared);
check(undeclared.length === 0,
  undeclared.length === 0
    ? `${hits.length} circle-producing site(s), all declared`
    : `${undeclared.length} UNDECLARED circular site(s)`,
  undeclared.map((h) =>
    `${h.file}:${h.line}\n        ${h.text}\n        Profile pictures, token logos and pool graphics are SQUARE — use ` +
    `<Avatar> (src/components/ui/Avatar.tsx), which already is. If this is genuinely not one of those ` +
    `(a video layout shape, a loading spinner), annotate it \`// circle-ok: <reason>\` on or above the line.`
  ).join("\n        "));

check(
  unclosedTags.length === 0,
  `and every image tag found its closing \`>\` — none judged on a fragment`,
  unclosedTags.join("\n        ")
);
// ⚠️ AND THE OBSERVATION THAT KILLED THE CAP STAYS ON THE RECORD. If the
// longest tag in the tree is suddenly 3 lines, this scan is reading the wrong
// files; if it is 40, nobody should be tempted to put a line cap back.
check(
  longestTagLines >= 14,
  `and the join really spans multi-line tags — longest is ${longestTagLines} lines (the removed cap was 14)`
);

console.log("\n── 3. The scan is not vacuous ──");
{
  // ⚠️ THIS GATE'S OWN FAILURE MODE. A scanner whose pattern stops matching
  // reports "0 undeclared" and goes green while checking nothing — which is
  // exactly how the first version of verify-token-decimals covered 2 of 5 sites
  // and still passed. So assert the corpus is real AND that the pattern still
  // finds the known surviving circle.
  check(FILES.length > 100, `${FILES.length} source files scanned`);
  check(hits.length > 0,
    `and the circle pattern still matches ${hits.length} known site(s)`,
    "zero matches means the pattern broke, not that the codebase is clean — " +
    "there is a deliberate circle in CreateClipStudio's bubble layout that MUST be found.");
}

console.log("\n════ SQUARE BRANDING ════\n");
console.log("  <Avatar> is the square primitive; bagwork/SquareAvatar and brand/TileAvatar");
console.log("  are its siblings. Circles must declare themselves.\n");
for (const h of hits) console.log(`  ${h.declared ? "✓ declared" : "✗ UNDECLARED"}  ${h.file}:${h.line}`);
console.log(
  `\n  ⚠ rounded-full is NOT flagged on non-image elements. 1,365 of them are pills,\n` +
  `    badges, dots and spinners; flagging those would make this gate noise, and a\n` +
  `    gate people skip is a gate that is not running.\n`
);
console.log("═════════════════════════\n");

if (failures > 0) {
  console.log(`${failures} failure(s). A circle escaped the square branding rule.\n`);
  process.exit(1);
}
console.log("Square branding holds.\n");
process.exit(0);
