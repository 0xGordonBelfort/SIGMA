// Self-check for the perps page's scale factor (perpsScaleFor) and what the
// shell takes beyond the known bars (perpsShellExtra). Pure.
//   npx tsx src/features/perps/pageScale.check.ts
import {
  PERPS_CHROME_H,
  PERPS_DESIGN_W,
  PERPS_MIN_W,
  PERPS_PANE_MIN_H,
  PERPS_SCALE_MIN,
  perpsScaleFor,
  perpsShellExtra,
} from "./pageScale";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

// By width: the one factor.
eq("the design width: as designed", perpsScaleFor(PERPS_DESIGN_W), 1);
eq("wider than the design: as designed, never larger", perpsScaleFor(1920), 1);
eq("one pixel under: scaled", perpsScaleFor(1439), 0.999);
eq("a 1280px laptop", perpsScaleFor(1280), 0.889);
eq("the app's own pane, about 1177px", perpsScaleFor(1177), 0.817);
eq("the breakpoint itself is still scaled", perpsScaleFor(PERPS_MIN_W), 0.711);
eq("under the breakpoint nothing is scaled (the tab is not mounted)", perpsScaleFor(1023), 1);
eq("a phone", perpsScaleFor(390), 1);
eq("no width yet", perpsScaleFor(0), 1);
eq("not a number", perpsScaleFor(Number.NaN), 1);

// A window of the design's shape is the design at the width's factor: the
// bars are drawn at the factor too, so the height never comes into it.
eq("what the page needs at full size: the bars and the columns", PERPS_CHROME_H + PERPS_PANE_MIN_H, 845);
eq("1440 x 900: as designed", perpsScaleFor(1440, 900), 1);
eq("1152 x 720, the same shape: the width's 0.8", perpsScaleFor(1152, 720), 0.8);
eq("1024 x 640, the same shape: the width's 0.711 (it was 0.671 while the bars kept their size)", perpsScaleFor(1024, 640), 0.711);
eq("1280 x 800", perpsScaleFor(1280, 800), 0.889);
eq("a tall, narrow window: the width's", perpsScaleFor(1177, 937), 0.817);
eq("the founder's pane, 1507 x 937: as designed", perpsScaleFor(1507, 937), 1);

// The one exception: a window too short for its width.
eq("1440 x 845 holds the page as designed", perpsScaleFor(1440, 845), 1);
eq("1440 x 760 does not: the height's factor", perpsScaleFor(1440, 760), 0.899);
eq("1440 x 640", perpsScaleFor(1440, 640), 0.757);
eq("the smaller of the two: height wins on a wide, short window", perpsScaleFor(1280, 600), 0.71);
eq("width wins where the window is tall enough for it", perpsScaleFor(1100, 700), 0.764);
eq(
  "the columns always come out at least 619px tall in their own pixels",
  [760, 700, 640, 560, 480].every((h) => {
    const k = perpsScaleFor(1440, h);
    return (h - PERPS_CHROME_H * k) / k >= 619 + 3;
  }),
  true
);
eq("a height not known yet counts as enough", [perpsScaleFor(1280, null), perpsScaleFor(1280, 0), perpsScaleFor(1280)], [0.889, 0.889, 0.889]);
eq("never under the floor", perpsScaleFor(1440, 120), PERPS_SCALE_MIN);
eq("under the breakpoint the height is not read either", perpsScaleFor(900, 200), 1);

// What the shell takes that is not drawn at the factor.
eq("a banner over the page is height the page cannot have", perpsScaleFor(1440, 900, 80), 0.97);
eq("nothing extra, or nonsense, is nothing", [perpsScaleFor(1440, 900, 0), perpsScaleFor(1440, 900, -40), perpsScaleFor(1440, 900, Number.NaN)], [1, 1, 1]);
eq("as built the shell takes nothing extra: window less columns less the bars at the factor", [perpsShellExtra(900, 679, 1), perpsShellExtra(720, 543, 0.8), perpsShellExtra(640, 483, 0.711)], [0, 0, 0]);
eq("a few pixels of rounding are nothing", [perpsShellExtra(900, 676, 1), perpsShellExtra(720, 540, 0.8)], [0, 0]);
eq("a 40px banner is counted, in steps of 4", [perpsShellExtra(900, 639, 1), perpsShellExtra(720, 502, 0.8), perpsShellExtra(900, 637.4, 1)], [40, 40, 40]);
eq("nonsense is nothing", perpsShellExtra(Number.NaN, 600, 1), 0);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
