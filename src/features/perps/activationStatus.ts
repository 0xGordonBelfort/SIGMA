// WHAT A FUNDED TESTER'S TICKET OFFERS, from what is known of this browser's
// agent and of the venue's list of the account's agents. useTesterPerps.ts
// reads both and runs this as the last step of its status.
//
// The rule this file is here for: "Activate Trading" is offered only when
// the venue's list HAS BEEN READ. Activating signs two approvals in this
// browser and posts them from it straight to the venue; a browser that
// cannot read the list cannot post them either.
//
// Why it needed saying (2026-12-08): from that day a browser that cannot
// reach the venue has the account's balance on screen through this app's
// server (hl/accountFallback.ts). With no agent on record such a browser was
// then offered "Activate Trading", a button that could only fail. Before, the
// missing balance had made the status an error one step earlier, so the case
// never reached this one.
//
//   • the list could not be read AGENT_READ_FAILURES times in a row: "error"
//     (the Account card says the test network could not be reached), whatever
//     this browser holds;
//   • it could not be read on the latest try, or what this browser holds is
//     not worked out yet: "checking" (the next try is seconds away);
//   • otherwise by the agent: a live one with the builder approval in place is
//     "enabled", an expired one is "expired", and none, or a live one without
//     the approval, is "needs-enable".
//
// Pure. activationStatus.check.ts runs it. Nothing here sends, signs or holds
// a key.

/** This browser's agent against the venue's list. "none": no agent on record
 *  in this browser. "unknown": not worked out yet (the record has not been
 *  read from this browser, or the list has not been read since the agent was
 *  approved). */
export type AgentState = "unknown" | "none" | "live" | "expired";

/** After this many failed reads of the venue's agent list in a row the tester
 *  is shown an error, rather than "checking" for ever. */
export const AGENT_READ_FAILURES = 2;

export type ActivationStatus = "error" | "checking" | "enabled" | "expired" | "needs-enable";

export function activationStatus(i: {
  agentState: AgentState;
  /** Whether the venue's agent list was read on the latest try. */
  agentsRead: boolean;
  /** How many tries at it have failed in a row. */
  agentsFailed: number;
  /** Whether the builder approval this build asks for is in place. */
  builderOk: boolean;
}): ActivationStatus {
  if (i.agentsFailed >= AGENT_READ_FAILURES) return "error";
  if (!i.agentsRead || i.agentState === "unknown") return "checking";
  if (i.agentState === "live") return i.builderOk ? "enabled" : "needs-enable";
  return i.agentState === "expired" ? "expired" : "needs-enable";
}
