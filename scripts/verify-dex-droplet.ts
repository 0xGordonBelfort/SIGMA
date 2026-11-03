// verify-dex-droplet — the Liquidity droplet's position is FROZEN (founder
// 2026-10-24), and MOVED on purpose (founder 2026-11-03: from the second-nav
// eye line into the table header, between the Liquidity and Vol labels).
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
//   §C  THE DROPLET IS A HEADER CELL (founder 2026-11-03: "between the
//       24-hour volume label and the Liquidity label on the same baseline").
//       It is the one Liquidity-pools button, in the header's teardrop cell,
//       so §A's arithmetic places it with its column. The isolated
//       LiquidityDroplet.tsx that measured the label and placed itself on the
//       second-nav eye line (founder 2026-10-24) is gone, with the nav row's
//       yield and keep-out machinery that existed only for it.
//
// Runs in `npm run build` BEFORE next build, so a grid change that moves the
// Liquidity column cannot deploy, and in CI (.github/workflows/
// dex-droplet-gate.yml) on every pull request and push to main, so it cannot
// merge. A deliberate move of the droplet must update the frozen numbers here
// on purpose.
//
//   npm run verify:dex-droplet

import { existsSync, readFileSync } from "node:fs";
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
  "header: the Liquidity cell · the teardrop cell holding the Liquidity-pools droplet · Vol · Social / Actions, then the header closes",
  /<span className="text-right">\s*<span data-testid="dex-liquidity-header">Liquidity<\/span>\s*<\/span>\s*(?:\{\s*\}\s*)*<span className="flex items-center justify-center">\s*<button(?:(?!<\/?span\b|<\/?button\b)[\s\S])*?data-testid="dex-liquidity-pools"(?:(?!<\/?span\b|<\/?button\b)[\s\S])*?<\/button>\s*<\/span>\s*(?:\{\s*\}\s*)*<span className="text-left">\{`Vol \$\{windowShown\}`\}<\/span>\s*<span className="text-right">Social \/ Actions<\/span>\s*<\/div>/.test(s)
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
section("§C  The droplet sits in the header's teardrop cell, between Liquidity and Vol (founder 2026-11-03)");
// Founder 2026-11-03: "The liquidity icon that currently sits above the word
// Liquidity moves to sit between the 24-hour volume label and the Liquidity
// label on the same baseline." It used to be an isolated component on the
// second-nav eye line that measured the Liquidity label and placed itself
// (2026-10-24). Now it is an ordinary cell of the header grid: the column
// arithmetic in §A places it, so nothing measures, yields or keeps out.
check(
  "exactly ONE Liquidity-pools button, and it is the header's: in the cell after the Liquidity label and before Vol",
  (s.match(/aria-label="Liquidity pools"/g) ?? []).length === 1 &&
    (s.match(/data-testid="dex-liquidity-pools"/g) ?? []).length === 1 &&
    s.indexOf('data-testid="dex-liquidity-header"') < s.indexOf('data-testid="dex-liquidity-pools"') &&
    s.indexOf('data-testid="dex-liquidity-pools"') < s.indexOf("{`Vol ${windowShown}`}")
);
check(
  "it opens the Liquidity Pools view, the droplet's job — the screener's only call, and the page hands it the view",
  /onClick=\{\(\) => onOpenLiquidity\?\.\(\)\}\s*aria-label="Liquidity pools"/.test(s) &&
    (s.match(/onOpenLiquidity\?\.\(\)/g) ?? []).length === 1 &&
    /<DexScreener[\s\S]{0,400}?onOpenLiquidity=\{\(\) => openLiquidity\("all"\)\}/.test(
      stripComments(readFileSync(join(ROOT, "src/components/launchpad/LaunchpadPageLayout.tsx"), "utf8"), "LaunchpadPageLayout.tsx")
    )
);
check(
  "on the labels' line: the small tile, byte for byte — no positioning that could lift it back above Liquidity (absolute, translate, top/bottom offsets)",
  /data-testid="dex-liquidity-pools"\s*className="-my-px inline-flex h-4 w-4 items-center justify-center rounded-\[4px\] border border-sky-400\/40 bg-sky-500\/15 text-sky-300 transition-colors hover:border-sky-400\/70 hover:bg-sky-500\/25 hover:text-sky-200 active:scale-\[0\.96\] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300\/70"/.test(s)
);
{
  // Nothing droplet-shaped is left on the second-nav row: from the row's
  // opening div to the table scroller.
  const navStart = s.indexOf('<div className="relative flex shrink-0 items-center gap-3 pb-3 max-lg:flex-wrap">');
  const navEnd = s.indexOf("ref={tableScrollRef}", navStart);
  check(
    "the second-nav row carries no droplet any more",
    navStart > 0 && navEnd > navStart && !/<Droplet\b|onOpenLiquidity|Liquidity pools/.test(s.slice(navStart, navEnd))
  );
}
check(
  "the measuring component is gone: no LiquidityDroplet, no anchor ref, no nav-row yield or keep-out machinery, no stacked button or header headroom",
  !existsSync(join(ROOT, "src/components/launchpad/LiquidityDroplet.tsx")) &&
    !/LiquidityDroplet|liqLabelRef|dropletBox|applyYield|keepOutControls|stripMaxPx|totalsYield/.test(s) &&
    !/dex-liquidity-pools-stacked|pt-9|!items-end/.test(s)
);
check(
  "the strip's pills stay shrink-0 + nowrap, so a narrow nav row pans the tabs instead of squeezing them",
  /function TabButton\([\s\S]{0,400}?"shrink-0 whitespace-nowrap px-3 h-8 rounded-lg/.test(s)
);

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
