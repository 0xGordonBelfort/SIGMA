#!/usr/bin/env tsx
// Sigma Perps — fund testers' own TEST-network accounts with test USDC from
// Sigma's test wallet. Founder-run. TEST NETWORK ONLY.
//
//   DRY RUN (the default; sends nothing, writes nothing):
//     npx tsx --env-file=.env.local scripts/perps-testnet-fund.ts --to 0xabc… [--to 0xdef…]
//     npx tsx --env-file=.env.local scripts/perps-testnet-fund.ts --list testers.txt
//   (each tester ends up with $25 unless --amount says otherwise)
//   SEND (after the founder has read the dry-run table):
//     … same arguments … --send        (asks you to type the batch total)
//
// Options:
//   --amount <usd>            what each tester should END UP with (default 25,
//                             founder 2026-11-22; still subject to the caps)
//   --to <address>            a destination (repeatable)
//   --list <file>             destinations, one per line (# comments allowed)
//   --no-activation           do not add the venue's one-time 1 USDC account
//                             activation fee for a brand-new address
//   --max-per-address <usd>   per-address cap (default 100, hard ceiling 500)
//   --max-total <usd>         batch-total cap (default 1000, hard ceiling 5000)
//
// RULES THIS FILE KEEPS
//   - Test network only: every client comes from src/features/perps/hl/
//     testnetClients.ts, which asserts the testnet flag AND the testnet URL.
//     There is no flag that changes the network; --mainnet is refused.
//   - Reads HL_TESTNET_USER_PRIVATE_KEY (Sigma's test wallet main key) from the
//     environment at run time. It is never printed, logged or written; only
//     public addresses reach the terminal.
//   - Refuses as a destination: the source, the shared test wallet
//     (HL_TESTNET_USER_ADDRESS), its agent, the builder, a duplicate, a
//     malformed address, an address the venue says is an agent / vault /
//     sub-account, and any address with CONTRACT CODE on Base, Robinhood
//     Chain or HyperEVM (a smart wallet cannot sign the approvals, so funds
//     sent there are stranded — testers must give their EMBEDDED wallet).
//   - Idempotent. The venue's own ledger of the source's outgoing transfers
//     (info userNonFundingLedgerUpdates) is the source of truth: a
//     destination it shows as already paid is skipped. On top of that, each
//     SIGNED payload is written to ~/.sigma-perps/funding-ledger.json (outside
//     every worktree) BEFORE it is posted; a retry re-posts the SAME payload
//     (same nonce, so the venue cannot take it twice) instead of re-signing.
//   - --send asks you to type the batch total before anything is posted.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { createPublicClient, http, type Chain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { signUserSignedAction } from "@nktkas/hyperliquid/signing";
import { UsdSendTypes } from "@nktkas/hyperliquid/api/exchange";
import { testnetInfo, testnetTransport } from "../src/features/perps/hl/testnetClients";
import { evmRpcUrl } from "../src/lib/wallets/evmRpc";

const HARD_MAX_PER_ADDRESS = 500;
const HARD_MAX_TOTAL = 5000;
const ACTIVATION_FEE = 1;
/** User-signed actions from a local key: the chain the setup script has
 *  always used on the test network (Arbitrum Sepolia). */
const SIGNATURE_CHAIN_ID = "0x66eee";
const TWO_DAYS = 2 * 86_400_000;
const LEDGER_DIR = join(homedir(), ".sigma-perps");
const LEDGER = join(LEDGER_DIR, "funding-ledger.json");

type Hex = `0x${string}`;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function die(msg: string): never {
  console.error(`\nREFUSED: ${msg}`);
  process.exit(1);
}

// ── arguments ───────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
if (argv.includes("--mainnet")) die("this tool funds the test network only.");
const flag = (name: string) => argv.includes(name);
const values = (name: string) =>
  argv.flatMap((a, i) => {
    if (a !== name) return [];
    const v = argv[i + 1];
    // A missing value, or another flag in its place, is refused — never skipped.
    if (v == null || v.startsWith("--")) die(`${name} needs a value.`);
    return [v];
  });
const one = (name: string) => values(name).at(-1);
/** A strict positive dollar figure: plain digits with an optional decimal part. */
function usdArg(name: string, fallback?: number): number {
  const v = one(name);
  if (v == null) {
    if (fallback == null) die(`${name} <usd> is required.`);
    return fallback;
  }
  if (!/^\d+(\.\d+)?$/.test(v)) die(`${name} must be a plain number above zero (got "${v}").`);
  const n = Number(v);
  if (!Number.isFinite(n) || !(n > 0)) die(`${name} must be a plain number above zero (got "${v}").`);
  return n;
}
const send = flag("--send");
if (send && flag("--dry-run")) die("pick --send or --dry-run, not both.");
/** $25 per tester (founder 2026-11-22). The founder still approves every
 *  batch: --send asks for the typed batch total. */
const DEFAULT_AMOUNT_USD = 25;
const amount = usdArg("--amount", DEFAULT_AMOUNT_USD);
const maxPer = Math.min(usdArg("--max-per-address", 100), HARD_MAX_PER_ADDRESS);
const maxTotal = Math.min(usdArg("--max-total", 1000), HARD_MAX_TOTAL);
if (!Number.isFinite(maxPer) || !Number.isFinite(maxTotal) || !(maxPer > 0) || !(maxTotal > 0)) die("caps are not valid numbers.");
const coverActivation = !flag("--no-activation");

const raw: string[] = [...values("--to")];
for (const file of values("--list")) {
  if (!existsSync(file)) die(`no such list file: ${file}`);
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.replace(/#.*/, "").trim();
    if (t) raw.push(t);
  }
}
if (!raw.length) die("no destinations: give --to <address> or --list <file>.");

// ── who must never be paid ──────────────────────────────────────────────────
const env = process.env;
const sourceKey = env.HL_TESTNET_USER_PRIVATE_KEY as Hex | undefined;
const source = sourceKey ? (privateKeyToAccount(sourceKey).address.toLowerCase() as Hex) : null;
const forbidden = new Map<string, string>();
const forbid = (a: string | undefined | null, why: string) => {
  if (a && ADDRESS.test(a)) forbidden.set(a.toLowerCase(), why);
};
forbid(source, "it is the source (Sigma's test wallet)");
forbid(env.HL_TESTNET_USER_ADDRESS, "it is the shared test wallet");
if (env.HL_TESTNET_AGENT_PRIVATE_KEY) {
  forbid(privateKeyToAccount(env.HL_TESTNET_AGENT_PRIVATE_KEY as Hex).address, "it is the shared wallet's agent");
}
forbid(env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS, "it is the builder");
let builder: Hex | null =
  env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS && ADDRESS.test(env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS)
    ? (env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS.toLowerCase() as Hex)
    : null;
if (env.HL_TESTNET_BUILDER_PRIVATE_KEY) {
  const b = privateKeyToAccount(env.HL_TESTNET_BUILDER_PRIVATE_KEY as Hex).address;
  forbid(b, "it is the builder");
  builder ??= b.toLowerCase() as Hex;
}
/** The venue only honours a builder whose perps account value is at least this. */
const BUILDER_MIN_ACCOUNT_VALUE = 100;

// ── ledger file (outside the worktree) ──────────────────────────────────────
interface LedgerEntry {
  destination: Hex;
  amount: string;
  status: "pending" | "sent" | "failed";
  nonce: number;
  /** The exact signed request, re-posted unchanged on a retry. Holds no key. */
  request: { action: Record<string, unknown>; signature: { r: Hex; s: Hex; v: number }; nonce: number };
  at: number;
  error?: string;
}
function readLedger(): LedgerEntry[] {
  if (!existsSync(LEDGER)) return [];
  try {
    return JSON.parse(readFileSync(LEDGER, "utf8")) as LedgerEntry[];
  } catch {
    die(`${LEDGER} is not readable JSON; fix or move it before sending.`);
  }
}
function writeLedger(entries: LedgerEntry[]) {
  mkdirSync(LEDGER_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${LEDGER}.tmp`;
  writeFileSync(tmp, JSON.stringify(entries, null, 2), { mode: 0o600 });
  renameSync(tmp, LEDGER);
}

// ── chains checked for contract code ────────────────────────────────────────
const CODE_CHAINS: { name: string; slug: "base" | "robinhood" | "hyperevm"; id: number }[] = [
  { name: "Base", slug: "base", id: 8453 },
  { name: "Robinhood", slug: "robinhood", id: 4663 },
  { name: "HyperEVM", slug: "hyperevm", id: 999 },
];
async function codeOn(address: Hex): Promise<{ contract: string[]; unchecked: string[] }> {
  const contract: string[] = [];
  const unchecked: string[] = [];
  await Promise.all(
    CODE_CHAINS.map(async (c) => {
      try {
        const url = evmRpcUrl(c.slug);
        if (!url) throw new Error("no rpc");
        const client = createPublicClient({ chain: { id: c.id } as Chain, transport: http(url, { timeout: 10_000 }) });
        const code = await client.getCode({ address });
        if (code && code !== "0x") contract.push(c.name);
      } catch {
        unchecked.push(c.name);
      }
    })
  );
  return { contract, unchecked };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const fmtAmount = (n: number) => String(Number(n.toFixed(6)));

type LedgerUpdate = Awaited<ReturnType<ReturnType<typeof testnetInfo>["userNonFundingLedgerUpdates"]>>[number];
/** Every ledger update since the beginning. The venue caps one time-range
 *  response (~500 entries), so this pages from the newest time it has seen
 *  (inclusive, deduped by hash, so entries sharing that millisecond are not
 *  lost) until a page brings nothing new. Fails closed: a failed page throws. */
async function fullLedger(info: ReturnType<typeof testnetInfo>, user: Hex): Promise<LedgerUpdate[]> {
  const byHash = new Map<string, LedgerUpdate>();
  let startTime = 0;
  for (let page = 0; page < 10_000; page++) {
    const rows = await info.userNonFundingLedgerUpdates({ user, startTime });
    let added = 0;
    let newest = startTime;
    for (const u of rows) {
      const key = `${u.hash}:${u.time}:${JSON.stringify(u.delta)}`;
      if (!byHash.has(key)) {
        byHash.set(key, u);
        added++;
      }
      if (u.time > newest) newest = u.time;
    }
    if (added === 0) return [...byHash.values()];
    // Same newest time and nothing beyond it: step past it rather than loop.
    startTime = newest === startTime ? newest + 1 : newest;
  }
  throw new Error("the venue ledger did not finish paging; refusing to guess what was already paid.");
}

async function main() {
  const info = testnetInfo();
  console.log(`Network: TEST network only (${testnetTransport().apiUrl})`);
  console.log(`Mode:    ${send ? "SEND" : "DRY RUN — nothing is signed, posted or written"}`);
  console.log(`Source:  ${source ?? "(HL_TESTNET_USER_PRIVATE_KEY not set — balance and payment history unknown)"}`);
  console.log(
    `Amount:  ${usd(amount)} per tester${coverActivation ? `, + ${usd(ACTIVATION_FEE)} activation for a brand-new address` : ""}; caps ${usd(maxPer)} per address, ${usd(maxTotal)} per batch\n`
  );

  // What the venue says the source has already paid out.
  const paidByVenue = new Map<string, number>();
  let sourceWithdrawable: number | null = null;
  if (source) {
    const [ledger, state] = await Promise.all([fullLedger(info, source), info.clearinghouseState({ user: source })]);
    sourceWithdrawable = Number(state.withdrawable);
    for (const u of ledger) {
      const d = u.delta as { type: string; user?: string; destination?: string; usdc?: string; amount?: string };
      if ((d.type === "internalTransfer" || d.type === "send") && d.user?.toLowerCase() === source && d.destination) {
        const k = d.destination.toLowerCase();
        paidByVenue.set(k, (paidByVenue.get(k) ?? 0) + Number(d.usdc ?? d.amount ?? 0));
      }
    }
  }
  // The builder's own perps account value: below the venue's minimum, orders
  // carrying the builder field are refused for every tester.
  let builderLine = "Builder: address not configured (NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS) — account value unknown";
  if (builder) {
    try {
      const b = await info.clearinghouseState({ user: builder });
      const value = Number(b.marginSummary.accountValue);
      const short = Math.max(0, BUILDER_MIN_ACCOUNT_VALUE - value);
      builderLine = `Builder ${builder}: account value ${usd(value)} (needs ≥ ${usd(BUILDER_MIN_ACCOUNT_VALUE)}) · shortfall: ${usd(short)}`;
    } catch {
      builderLine = `Builder ${builder}: account value unreadable`;
    }
  }
  const fileLedger = readLedger();

  type Row = { address: string; amount: number; paid: string; code: string; refuse: string[] };
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const refuse: string[] = [];
    const address = entry.toLowerCase();
    let pay = amount;
    let paid = "no";
    let code = "-";
    if (!ADDRESS.test(entry)) refuse.push("not an address");
    else {
      if (seen.has(address)) refuse.push("duplicate in this batch");
      seen.add(address);
      const why = forbidden.get(address);
      if (why) refuse.push(why);
      const venuePaid = paidByVenue.get(address);
      const local = fileLedger.find((l) => l.destination === address && l.status !== "failed");
      if (venuePaid != null) {
        paid = `yes (${usd(venuePaid)})`;
        refuse.push("already paid (venue ledger)");
      } else if (local?.status === "sent") {
        paid = "yes (local ledger)";
        refuse.push("already paid (local ledger)");
      }
      const role = await info.userRole({ user: address as Hex }).catch(() => null);
      if (!role) refuse.push("venue role unreadable");
      else if (role.role === "missing") {
        if (coverActivation) pay = amount + ACTIVATION_FEE;
      } else if (role.role !== "user") refuse.push(`venue says it is a ${role.role}`);
      if (venuePaid == null && local?.status === "pending") {
        // The pending payload is what gets posted (or, if too old for the
        // venue to accept, re-signed for this same figure) — so the table,
        // the caps and the typed total all use ITS amount, not this run's.
        pay = Number(local.amount);
        paid = `pending ${usd(pay)} (will re-post the same signed payload)`;
      }
      const c = await codeOn(address as Hex);
      code = c.contract.length ? `CONTRACT on ${c.contract.join(", ")}` : c.unchecked.length ? `EOA (unchecked: ${c.unchecked.join(", ")})` : "EOA";
      if (c.contract.length) refuse.push("has contract code (smart wallet?) — use the embedded wallet");
      if (c.unchecked.length) refuse.push(`code check failed on ${c.unchecked.join(", ")}`);
    }
    if (!Number.isFinite(pay) || !(pay > 0)) refuse.push("amount is not a valid figure");
    else if (pay > maxPer) refuse.push(`over the per-address cap ${usd(maxPer)}`);
    rows.push({ address: entry, amount: pay, paid, code, refuse });
  }

  const ok = rows.filter((r) => r.refuse.length === 0);
  const total = ok.reduce((s, r) => s + r.amount, 0);
  console.log(["#", "address", "amount", "already paid?", "code check", "refused because"].join(" | "));
  rows.forEach((r, i) =>
    console.log([i + 1, r.address, usd(r.amount), r.paid, r.code, r.refuse.join("; ") || "-"].join(" | "))
  );
  console.log(`\nWill pay: ${ok.length} of ${rows.length} address(es), total ${usd(total)}`);
  const batchRefusal = total > maxTotal ? `the batch total ${usd(total)} is over the cap ${usd(maxTotal)}` : null;
  if (sourceWithdrawable == null) console.log("Source balance: unknown (no source key in this run)");
  else {
    const short = Math.max(0, total - sourceWithdrawable);
    console.log(`Source withdrawable: ${usd(sourceWithdrawable)} · shortfall: ${usd(short)}`);
    if (short > 0 && send) die(`the source is short by ${usd(short)}.`);
  }
  console.log(builderLine);
  if (batchRefusal) console.log(`Batch refused: ${batchRefusal}`);

  if (!send) {
    console.log("\nDry run only. Nothing was signed, posted or written.");
    return;
  }
  if (batchRefusal) die(batchRefusal);
  if (!sourceKey || !source) die("HL_TESTNET_USER_PRIVATE_KEY is not set.");
  if (!ok.length) die("nothing to send.");

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const typed = (await rl.question(`\nType the batch total (${total.toFixed(2)}) to send: `)).trim();
  rl.close();
  if (typed !== total.toFixed(2)) die("the typed total does not match. Nothing was sent.");

  const wallet = privateKeyToAccount(sourceKey);
  const transport = testnetTransport();
  let ledger = readLedger();
  for (const r of ok) {
    const destination = r.address.toLowerCase() as Hex;
    let entry = ledger.find((l) => l.destination === destination && l.status === "pending");
    if (entry && entry.amount !== fmtAmount(r.amount)) {
      die(`the pending payload for ${destination} is ${entry.amount}, not the confirmed ${fmtAmount(r.amount)}. Nothing more was sent.`);
    }
    if (entry && Date.now() - entry.nonce > TWO_DAYS - 3_600_000) {
      // Too old for the venue to ever accept (nonces older than two days are
      // refused), and the FULLY PAGED venue ledger read above shows no
      // transfer to this destination — so it never landed; re-sign it.
      entry.status = "failed";
      entry.error = "stale pending entry; re-signed";
      entry = undefined;
    }
    if (!entry) {
      const nonce = Date.now();
      const action = {
        type: "usdSend" as const,
        signatureChainId: SIGNATURE_CHAIN_ID as Hex,
        hyperliquidChain: "Testnet" as const,
        destination,
        amount: fmtAmount(r.amount),
        time: nonce,
      };
      const signature = await signUserSignedAction({ wallet, action, types: UsdSendTypes });
      entry = { destination, amount: action.amount, status: "pending", nonce, request: { action, signature, nonce }, at: Date.now() };
      ledger.push(entry);
      // Written BEFORE the post: a crash after this re-posts the same payload.
      writeLedger(ledger);
    }
    try {
      const res = await transport.request<{ status?: unknown; response?: unknown }>("exchange", entry.request);
      if (res?.status !== "ok") throw new Error(typeof res?.response === "string" ? res.response : "not accepted");
      entry.status = "sent";
      console.log(`sent ${usd(Number(entry.amount))} → ${destination}`);
    } catch (e) {
      entry.error = e instanceof Error ? e.message.slice(0, 200) : "unknown error";
      console.log(`NOT CONFIRMED → ${destination}: ${entry.error} (left pending; re-run to retry the same payload)`);
    }
    writeLedger(ledger);
    ledger = readLedger();
  }
}

main().catch((e) => {
  console.error(`\nFailed: ${e instanceof Error ? e.message.slice(0, 300) : "unknown error"}`);
  process.exit(1);
});
