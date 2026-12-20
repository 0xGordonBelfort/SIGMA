// Self-check for what a funded tester's ticket offers (activationStatus.ts).
// Pure.
//   npx tsx src/features/perps/activationStatus.check.ts
import { AGENT_READ_FAILURES, activationStatus, type ActivationStatus, type AgentState } from "./activationStatus";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const STATES: AgentState[] = ["unknown", "none", "live", "expired"];
/** The list read on the latest try: no failures in a row. */
const read = (agentState: AgentState, builderOk = true) =>
  activationStatus({ agentState, agentsRead: true, agentsFailed: 0, builderOk });
/** The list not read, after `n` failed tries in a row. */
const unread = (agentState: AgentState, n: number, builderOk = true) =>
  activationStatus({ agentState, agentsRead: false, agentsFailed: n, builderOk });

eq("the threshold is two failed reads in a row", AGENT_READ_FAILURES, 2);

// With the venue's list read, the agent decides (as it always has).
eq("list read, no agent in this browser: activate", read("none"), "needs-enable");
eq("list read, a live agent, builder approved: enabled", read("live"), "enabled");
eq("list read, a live agent, builder NOT approved: activate", read("live", false), "needs-enable");
eq("list read, an expired agent: expired", read("expired"), "expired");
eq("list read, the agent not worked out yet: checking", read("unknown"), "checking");
eq("the builder approval changes nothing for a browser with no agent", read("none", false), "needs-enable");
eq("the builder approval changes nothing for an expired agent", read("expired", false), "expired");

// THE RULE: a browser that could not read the list is never offered
// "Activate Trading" (nor "expired", which is the same button).
for (const s of STATES) {
  eq(`list unread once, agent ${s}: checking`, unread(s, 1), "checking");
  eq(`list unread ${AGENT_READ_FAILURES} times, agent ${s}: error`, unread(s, AGENT_READ_FAILURES), "error");
  eq(`list unread many times, agent ${s}: error`, unread(s, 9), "error");
  eq(`list unread once, agent ${s}, builder not approved: checking`, unread(s, 1, false), "checking");
}

// The laptop of 2026-12-08: the balance on screen through this app's server,
// no agent on record, the venue unreachable. First try, then the second.
eq("blocked browser, first failed try: checking, not Activate Trading", unread("none", 1), "checking");
eq("blocked browser, second failed try: the test network could not be reached", unread("none", 2), "error");

// No state at all offers the button while the list is unread.
const offersActivate = (s: ActivationStatus) => s === "needs-enable" || s === "expired";
let offered = 0;
for (const s of STATES) {
  for (const n of [0, 1, 2, 3]) {
    for (const builderOk of [true, false]) {
      if (offersActivate(activationStatus({ agentState: s, agentsRead: false, agentsFailed: n, builderOk }))) offered++;
    }
  }
}
eq("no unread state offers Activate Trading", offered, 0);

// The count of failures wins over a list that reads as present: the hook
// keeps the two in step (a read resets the count), and if they ever
// disagreed the failures are what the tester is told.
eq("failures in a row beat a stale list", activationStatus({ agentState: "live", agentsRead: true, agentsFailed: 2, builderOk: true }), "error");

// One failed try never shows an error: it is asked for again first.
eq("one failed try is not an error", unread("live", 1), "checking");

console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
