// verify-auction-invariants — the app rules that keep escrowed (on-chain)
// auctions and the diamonds ledger from stepping on each other.
//
// ── WHAT THIS IS ──
// SOL auctions settle ON CHAIN through programs/sigma-nft-auction. The old
// SOL path was a signed memo that moved no money and could not make the
// seller deliver; it is deleted (decision 10). The diamonds path stays a
// server-side ledger. docs/auction-p0-app-work-2026-11-14.md is the plan.
//
// ── WHAT THIS GATE PINS (PR A) ──
//   §A  the memo path is gone: no bidTx.ts / listTx.ts, nothing imports
//       them, no route verifies a memo
//   §B  SOL is refused (ESCROW_PENDING) at create, list and bid until the
//       escrow routes land (PR C)
//   §C  the diamonds settle cron and the claim route never touch a SOL row:
//       the cron would otherwise flip an escrowed auction to ENDED with the
//       app's own top bid as the winner (§6.1 of the plan)
//   §D  no minimum duration (founder D12, 2026-11-15) and the SOL opening
//       floor is the program's 0.001 SOL, not a stricter app one
//
// PR B adds the settlementMode column and the reveal rules; PR C replaces
// §B with the escrow routes. Each of those changes this gate on purpose.
// Static checks read comment-stripped source, so a comment can never
// satisfy a check.
//
//   npm run verify:auction-invariants

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");
let failures = 0;
function check(ok: boolean, label: string): void {
  if (ok) console.log(`  ✓ ${label}`);
  else {
    failures += 1;
    console.error(`  ✗ ${label}`);
  }
}
function code(rel: string): string {
  const p = join(ROOT, rel);
  return existsSync(p) ? stripComments(readFileSync(p, "utf8"), p) : "";
}
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const CREATE = "src/app/api/auctions/route.ts";
const LIST = "src/app/api/auctions/[id]/list/route.ts";
const BID = "src/app/api/auctions/[id]/bid/route.ts";
const CLAIM = "src/app/api/auctions/[id]/claim/route.ts";
const SETTLE = "src/lib/auctions/settle.ts";
const CREATE_MODAL = "src/components/auctions/CreateAuctionModal.tsx";

console.log("§A  the memo SOL path is deleted");
check(!existsSync(join(ROOT, "src/lib/auctions/bidTx.ts")), "src/lib/auctions/bidTx.ts does not exist");
check(!existsSync(join(ROOT, "src/lib/auctions/listTx.ts")), "src/lib/auctions/listTx.ts does not exist");
const importers = walk(join(ROOT, "src"))
  .filter((p) => /auctions\/(bidTx|listTx)["']/.test(stripComments(readFileSync(p, "utf8"), p)))
  .map((p) => relative(ROOT, p));
check(importers.length === 0, `nothing under src/ imports bidTx or listTx${importers.length ? ` (found: ${importers.join(", ")})` : ""}`);
for (const f of [LIST, BID]) {
  const s = code(f);
  check(!/MEMO_PROGRAM_ID|getParsedTransaction|verify(List|Bid)Memo/.test(s), `${f} verifies no memo`);
}

console.log("§B  SOL is refused until the escrow routes land");
for (const f of [CREATE, LIST, BID]) {
  const s = code(f);
  check(
    /currency === "SOL"\)\s*\{\s*return NextResponse\.json\(\s*\{\s*error:\s*"ESCROW_PENDING"/.test(s),
    `${f} refuses SOL with ESCROW_PENDING`
  );
}

console.log("§C  the diamonds cron and claim never touch a SOL row");
{
  const s = code(SETTLE);
  check(
    /findMany\(\{\s*where:\s*\{\s*status:\s*"LIVE",\s*currency:\s*"DIAMONDS"/.test(s),
    "settle.ts selects LIVE rows with currency DIAMONDS only"
  );
  check(
    /updateMany\(\{\s*where:\s*\{\s*id,\s*status:\s*"LIVE",\s*currency:\s*"DIAMONDS"/.test(s),
    "settle.ts's guarded LIVE → ENDED flip carries currency DIAMONDS"
  );
  check(/if \(a\.currency !== "DIAMONDS"\) return "skip"/.test(s), "settleOne skips a non-diamonds row before moving anything");
}
{
  const s = code(CLAIM);
  check(/if \(a\.currency !== "DIAMONDS"\)/.test(s), "claim refuses a non-diamonds row");
  check(/status:\s*"ENDED",\s*currency:\s*"DIAMONDS",\s*claimedAt:\s*null/.test(s), "claim's guarded flip carries currency DIAMONDS");
}

console.log("§D  no minimum duration; the SOL floor is the program's");
{
  const s = code(CREATE);
  check(/durationSecs:\s*z\.number\(\)\.int\(\)\.positive\(\)\.max\(30 \* 24 \* 3600\)/.test(s), "create accepts any positive duration up to 30 days");
  check(!/\.min\(3600\)/.test(s), "create has no 3600 s floor");
  const m = code(CREATE_MODAL);
  check(/MIN_START[^=]*=\s*\{\s*SOL:\s*0\.001,/.test(m), "the create modal's SOL floor is 0.001 (MIN_START_LAMPORTS)");
  check(/label:\s*"20m",\s*s:\s*20 \* 60/.test(m), "the create modal offers a 20-minute duration");
  const prog = code("programs/sigma-nft-auction/src/lib.rs");
  check(/pub const MIN_START_LAMPORTS: u64 = 1_000_000;/.test(prog), "the program's opening floor is still 0.001 SOL");
  check(/pub const MAX_DURATION_SECS: i64 = 30 \* 86_400;/.test(prog), "the program's duration ceiling is still 30 days");
}

if (failures) {
  console.error(`\nverify-auction-invariants: ${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nverify-auction-invariants: all checks passed");
