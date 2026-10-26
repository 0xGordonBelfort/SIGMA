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
//   §C  THE DROPLET IS ISOLATED (founder 2026-10-24: "its own isolated
//       component that measures the Liquidity header cell's bounding box
//       after layout and positions itself from that — no shared grid math,
//       no offsets, no fallback slots"). LiquidityDroplet.tsx places itself
//       from the measured label box alone, on the second-nav eye line
//       (top-0, h-10), re-measured after every layout it can observe; it has
//       no grid knowledge and no fallback position; the screener computes
//       nothing about it, and its own controls give way to it.
//
// Runs in `npm run build` BEFORE next build, so a grid change that moves the
// Liquidity column cannot deploy, and in CI (.github/workflows/
// dex-droplet-gate.yml) on every pull request and push to main, so it cannot
// merge. A deliberate move of the droplet must update the frozen numbers here
// on purpose.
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
  "header: the Liquidity cell (its label the droplet's anchor) · blank teardrop · Vol · Social / Actions, then the header closes",
  /<span className="text-right">\s*<span ref=\{liqLabelRef\} data-testid="dex-liquidity-header">\s*Liquidity\s*<\/span>\s*<\/span>\s*(?:\{\s*\}\s*)*<span aria-hidden \/>\s*(?:\{\s*\}\s*)*<span className="text-left">\{`Vol \$\{windowShown\}`\}<\/span>\s*<span className="text-right">Social \/ Actions<\/span>\s*<\/div>/.test(s)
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
section("§C  The droplet is an ISOLATED component placed from the measured Liquidity label");
const c = stripComments(readFileSync(join(ROOT, "src/components/launchpad/LiquidityDroplet.tsx"), "utf8"), "LiquidityDroplet.tsx");
check(
  "position = the anchor box's centre minus its frame's left minus half its own width — pure measurement",
  /const a = anchor\.getBoundingClientRect\(\);/.test(c) && /const f = frame\.getBoundingClientRect\(\);/.test(c) && /const next = Math\.round\(a\.left \+ a\.width \/ 2 - f\.left - btn\.offsetWidth \/ 2\);/.test(c) && /const frame = btn\?\.offsetParent/.test(c)
);
check(
  "no shared grid math and no offsets: the component knows no grid template, track, column index or pixel constant",
  !/grid-cols|minmax|dexGridClass|DEX_GRID|LIQ_|tracks|column|\b\d{2,}px\b/.test(c) && !/left:\s*[^l}\s][^}]*\+\s*\d/.test(c)
);
check(
  "the second-nav eye line: absolute top-0, h-10 w-10 (Filter's, the chips' and the pills' height)",
  /className="absolute top-0 z-20 inline-flex h-10 w-10/.test(c)
);
check(
  "re-measured after every layout it can observe: each render, ResizeObserver on the anchor and its frame, window resize, every scroll (capture), fonts settling",
  /useLayoutEffect\(\(\) => \{\s*measure\(\);\s*\}\);/.test(c) && /ro\.observe\(anchor\)/.test(c) && /ro\.observe\(frame\)/.test(c) && /window\.addEventListener\("resize", onScroll\)/.test(c) && /window\.addEventListener\("scroll", onScroll, \{ capture: true, passive: true \}\)/.test(c) && /document\.fonts\?\.ready/.test(c)
);
check(
  "NO fallback slot: drawn only while its label is at least half visible, its box inside its frame and right of every keep-out control on ITS line; otherwise NOT DRAWN — never drawn anywhere else",
  /new IntersectionObserver\(/.test(c) && /e\.intersectionRatio >= 0\.5/.test(c) && /threshold: \[0, 0\.5\]/.test(c) && /const out = next < 0 \|\| next \+ btn\.offsetWidth > frame\.clientWidth \|\| next < keepOutRight;/.test(c) && /keepOut\?: \(\) => ReadonlyArray<HTMLElement \| null>;/.test(c) && /for \(const el of keepOut\?\.\(\) \?\? \[\]\)/.test(c) && /const sharesLine = k\.top < band\.bottom && k\.bottom > band\.top;/.test(c) && /if \(sharesLine\) keepOutRight = Math\.max\(keepOutRight, k\.right - f\.left \+ KEEP_OUT_GAP_PX\);/.test(c) && /const drawn = left !== null && anchorVisible && !blocked;/.test(c) && /visibility: drawn \? "visible" : "hidden"/.test(c) && !/bottom-full|stacked/.test(c)
);
check(
  "the hidden state cannot widen the page: the measured x is rendered ONLY while drawn; hidden, the button rests at its row start (left 0), so a label scrolled off to the right never pushes the page wider (beta 2026-10-25: phones zoomed out to 910px, narrow desktops scrolled sideways)",
  /style=\{\{\s*left: drawn \? left : 0,\s*visibility: drawn \? "visible" : "hidden",?\s*\}\}/.test(c) &&
    // exactly one style prop, and no other way to render the measured x
    (c.match(/style=\{/g) ?? []).length === 1 &&
    !/translate-x|translateX|translate(?:3d)?\(|marginLeft|insetInlineStart/.test(c) &&
    // no imperative route to the rendered x (style writes, setProperty,
    // Object.assign, a style attribute), and the measurement never reads the
    // button's horizontal position (only band.top / band.bottom), so the
    // hidden-at-0 vs drawn-at-x switch can never feed back into `blocked`
    !/\.style\b|setAttribute\(\s*["']style|\.offsetLeft\b|getComputedStyle\(|\bband\.(?!top\b|bottom\b)/.test(c)
);
check(
  "the screener computes nothing about the droplet: it mounts the component once in the second-nav row and hands it the anchor",
  (s.match(/<LiquidityDroplet\b/g) ?? []).length === 1 && /<div ref=\{navRowRef\} className="relative flex shrink-0 items-center gap-3 pb-3 max-lg:flex-wrap">\s*(?:\{\s*\}\s*)*<LiquidityDroplet\s*anchorRef=\{liqLabelRef\}\s*onOpen=\{\(\) => onOpenLiquidity\?\.\(\)\}\s*onPlaced=\{setDropletBox\}\s*keepOut=\{keepOutControls\}\s*\/>/.test(s) && !/measureLiq|liqPos|LIQ_BTN_PX|getBoundingClientRect\(\)[^;]*liqLabel/.test(s)
);
check(
  "exactly ONE Liquidity-pools button in the app's DEX surface (the component's); none in the screener, no stacked button, no header headroom for one",
  !/aria-label="Liquidity pools"/.test(s) && (c.match(/aria-label="Liquidity pools"/g) ?? []).length === 1 && !/dex-liquidity-pools-stacked|pt-9|!items-end/.test(s)
);
check(
  "the nav's own controls give way: the strip shrinks ONLY on a real overlap with its natural span (never below its first pill), the totals yield; both re-run on every resize — the droplet never moves",
  /const naturalRight = strip\.offsetLeft \+ strip\.scrollWidth;/.test(s) && /sameLine && dropletBox\.left - 8 < naturalRight/.test(s) && /style=\{stripMaxPx !== null \? \{ maxWidth: stripMaxPx \} : undefined\}/.test(s) && /className=\{totalsYield \? "hidden" : "hidden items-center gap-3 min-\[1440px\]:inline-flex"\}/.test(s) && /new ResizeObserver\(\(\) => applyYield\(\)\)/.test(s) && /window\.addEventListener\("resize", applyYield\)/.test(s)
);
check(
  "the strip's span is stable under its own maxWidth: every pill is shrink-0 + nowrap, so a narrowed strip pans instead of squeezing and the yield cannot undo itself",
  /function TabButton\([\s\S]{0,400}?"shrink-0 whitespace-nowrap px-3 h-8 rounded-lg/.test(s)
);
check(
  "the keep-out set is every left control that can share the droplet's line: the Filter cluster, the Time range group and the first sub-tab pill",
  /farLeftRef\.current,\s*timeRangeRef\.current,\s*\(subTabsRef\.current\?\.querySelector\("button"\) as HTMLElement \| null\) \?\? null,/.test(s) && /<div ref=\{farLeftRef\} className="absolute left-0 top-0/.test(s) && /<div ref=\{timeRangeRef\} className="ml-\[176px\] shrink-0 lg:ml-\[221px\]">\s*<TimeRangeSelector/.test(s)
);
check(
  "its neighbours on the eye line are h-10: the Filter cluster (absolute left-0 top-0) and the Time range group",
  /className="absolute left-0 top-0 inline-flex h-10 items-center gap-1\.5"/.test(s) && /aria-label="Time range"[\s\S]{0,200}?className="inline-flex h-10 shrink-0/.test(s)
);

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
