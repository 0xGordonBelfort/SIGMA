// Verification harness for the oracle + dispute policy (Item 1).
//
// Pure-function assertions — no database, no clock, no network. Run with:
//   npx tsx scripts/verify-oracle-dispute.ts
//
// The settlement gate is the single thing standing between a frozen market and
// a payout, so every state it can be in is asserted here rather than reasoned
// about in a review comment.

import { readFileSync } from "fs";
import {
  settlementGate,
  canPropose,
  bondRawFor,
  disputeSettlement,
  disputeWindowSecFor,
  oracleSourceFor,
  AUTOMATED_STALL_MS,
  DISPUTE_WINDOW_DEFAULT_SEC,
  DISPUTE_WINDOW_MAX_SEC,
  DISPUTE_WINDOW_MIN_SEC,
} from "../src/lib/predictions/oracle/policy";
import { parseHermes } from "../src/lib/predictions/oracle/resolvers";

let pass = 0;
let fail = 0;
function ok(label: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra !== undefined ? ` → ${JSON.stringify(extra)}` : ""}`);
  }
}

const NOW = 1_700_000_000_000;
const future = new Date(NOW + 60_000);
const past = new Date(NOW - 60_000);

console.log("\n── settlementGate: only FINAL pays ──");
ok(
  "UNRESOLVED refuses",
  settlementGate({ resolutionState: "UNRESOLVED", disputeWindowEndsAt: null }, NOW).ok === false
);
{
  const g = settlementGate({ resolutionState: "PROPOSED", disputeWindowEndsAt: future }, NOW);
  ok("PROPOSED inside the window refuses", !g.ok);
  ok("…with WINDOW_OPEN and a retry time", !g.ok && g.code === "WINDOW_OPEN" && g.retryAtMs === future.getTime(), g);
}
{
  const g = settlementGate({ resolutionState: "PROPOSED", disputeWindowEndsAt: past }, NOW);
  ok("PROPOSED past the window STILL refuses (finalize must run)", !g.ok && g.code === "AWAITING_FINALIZE", g);
}
{
  const g = settlementGate({ resolutionState: "PROPOSED", disputeWindowEndsAt: null }, NOW);
  ok("PROPOSED with no window end fails CLOSED", !g.ok && g.code === "WINDOW_UNKNOWN", g);
}
ok(
  "DISPUTED refuses",
  settlementGate({ resolutionState: "DISPUTED", disputeWindowEndsAt: past }, NOW).ok === false
);
ok(
  "ARBITRATION refuses",
  settlementGate({ resolutionState: "ARBITRATION", disputeWindowEndsAt: past }, NOW).ok === false
);
ok("FINAL pays", settlementGate({ resolutionState: "FINAL", disputeWindowEndsAt: past }, NOW).ok === true);
{
  const g = settlementGate(
    { resolutionState: "FINAL", disputeWindowEndsAt: past, openDisputes: 1 },
    NOW
  );
  ok("FINAL with an open dispute row refuses (inconsistent state)", !g.ok && g.code === "DISPUTE_OPEN", g);
}
{
  // Boundary: exactly at the deadline the window is CLOSED, not open.
  const g = settlementGate({ resolutionState: "PROPOSED", disputeWindowEndsAt: new Date(NOW) }, NOW);
  ok("at the exact deadline the window is closed", !g.ok && g.code === "AWAITING_FINALIZE", g);
}

console.log("\n── canPropose: the creator-as-oracle elimination ──");
ok(
  "AUTOMATED: creator refused",
  canPropose({ source: "AUTOMATED", isCreator: true, isAdmin: false, hasBond: true }).ok === false
);
ok(
  "AUTOMATED: even an ADMIN is refused",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true }).ok === false
);
// The stall void (audit F001): an AUTOMATED market whose resolver refuses
// forever must still have a settlement path — but only a VOID, only by an
// admin, only after the stall threshold. A side is never proposable by hand.
ok(
  "AUTOMATED: an ADMIN VOID before the stall threshold is refused",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true, isVoid: true, stalledMs: AUTOMATED_STALL_MS - 1, isOnChain: false }).ok === false
);
ok(
  "AUTOMATED: an ADMIN VOID past the stall threshold is admitted",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true, isVoid: true, stalledMs: AUTOMATED_STALL_MS, isOnChain: false }).ok === true
);
// An escrow market's DB row stays UNRESOLVED until the chain's resolve is
// mirrored; a DB void there would finalize CANCELLED while the Market PDA is
// still Open. The stall void is off-chain only.
ok(
  "AUTOMATED: an ADMIN VOID on an ON-CHAIN (escrow) market past the stall is refused",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true, isVoid: true, stalledMs: AUTOMATED_STALL_MS * 10, isOnChain: true }).ok === false
);
ok(
  "AUTOMATED: an ADMIN VOID with on-chain-ness unknown is refused (fails closed)",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true, isVoid: true, stalledMs: AUTOMATED_STALL_MS * 10 }).ok === false
);
ok(
  "canUserPropose passes isOnChain from escrowAddress / PARIMUTUEL",
  /isOnChain:\s*args\.market\.escrowAddress !== null \|\| args\.market\.engine === "PARIMUTUEL"/.test(
    readFileSync(new URL("../src/lib/predictions/oracle/service.ts", import.meta.url), "utf8")
  )
);
ok(
  "AUTOMATED: an ADMIN SIDE past the stall threshold is still refused",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true, isVoid: false, stalledMs: AUTOMATED_STALL_MS * 10 }).ok === false
);
ok(
  "AUTOMATED: the CREATOR's VOID past the stall threshold is refused",
  canPropose({ source: "AUTOMATED", isCreator: true, isAdmin: false, hasBond: true, isVoid: true, stalledMs: AUTOMATED_STALL_MS * 10 }).ok === false
);
ok(
  "AUTOMATED: an unknown stall never opens the void path",
  canPropose({ source: "AUTOMATED", isCreator: false, isAdmin: true, hasBond: true, isVoid: true }).ok === false
);
ok(
  "BONDED_CREATOR: creator WITHOUT a bond is refused",
  canPropose({ source: "BONDED_CREATOR", isCreator: true, isAdmin: false, hasBond: false }).ok === false
);
ok(
  "BONDED_CREATOR: creator WITH a bond may propose",
  canPropose({ source: "BONDED_CREATOR", isCreator: true, isAdmin: false, hasBond: true }).ok === true
);
ok(
  "BONDED_CREATOR: a stranger is refused",
  canPropose({ source: "BONDED_CREATOR", isCreator: false, isAdmin: false, hasBond: true }).ok === false
);
ok(
  "DISPUTE_ONLY: the CREATOR is refused (no bond exists to slash)",
  canPropose({ source: "DISPUTE_ONLY", isCreator: true, isAdmin: false, hasBond: false }).ok === false
);
ok(
  "DISPUTE_ONLY: moderation may propose",
  canPropose({ source: "DISPUTE_ONLY", isCreator: false, isAdmin: true, hasBond: false }).ok === true
);

console.log("\n── an EMPTY POT needs no bond (canPropose's hasBond input) ──");
{
  // The service passes hasBond = potIsEmpty || bond > 0. Asserted at the
  // policy boundary: with the pot empty, the creator must be permitted, or a
  // market nobody bet on can never be resolved by anyone.
  ok(
    "BONDED_CREATOR + empty pot: the creator may propose",
    canPropose({ source: "BONDED_CREATOR", isCreator: true, isAdmin: false, hasBond: true }).ok === true
  );
  ok(
    "BONDED_CREATOR + a real pot and NO bond: still refused",
    canPropose({ source: "BONDED_CREATOR", isCreator: true, isAdmin: false, hasBond: false }).ok === false
  );
}

console.log("\n── oracleSourceFor ──");
ok(
  "complete price spec → AUTOMATED",
  oracleSourceFor({ pythFeedId: "0xab", comparator: "GTE", thresholdUsd: 60000 }) === "AUTOMATED"
);
ok(
  "feed id but NO threshold → not automated (partial spec)",
  oracleSourceFor({ pythFeedId: "0xab", comparator: "GTE", thresholdUsd: null }) !== "AUTOMATED"
);
ok(
  "threshold of ZERO is still a threshold (not treated as absent)",
  oracleSourceFor({ pythFeedId: "0xab", comparator: "GTE", thresholdUsd: 0 }) === "AUTOMATED"
);
ok(
  "no spec + on-chain escrow → BONDED_CREATOR",
  oracleSourceFor({ escrowAddress: "PDA111" }) === "BONDED_CREATOR"
);
ok("no spec, paper market → DISPUTE_ONLY", oracleSourceFor({}) === "DISPUTE_ONLY");

console.log("\n── disputeWindowSecFor ──");
ok("AUTOMATED gets NO window", disputeWindowSecFor("AUTOMATED") === 0);
ok("AUTOMATED ignores an override", disputeWindowSecFor("AUTOMATED", 7200) === 0);
ok("DISPUTE_ONLY default is 4h", disputeWindowSecFor("DISPUTE_ONLY") === DISPUTE_WINDOW_DEFAULT_SEC);
ok("an over-long override is capped at 8h", disputeWindowSecFor("DISPUTE_ONLY", 99999) === DISPUTE_WINDOW_MAX_SEC);
ok("a tiny override is floored at 15m", disputeWindowSecFor("BONDED_CREATOR", 1) === DISPUTE_WINDOW_MIN_SEC);
ok("a zero override cannot disable the window", disputeWindowSecFor("DISPUTE_ONLY", 0) === DISPUTE_WINDOW_MIN_SEC);
ok("a NEGATIVE override cannot disable it either", disputeWindowSecFor("DISPUTE_ONLY", -500) === DISPUTE_WINDOW_MIN_SEC);

console.log("\n── bondRawFor ──");
ok("10% of a 1000-unit pot is 100", bondRawFor(1000n, 1000, 1n) === 100n);
ok("the floor applies to a tiny pot", bondRawFor(10n, 1000, 50n) === 50n);
ok("an empty pot yields 0 (caller must refuse)", bondRawFor(0n, 1000, 50n) === 0n);
ok("proportional beats the floor when larger", bondRawFor(1_000_000n, 1000, 50n) === 100_000n);

console.log("\n── disputeSettlement ──");
{
  const r = disputeSettlement({ status: "UPHELD", bondRaw: 100n, proposerBondRaw: 500n });
  ok("UPHELD: bond back + 50% reward = 150", r.payoutRaw === 150n, r);
  ok("…and the proposer is slashed exactly the reward", r.proposerSlashedRaw === 50n, r);
}
{
  const r = disputeSettlement({ status: "UPHELD", bondRaw: 100n, proposerBondRaw: 20n });
  ok("UPHELD: the reward is CAPPED by the proposer's bond", r.payoutRaw === 120n, r);
  ok("…never paying out more than was staked", r.proposerSlashedRaw === 20n, r);
}
{
  const r = disputeSettlement({ status: "UPHELD", bondRaw: 100n, proposerBondRaw: null });
  ok("UPHELD with NO proposer bond: bond back, no reward", r.payoutRaw === 100n && r.proposerSlashedRaw === 0n, r);
}
{
  const r = disputeSettlement({ status: "REJECTED", bondRaw: 100n, proposerBondRaw: 500n });
  ok("REJECTED forfeits the whole bond", r.payoutRaw === 0n, r);
}
{
  const r = disputeSettlement({ status: "WITHDRAWN", bondRaw: 100n, proposerBondRaw: 500n });
  ok("WITHDRAWN returns the bond, slashes nobody", r.payoutRaw === 100n && r.proposerSlashedRaw === 0n, r);
}

console.log("\n── parseHermes: refuses anything it does not recognise ──");
ok(
  "a well-formed body parses",
  parseHermes({ parsed: [{ price: { price: "6421344000000", expo: "-8" } }] }) === 64213.44
);
ok("null → null", parseHermes(null) === null);
ok("empty parsed → null", parseHermes({ parsed: [] }) === null);
ok("missing price → null", parseHermes({ parsed: [{}] }) === null);
ok("non-numeric price → null", parseHermes({ parsed: [{ price: { price: "abc", expo: "-8" } }] }) === null);
ok(
  "an absurd exponent is refused",
  parseHermes({ parsed: [{ price: { price: "1", expo: "-99" } }] }) === null
);
ok(
  "a positive exponent is refused",
  parseHermes({ parsed: [{ price: { price: "1", expo: "2" } }] }) === null
);
ok(
  "a zero price is refused",
  parseHermes({ parsed: [{ price: { price: "0", expo: "-8" } }] }) === null
);
ok(
  "an unfamiliar envelope is NOT mined for a number",
  parseHermes({ result: { value: 64213.44 } }) === null
);

console.log("\n── a price feed is addressed by IDENTITY, never by ticker ──");
{
  // Regression guard for a real money bug: the fallback used to resolve a feed
  // id to a ticker and look that ticker up across every chain. The live sync
  // carries two rows symbolled "SOL" ($0.0000002886 and $101.73), neither of
  // them Solana, so a SOL market would have settled against an impostor.
  const src = readFileSync(
    new URL("../src/lib/predictions/oracle/resolvers.ts", import.meta.url),
    "utf8"
  );
  ok("no symbol→price lookup survives in the resolver", !/FEED_ID_TO_SYMBOL/.test(src));
  ok("the resolver does not query the token sync at all", !/marketToken/.test(src));
  ok("the fallback is keyed by feed id", /FEED_ID_TO_FALLBACK/.test(src));
  ok(
    "BTC has NO fallback wired (it must fall through, not approximate)",
    !/e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43["']?\s*:\s*["']SOL_USD_ORACLE/.test(src)
  );
}

console.log("\n── the settlement gate is TOTAL: no state is silently payable ──");
{
  // Every state the enum can hold must be decided explicitly. A new variant
  // added later without a decision would show up here as a permissive default
  // rather than in production as a payout nobody gated.
  const states = ["UNRESOLVED", "PROPOSED", "DISPUTED", "ARBITRATION", "FINAL"] as const;
  const payable = states.filter(
    (st) => settlementGate({ resolutionState: st, disputeWindowEndsAt: past }, NOW).ok
  );
  ok("exactly ONE state pays, and it is FINAL", payable.length === 1 && payable[0] === "FINAL", payable);
  const coded = states
    .filter((st) => st !== "FINAL")
    .every((st) => {
      const g = settlementGate({ resolutionState: st, disputeWindowEndsAt: past }, NOW);
      return !g.ok && typeof g.code === "string" && g.code.length > 0 && !!g.message;
    });
  ok("every refusal carries a code AND a human message", coded);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
