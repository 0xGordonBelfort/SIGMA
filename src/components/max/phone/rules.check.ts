// npx tsx --tsconfig tsconfig.json src/components/max/phone/rules.check.ts
import { FIRST_RULES, type AssetKind } from "@/lib/max/agent/types";
import { changedFrom, draftOf, rulesOf, toggled, wrongIn } from "./rules";

let ok = 0;
let failed = 0;
const check = (name: string, good: boolean, said: unknown = "") => {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `  ${String(said)}`}`);
};

const KINDS: AssetKind[] = ["tokens", "stocks", "perps"];
const first = draftOf(FIRST_RULES);
check("the first rules can be saved as they are", wrongIn(first, KINDS) === null && !changedFrom(FIRST_RULES, first, KINDS));
check("...and are saved as they were", JSON.stringify(rulesOf(first, KINDS)) === JSON.stringify(FIRST_RULES), JSON.stringify(rulesOf(first, KINDS)));
check("a limit left empty, or nothing at all", wrongIn({ ...first, day: "" }, KINDS) === "Set both limits" && wrongIn({ ...first, position: "0" }, KINDS) === "Set both limits");
check("no more than the most", wrongIn({ ...first, position: "100001" }, KINDS) === "The most is $100,000" && wrongIn({ ...first, day: "100000" }, KINDS) === null);
check("it has to trade something", wrongIn({ ...first, can: [] }, KINDS) === "Pick what it can trade");
check("a kind goes in and out", toggled(first, "perps").can.join() === "tokens,stocks,perps" && toggled(toggled(first, "perps"), "tokens").can.join() === "stocks,perps");
check("a change is a change", changedFrom(FIRST_RULES, toggled(first, "perps"), KINDS) && changedFrom(FIRST_RULES, { ...first, day: "75" }, KINDS) && !changedFrom(FIRST_RULES, { ...first, day: "050" }, KINDS));
const older = { ...FIRST_RULES, can: ["tokens", "stocks", "thesis"] as AssetKind[] };
check("what can't be traded here is not offered, is no change, and is not saved", !changedFrom(older, draftOf(older), KINDS) && rulesOf(draftOf(older), KINDS).can.join() === "tokens,stocks" && wrongIn({ ...first, can: ["thesis"] }, KINDS) !== null);
check("they are saved in one order, however they were picked", rulesOf({ ...first, can: ["perps", "tokens"] }, KINDS).can.join() === "tokens,perps");

console.log(`${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
