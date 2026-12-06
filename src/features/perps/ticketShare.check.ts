// Self-check for the order ticket's share slider (ticketShare.ts). Pure.
//   npx tsx src/features/perps/ticketShare.check.ts
import { shareOfAvailable, sizeForShare } from "./ticketShare";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

eq("a quarter of what is available", sizeForShare(25, 413.55), "103.39");
eq("the whole of it", sizeForShare(100, 413.55), "413.55");
eq("a whole-dollar size has no trailing zeros", sizeForShare(50, 100), "50");
eq("nothing of it is no size", sizeForShare(0, 413.55), "");
eq("a share above the whole is held to the whole", sizeForShare(250, 100), "100");
eq("a share below nothing is no size", sizeForShare(-5, 100), "");
eq("a share that is not a number is no size", sizeForShare(Number.NaN, 100), "");
eq("nothing available: no size", sizeForShare(50, 0), "");
eq("a share too small to be a cent is no size", sizeForShare(1, 0.004), "");
eq("to the cent, without float noise", sizeForShare(33, 0.3), "0.1");

eq("a size as a share", shareOfAvailable(103.39, 413.55)?.toFixed(2), "25.00");
eq("no size is a share of nothing", shareOfAvailable(null, 413.55), 0);
eq("a size above the balance is above the whole", shareOfAvailable(500, 100), 500);
eq("nothing available: no share", shareOfAvailable(50, 0), null);
eq("a balance that is not a number: no share", shareOfAvailable(50, Number.NaN), null);
// The two agree: a share set on the slider reads back as that share.
for (const pct of [1, 10, 25, 50, 75, 100]) {
  const size = Number(sizeForShare(pct, 413.55));
  eq(`${pct}% reads back as ${pct}%`, Math.round(shareOfAvailable(size, 413.55) ?? -1), pct);
}

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
