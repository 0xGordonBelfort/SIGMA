// verify-dex-droplet — the Liquidity droplet's position is FROZEN (founder
// 2026-10-24).
//
// ── WHY THIS GATE EXISTS ──
// Twice in one day a change to the DEX table's grid — once a narrower token
// column, once a swap of the % columns — touched the header grid the
// Liquidity droplet is measured off and reflowed it: the column slid under
// the second-nav pills and the droplet dropped off the eye line. The founder:
// "treat the droplet's position as frozen — pin it in the gate with a hard
// assertion that it sits in the Liquidity header cell on the second-nav eye
// line, and make any column-width or grid change run against that check
// before it lands."
//
// ── WHAT IT ASSERTS ──
//   §A  THE GRID ARITHMETIC. For each of the four table templates (full /
//       compact × wide / narrow) it parses the grid tracks and computes the
//       Liquidity column's placement signature: the fixed px + gaps before
//       it, the minmax(min, fr) tracks before it, its own track, and the same
//       after it. Those numbers fully determine Liquidity's x and width at
//       EVERY container width, so the current templates must match the
//       frozen known-good templates (c57412ea) exactly. Columns before
//       Liquidity may be re-cut freely as long as the sums hold (the 1h · 24h
//       · 7d swap does: 76+76+84 with one gap fewer = 56·3+60).
//   §B  THE HEADER / ROW ORDER. Liquidity is the 4th-from-last cell in the
//       header and in every row (Liquidity · teardrop · Vol · Social).
//   §C  THE DROPLET. On the second-nav row's eye line (absolute top-0, h-10
//       — Filter's and the Time range's height), placed from the MEASURED
//       Liquidity header label, centred on it, re-measured on scroll, resize
//       and row changes; its only fallback is directly above that label in
//       the same header cell. Exactly two Liquidity-pools buttons exist.
//
// Runs in `npm run build` BEFORE next build, so a grid change that moves the
// Liquidity column cannot deploy. A deliberate move of the droplet must update
// the frozen numbers here on purpose.
//
//   npm run verify:dex-droplet

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");
const FILE = "src/components/launchpad/DexScreener.tsx";

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}
const raw = readFileSync(join(ROOT, FILE), "utf8");
const s = stripComments(raw, FILE);

// ── The frozen, known-good templates (c57412ea — the droplet was right) ──
const FROZEN: Record<string, { tracks: string; gapPx: number }> = {
  DEX_GRID: {
    tracks: "minmax(232px,1.4fr)_90px_minmax(92px,0.7fr)_minmax(88px,0.6fr)_64px_56px_56px_56px_60px_minmax(92px,0.7fr)_88px_minmax(92px,0.7fr)_252px",
    gapPx: 8,
  },
  DEX_GRID_COMPACT: {
    tracks: "minmax(244px,1.3fr)_172px_minmax(92px,0.7fr)_minmax(88px,0.6fr)_64px_56px_56px_56px_60px_minmax(92px,0.7fr)_88px_minmax(92px,0.7fr)_252px",
    gapPx: 8,
  },
  DEX_GRID_NARROW: {
    tracks: "minmax(196px,1.4fr)_80px_minmax(84px,0.7fr)_minmax(80px,0.6fr)_56px_52px_52px_52px_56px_minmax(84px,0.7fr)_80px_minmax(84px,0.7fr)_220px",
    gapPx: 6,
  },
  DEX_GRID_COMPACT_NARROW: {
    tracks: "minmax(196px,1.3fr)_120px_minmax(84px,0.7fr)_minmax(80px,0.6fr)_56px_52px_52px_52px_56px_minmax(84px,0.7fr)_80px_minmax(84px,0.7fr)_220px",
    gapPx: 6,
  },
};
/** Liquidity is the 4th-from-last track: Liquidity · teardrop · Vol · Social. */
const LIQ_FROM_END = 4;
const GAP_PX: Record<string, number> = { "gap-1.5": 6, "gap-2": 8 };

type Track = { px: number } | { min: number; fr: number };
function parseTracks(tracks: string): Track[] {
  return tracks.split("_").map((t) => {
    const mm = /^minmax\((\d+(?:\.\d+)?)px,(\d+(?:\.\d+)?)fr\)$/.exec(t);
    if (mm) return { min: Number(mm[1]), fr: Number(mm[2]) };
    const px = /^(\d+(?:\.\d+)?)px$/.exec(t);
    if (px) return { px: Number(px[1]) };
    throw new Error(`unparsed track "${t}"`);
  });
}
/** Everything that decides the Liquidity column's x and width, at any
 *  container width: fixed px + gaps and the minmax tracks on each side
 *  (order within a side cannot move it), and its own track. */
function liquiditySignature(tracks: Track[], gap: number): string {
  const li = tracks.length - LIQ_FROM_END;
  const side = (ts: Track[], gaps: number) => {
    const fixed = ts.reduce((a, t) => a + ("px" in t ? t.px : 0), 0) + gaps * gap;
    const flex = ts
      .filter((t): t is { min: number; fr: number } => "fr" in t)
      .map((t) => `${t.min}/${t.fr}`)
      .sort()
      .join(",");
    return `${fixed}|${flex}`;
  };
  const before = side(tracks.slice(0, li), li); // a gap after every track before it
  const after = side(tracks.slice(li + 1), tracks.length - 1 - li); // a gap before every track after it
  const own = tracks[li];
  return `before ${before} · liquidity ${"px" in own ? own.px : `${own.min}/${own.fr}`} · after ${after}`;
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  The grid arithmetic places the Liquidity column exactly where the frozen grid did");
for (const [name, frozen] of Object.entries(FROZEN)) {
  const m = new RegExp(`const ${name} =\\s*"grid grid-cols-\\[([^\\]]+)\\] items-center (gap-[\\d.]+)"`).exec(s);
  if (!m) {
    check(`${name} is declared`, false, "template not found");
    continue;
  }
  const gap = GAP_PX[m[2]];
  let cur = "";
  let want = "";
  try {
    cur = liquiditySignature(parseTracks(m[1]), gap);
    want = liquiditySignature(parseTracks(frozen.tracks), frozen.gapPx);
  } catch (e) {
    check(`${name}: tracks parse`, false, String(e));
    continue;
  }
  check(`${name}: Liquidity's placement signature is unchanged`, gap === frozen.gapPx && cur === want, `now  ${cur}\n      want ${want}`);
}
check(
  "the arithmetic catches a reflow (self-test: the rocket commit's narrower token column would have failed)",
  liquiditySignature(parseTracks(FROZEN.DEX_GRID.tracks.replace("minmax(232px", "minmax(178px")), 8) !==
    liquiditySignature(parseTracks(FROZEN.DEX_GRID.tracks), 8)
);

// ─────────────────────────────────────────────────────────────────────────
section("§B  Liquidity is the 4th-from-last cell in the header and in every row");
check(
  "header: Liquidity cell · blank teardrop · Vol · Social / Actions, then the header closes",
  /<span ref=\{liqLabelRef\} data-testid="dex-liquidity-header">\s*Liquidity\s*<\/span>\s*<\/span>\s*<\/span>\s*\{\s*\}\s*<span aria-hidden \/>\s*\{\s*\}\s*<span className="text-left">\{`Vol \$\{windowShown\}`\}<\/span>\s*<span className="text-right">Social \/ Actions<\/span>\s*<\/div>/.test(s)
);
{
  const j = s.indexOf("{fmtUsd(row.liquidityUsd)}");
  const tear = s.indexOf("group/teardrop", j);
  const vol = s.indexOf("volForWindow === null", j);
  const act = s.indexOf("className={ACTION_GRID}", j);
  check("row: the Liquidity cell, then the teardrop, then Vol, then the action grid", j > 0 && tear > j && vol > tear && act > vol && !/<PctCell/.test(s.slice(j, act)));
}
check("header and rows share ONE template picker (dexGridClass)", /function dexGridClass\(compact: boolean, narrow: boolean\): string/.test(s) && (s.match(/dexGridClass\(/g) ?? []).length >= 3);

// ─────────────────────────────────────────────────────────────────────────
section("§C  The droplet: on the second-nav eye line, centred over the Liquidity header label");
check(
  "the eye-line button lives in the second-nav row (navRowRef), absolute top-0 at h-10 — the row's own control height",
  /<div ref=\{navRowRef\} className="relative flex shrink-0 items-center gap-3 pb-3 max-lg:flex-wrap">\s*(?:\{\s*\}\s*)*\{liqPos && !liqPos\.hidden && \(\s*<button[\s\S]*?aria-label="Liquidity pools"[\s\S]*?data-testid="dex-liquidity-pools"\s*style=\{\{ left: liqPos\.left \}\}\s*className="absolute top-0 z-20 inline-flex h-10 w-10/.test(s)
);
check(
  "its neighbours on that line are h-10 too: the Filter cluster (absolute left-0 top-0) and the Time range group",
  /className="absolute left-0 top-0 inline-flex h-10 items-center gap-1\.5"/.test(s) && /aria-label="Time range"[\s\S]{0,200}?className="inline-flex h-10 shrink-0/.test(s)
);
check(
  "placed from the MEASURED Liquidity header label: centre over centre, in the nav row's frame",
  /const label = liqLabelRef\.current;/.test(s) && /const centerX = l\.left \+ l\.width \/ 2;/.test(s) && /const left = Math\.round\(centerX - n\.left - LIQ_BTN_PX \/ 2\);/.test(s) && /const LIQ_BTN_PX = 40;/.test(s)
);
check(
  "re-measured on table scroll, resize (window + ResizeObserver on the table and the nav row) and when the rows change",
  /scroller\?\.addEventListener\("scroll", measureLiq/.test(s) && /window\.addEventListener\("resize", measureLiq\)/.test(s) && /ro\.observe\(navRowRef\.current\)/.test(s) && /\}, \[measureLiq, rows\.length\]\);/.test(s)
);
check(
  "it steps aside only for the row's own pills and totals; the ONLY fallback is directly above the label in the same header cell",
  /lastPill\.right \+ 8/.test(s) && /right\.left - 8/.test(s) && /\{\(!liqPos \|\| liqPos\.hidden\) && \(\s*<button[\s\S]*?data-testid="dex-liquidity-pools-stacked"\s*className="absolute bottom-full left-1\/2 mb-1/.test(s) && /sticky top-0 z-10 !items-end[^"]*pt-9/.test(s)
);
check("exactly two Liquidity-pools buttons (eye line + its stacked fallback), one rendered at a time; no geometry overlay, no far-left slot", (s.match(/aria-label="Liquidity pools"/g) ?? []).length === 2 && !/LIQ_COL_INDEX|liqHidden|liqBtnRef|tableScrollLeft|scrollbarPx/.test(s));

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
