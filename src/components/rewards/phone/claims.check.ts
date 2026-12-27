// Self-check for the slide that claims it all (claims.ts).
// Run:
//   npx tsx src/components/rewards/phone/claims.check.ts
// Pure: fetches nothing, sends nothing.
import { Cancelled, claimEach, type ClaimPart } from "./claims";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const asked: string[] = [];
let under = 0;
let most = 0;
const part = (key: string, cents: number, end: "done" | "sent" | Error): ClaimPart => ({
  key,
  name: key,
  paid: { cents, sol: 0, eth: 0 },
  claim: async () => {
    asked.push(key);
    most = Math.max(most, ++under);
    await new Promise((r) => setTimeout(r, 2));
    under -= 1;
    if (end instanceof Error) throw end;
    return { tx: `tx-${key}`, state: end };
  },
});
const run = async (...parts: ClaimPart[]) => {
  asked.length = 0;
  const came: string[] = [];
  const end = await claimEach(parts, (p, tx, done) => came.push(`${p.key} ${tx} ${done}`));
  return { ...end, came, asked: asked.join() };
};

async function main() {
  const all = await run(part("a", 100, "done"), part("b", 250, "done"), part("c", 5, "done"));
  check("all of it comes in, in order, one at a time", all.brought.cents === 355 && all.asked === "a,b,c" && all.came.length === 3 && most === 1 && all.refused.length === 0 && !all.moving, all);
  const one = await run(part("a", 100, "done"), part("b", 250, new Error("No.")), part("c", 5, "done"));
  check("one that fails is told, and the next still goes", one.brought.cents === 105 && one.asked === "a,b,c" && one.refused.length === 1 && one.refused[0].name === "b" && one.refused[0].said === "No.", one);
  const no = await run(part("a", 100, "done"), part("b", 250, new Cancelled()), part("c", 5, "done"));
  check("after one the reader refuses, nothing more is asked of them", no.brought.cents === 100 && no.asked === "a,b" && no.refused.length === 1, no);
  const later = await run(part("a", 100, "sent"));
  check("one still on its way is not said to be in", later.brought.cents === 0 && later.moving && later.came[0] === "a tx-a false", later);
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}
void main();
