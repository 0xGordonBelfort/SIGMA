/**
 * scripts/evm/bigred-keeper.ts — fire Big Red's AUTO trigger on Robinhood
 * Chain. The EVM twin of scripts/bigred-keeper.ts (Solana).
 *
 * AUTO is PERMISSIONLESS on chain and TRIGGERED BY NOBODY: SigmaBigRed's
 * `fire(true, …)` fires the one-shot when the pool's TWAP market cap meets
 * `autoTriggerMarketCap`, but nothing on chain calls it. This process is that
 * caller. Every rule that makes the firing safe — the 0.5%-of-depth cap, the
 * auto floor, spot-near-TWAP, the derived slippage floor, exact approvals
 * cleared after each leg, the latch — is the contract's, applied to whoever
 * calls. The keeper decides only WHICH vaults to try, through the vault's own
 * `canAutoFire()` (src/lib/evm/bigRedKeeper.ts). It holds no USD rate: the
 * trigger and the market cap are both in the market's quote base units.
 *
 * Sources: the shared SigmaBondingCurve and the per-token SigmaLaunchFactory
 * both emit `MarketCreated(token, creator, …, bigRed)`; every vault on every
 * configured source is polled.
 *
 * MANUAL fires are the creator's, from the dashboard. This never sends one.
 *
 * SAFE BY DEFAULT: dry-run unless --execute. Idempotent: the latch is on chain.
 *
 * Usage:
 *   tsx scripts/evm/bigred-keeper.ts --testnet                       # dry-run, one pass
 *   tsx scripts/evm/bigred-keeper.ts --testnet --execute             # fire every eligible vault once
 *   tsx scripts/evm/bigred-keeper.ts --testnet --execute --vault 0x… # specific vault(s), no scan
 *   tsx scripts/evm/bigred-keeper.ts --testnet --execute --interval 45   # SIDECAR: poll forever
 *
 * Without --testnet the target is Robinhood MAINNET (scripts/evm/robinhoodTarget.ts),
 * exactly as every deploy script here.
 *
 * ── SIDECAR MODE, ARMED SEPARATELY ── it signs and spends ETH, so three things
 * must be true before a transaction is sent:
 *   1. BIGRED_EVM_KEEPER_ENABLED=1
 *   2. --execute
 *   3. BIGRED_EVM_KEEPER_PRIVATE_KEY set — a DEDICATED hot key. There is no
 *      fallback to EVM_DEPLOYER_PRIVATE_KEY or any other key, in any mode.
 *
 * Env:
 *   BIGRED_EVM_KEEPER_PRIVATE_KEY   0x-prefixed 32-byte hex, or a path to a file holding it
 *   BIGRED_EVM_KEEPER_ENABLED       sidecar opt-in (1)
 *   BIGRED_EVM_KEEPER_INTERVAL_SEC  sidecar interval when --interval is not given (min 10)
 *   BIGRED_EVM_KEEPER_SOURCES       comma list of `address@fromBlock` — the curve and/or
 *                                   factory addresses and the block each was deployed at
 *                                   (discovery scans MarketCreated from there)
 *   ROBINHOOD_TESTNET_RPC_URL / ROBINHOOD_RPC_URL   RPC override (scripts/evm/robinhoodTarget.ts)
 *
 * Funding: see docs/evm-bigred-keeper.md — the key pays gas only.
 */
import fs from "node:fs";
import {
  WaitForTransactionReceiptTimeoutError,
  createPublicClient,
  createWalletClient,
  formatEther,
  getAddress,
  http,
  isAddress,
  type Address,
  type Hash,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { TESTNET, targetChain } from "./robinhoodTarget";
import {
  deferrableRevert,
  describeVaultStatus,
  discoverVaults,
  fireRecordFromReceipt,
  fireVault,
  fmtQuote,
  RECEIPT_TIMEOUT_MS,
  formatFireRecord,
  planVault,
  type KeeperSource,
  type VaultPlan,
} from "../../src/lib/evm/bigRedKeeper";

const args = process.argv.slice(2);
const EXECUTE = args.includes("--execute");
const flagValues = (name: string): string[] =>
  args.flatMap((a, i) => (a === name && args[i + 1] && !args[i + 1].startsWith("--") ? [args[i + 1]] : []));

function parseInterval(): number | null {
  const raw = flagValues("--interval")[0] ?? process.env.BIGRED_EVM_KEEPER_INTERVAL_SEC;
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 10) {
    console.error(`evm-bigred-keeper: --interval must be a number >= 10 seconds (got ${JSON.stringify(raw)}).`);
    process.exit(1);
  }
  return Math.round(n);
}
const INTERVAL_SEC = parseInterval();
const SIDECAR = INTERVAL_SEC !== null;

/** Below this, warn: ~25 fires at the measured testnet price. */
const LOW_BALANCE_WEI = 10n ** 14n;

const chain = targetChain();
const client = createPublicClient({ chain, transport: http() });

function loadKeeper(): PrivateKeyAccount {
  const raw = process.env.BIGRED_EVM_KEEPER_PRIVATE_KEY?.trim();
  if (!raw) {
    throw new Error(
      "BIGRED_EVM_KEEPER_PRIVATE_KEY is unset. The keeper signs with a DEDICATED hot key only — " +
        "never the deployer's or a personal wallet. See docs/evm-bigred-keeper.md to create and fund one."
    );
  }
  // ⚠️ NEVER LET THE VALUE REACH AN ERROR MESSAGE. A key pasted without its 0x
  // (the usual wallet export) used to fall through to readFileSync(raw), whose
  // ENOENT message quotes the path — the whole key — straight into stderr and
  // the supervisor's log. A value is a path only if it names an existing file;
  // every refusal below is worded without the value.
  const isHexKey = (v: string) => /^0x[0-9a-fA-F]{64}$/.test(v);
  let hex: string | null = null;
  if (isHexKey(raw)) hex = raw;
  else if (/^[0-9a-fA-F]{64}$/.test(raw)) hex = `0x${raw}`;
  else {
    let isFile = false;
    try {
      isFile = fs.statSync(raw).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      throw new Error(
        "BIGRED_EVM_KEEPER_PRIVATE_KEY is neither a 32-byte hex key nor the path of an existing file (value not shown)."
      );
    }
    let content = "";
    try {
      content = fs.readFileSync(raw, "utf8").trim();
    } catch {
      throw new Error("BIGRED_EVM_KEEPER_PRIVATE_KEY names a file that could not be read (value not shown).");
    }
    hex = isHexKey(content) ? content : /^[0-9a-fA-F]{64}$/.test(content) ? `0x${content}` : null;
    if (!hex) throw new Error("The BIGRED_EVM_KEEPER_PRIVATE_KEY file does not hold a 32-byte hex key (contents not shown).");
  }
  return privateKeyToAccount(hex as Hex);
}

function parseSources(): KeeperSource[] {
  const raw = process.env.BIGRED_EVM_KEEPER_SOURCES?.trim() ?? "";
  if (!raw) return [];
  return raw.split(",").map((entry, i) => {
    const [addr, from] = entry.trim().split("@");
    if (!addr || !isAddress(addr)) throw new Error(`BIGRED_EVM_KEEPER_SOURCES[${i}]: ${JSON.stringify(entry)} is not address@fromBlock`);
    if (!from || !/^\d+$/.test(from)) {
      throw new Error(
        `BIGRED_EVM_KEEPER_SOURCES[${i}]: ${addr} needs @fromBlock (the block it was deployed at) — ` +
          `a scan from block 0 on a chain this long is millions of getLogs ranges.`
      );
    }
    return { label: `source ${i}`, address: getAddress(addr), fromBlock: BigInt(from) };
  });
}

const explicitVaults = flagValues("--vault").map((v) => {
  if (!isAddress(v)) throw new Error(`--vault ${v} is not an address`);
  return getAddress(v);
});

// Discovery state, kept across sidecar passes so each pass scans only new blocks.
const cursors = new Map<Address, bigint>();
const known = new Map<Address, { token: Address; source: Address }>();

// ── BACKOFF ── A failure that is not a deferrable "not now" may have SPENT GAS
// (a mined revert). Retrying it every pass would burn the hot key on one bad
// vault, so a vault that fails sits out 2, 4, 8 … 64 passes, reset by a fire.
let passNo = 0;
const backoff = new Map<Address, { strikes: number; until: number }>();
const MAX_BACKOFF_PASSES = 64;
function strike(vault: Address): number {
  const strikes = (backoff.get(vault)?.strikes ?? 0) + 1;
  const wait = Math.min(2 ** strikes, MAX_BACKOFF_PASSES);
  backoff.set(vault, { strikes, until: passNo + wait });
  return wait;
}

// ── IN-FLIGHT ── A broadcast whose receipt has not arrived (timeout, slow
// sequencer) is NOT a failure and must not be re-sent. Its vault is skipped
// until the receipt is found; a late fire is logged then, in full.
const inflight = new Map<Address, { hash: Hash; kind: string; plan: VaultPlan; sweeps: Hash[] }>();

function line(plan: VaultPlan): string {
  const q = (v: bigint) => fmtQuote(v, plan.decimals, plan.symbol);
  const parts = [`${plan.vault} [${plan.symbol}] ${describeVaultStatus(plan.status)}`];
  if (plan.trigger > 0n) parts.push(`trigger ${q(plan.trigger)}`);
  if (plan.pool && plan.status !== "POOL_NOT_SEEDED") {
    parts.push(`cap(TWAP) ${q(plan.marketCap)}`, `depth ${q(plan.depth)}`);
    if (plan.sweepVenue + plan.sweepPool > 0n) parts.push(`sweepable ${q(plan.sweepVenue + plan.sweepPool)}`);
  }
  return `${parts.join(" · ")} @${plan.block}`;
}

async function pass(keeper: PrivateKeyAccount | null): Promise<void> {
  passNo++;
  const head = await client.getBlockNumber();
  if (explicitVaults.length === 0) {
    const sources = parseSources();
    if (sources.length === 0) {
      throw new Error("No vaults to poll: set BIGRED_EVM_KEEPER_SOURCES (address@fromBlock,…) or pass --vault.");
    }
    // Committed per chunk, before the cursor moves (see discoverVaults).
    await discoverVaults(client, sources, cursors, {
      toBlock: head,
      onFound: (v) => {
        if (known.has(v.vault)) return;
        known.set(v.vault, { token: v.token, source: v.source });
        console.log(`  + discovered vault ${v.vault} (token ${v.token}, source ${v.source})`);
      },
    });
  } else {
    for (const v of explicitVaults) if (!known.has(v)) known.set(v, { token: "0x" as Address, source: "0x" as Address });
  }

  const wallet = keeper ? createWalletClient({ chain, transport: http(), account: keeper }) : null;
  let ready = 0;
  let fired = 0;
  let failed = 0;
  for (const vault of known.keys()) {
    const b = backoff.get(vault);
    if (b && passNo < b.until) continue;
    const pending = inflight.get(vault);
    if (pending) {
      let receipt: TransactionReceipt | null = null;
      try {
        receipt = await client.getTransactionReceipt({ hash: pending.hash });
      } catch {
        receipt = null; // not mined yet (or not visible on this node yet)
      }
      if (!receipt) {
        console.log(`  … ${vault}: ${pending.kind} ${pending.hash} still pending — not re-sending`);
        continue;
      }
      inflight.delete(vault);
      if (receipt.status !== "success") {
        failed++;
        console.error(`    ✗ ${vault}: ${pending.kind} ${pending.hash} reverted — backing off ${strike(vault)} pass(es)`);
        continue;
      }
      if (pending.kind === "fire") {
        fired++;
        backoff.delete(vault);
        const rec = await fireRecordFromReceipt(client, pending.plan, receipt, pending.sweeps);
        console.log(`[${new Date().toISOString()}] (receipt arrived late) ${formatFireRecord(rec)}`);
        continue;
      }
      // A late sweep: fall through and plan the vault afresh.
    }
    let plan: VaultPlan;
    try {
      plan = await planVault(client, vault);
    } catch (e) {
      // An unreadable vault is INDETERMINATE, not ineligible: skip, retry next pass.
      console.log(`  · ${vault}: cannot read, skipping — ${e instanceof Error ? e.message.split("\n")[0] : e}`);
      continue;
    }
    if (plan.status !== "READY" && plan.status !== "NEEDS_SWEEP") {
      if (!SIDECAR || plan.status !== "AUTO_FIRED") console.log(`  · ${line(plan)}`);
      continue;
    }
    ready++;
    console.log(`  → ${line(plan)}`);
    if (!EXECUTE || !wallet) continue;
    try {
      const sweeps: Hash[] = [];
      const { fired: rec, plan: after } = await fireVault(client, wallet, plan, (hash, kind) => {
        if (kind !== "fire") sweeps.push(hash);
        inflight.set(vault, { hash, kind, plan, sweeps: [...sweeps] });
      });
      inflight.delete(vault);
      if (!rec) {
        // Swept but not READY: the plan said a sweep would make it fire. Back
        // off rather than sweep again next pass on the same expectation.
        console.log(`    swept, then: ${line(after)} — backing off ${strike(vault)} pass(es)`);
        continue;
      }
      fired++;
      backoff.delete(vault);
      console.log(`[${new Date().toISOString()}] ${formatFireRecord(rec)}`);
    } catch (e) {
      if (e instanceof WaitForTransactionReceiptTimeoutError) {
        // Broadcast, not confirmed: the hash is in `inflight`; next pass checks it.
        console.log(`    … ${vault}: receipt not seen within ${RECEIPT_TIMEOUT_MS / 1000}s — checking again next pass, not re-sending`);
        continue;
      }
      inflight.delete(vault);
      const deferred = deferrableRevert(e);
      if (deferred) {
        // Simulated, not sent: no gas spent, the latch is untouched.
        console.log(`    … ${vault}: deferred — ${deferred} (retry next pass)`);
        continue;
      }
      failed++;
      // The latch is set inside fire(); a revert leaves it armed — but the
      // vault sits out a growing number of passes before it is tried again.
      const wait = strike(vault);
      console.error(
        `    ✗ ${vault}: ${e instanceof Error ? e.message.split("\n").slice(0, 3).join(" | ") : e} — backing off ${wait} pass(es)`
      );
    }
  }
  console.log(
    `pass @${head}: vaults=${known.size} due=${ready} fired=${fired} failed=${failed}` +
      (EXECUTE ? "" : "  (dry-run — re-run with --execute to act)")
  );
}

async function preflight(): Promise<PrivateKeyAccount | null> {
  const id = await client.getChainId();
  if (id !== chain.id) throw new Error(`RPC answered chain id ${id}, expected ${chain.id} (${chain.name}). Refusing.`);
  console.log(`evm-bigred-keeper ${EXECUTE ? "EXECUTE" : "DRY-RUN"} on ${chain.name} (${chain.id})${TESTNET ? "" : " — MAINNET"}`);
  if (SIDECAR) {
    if (process.env.BIGRED_EVM_KEEPER_ENABLED !== "1") {
      throw new Error("BIGRED_EVM_KEEPER_ENABLED is not 1 — refusing to start the loop. It signs and spends ETH; opt in per deployment.");
    }
    if (!EXECUTE) {
      throw new Error("--interval without --execute would poll forever and fire nothing, which looks exactly like a working keeper. Pass --execute.");
    }
  }
  for (const s of explicitVaults.length ? [] : parseSources()) {
    const code = await client.getCode({ address: s.address });
    if (!code || code === "0x") throw new Error(`source ${s.address} has no code on ${chain.name}. Wrong chain or address.`);
  }
  // A dry run needs no key; an executing run never signs with anything but this one.
  const keeper = EXECUTE ? loadKeeper() : process.env.BIGRED_EVM_KEEPER_PRIVATE_KEY ? loadKeeper() : null;
  if (keeper) {
    const bal = await client.getBalance({ address: keeper.address });
    console.log(`  keeper ${keeper.address} balance ${formatEther(bal)} ETH`);
    if (EXECUTE && bal < LOW_BALANCE_WEI) console.warn(`  ⚠ keeper balance is low — top it up (docs/evm-bigred-keeper.md).`);
  }
  if (SIDECAR) console.log(`  polling every ${INTERVAL_SEC}s`);
  return keeper;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const keeper = await preflight();
  if (!SIDECAR) return pass(keeper);
  let consecutiveFailures = 0;
  for (;;) {
    try {
      await pass(keeper);
      consecutiveFailures = 0;
    } catch (e) {
      consecutiveFailures++;
      console.error(`evm-bigred-keeper: pass failed (${consecutiveFailures} in a row): ${e instanceof Error ? e.message : e}`);
      if (consecutiveFailures >= 5) throw new Error("5 consecutive failed passes — exiting so the supervisor restarts cleanly");
    }
    await sleep(INTERVAL_SEC! * 1000);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
