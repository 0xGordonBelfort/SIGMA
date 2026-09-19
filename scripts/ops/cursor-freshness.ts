// cursor-freshness — the questions a process check cannot answer.
//
//   npx tsx --env-file=.env scripts/ops/cursor-freshness.ts
//
// Called by status.sh. Per ChainCursor row:
//   advanced — updatedAt, when the cursor last MOVED (progress)
//   checked  — lastCheckedAt, when a watcher last LOOKED (liveness)
//   lag      — how far the cursor sits behind the chain's head
//
// WHY ALL THREE. They fail independently and each hides the others:
//   • a watcher can be RUNNING and still not advancing (RPC refusing)
//   • a cursor can be ADVANCING and still falling behind (too slow)
//   • a cursor can look FROZEN and be perfectly healthy (nothing happened)
// Lag is the one that matters most, because it is the only failure that
// becomes UNRECOVERABLE: per evmRpc.ts's header, once a cursor falls far
// enough behind, public endpoints refuse the deep getLogs range needed to
// catch up, and no amount of waiting fixes it. This makes that visible
// while it is still a warning.
//
// Read-only, and defensive: an unreachable RPC prints "head unreadable"
// rather than throwing or — much worse — reporting 0 lag. Exits 0 always;
// a broken status tool must never look like a broken watcher.

import { PrismaClient } from "@prisma/client";
import {
  CHAINS,
  SIGMA_CHAINS,
  chainForCaip2,
  type SigmaChain,
} from "../../src/lib/wallets/chains";
import { evmRpcUrl } from "../../src/lib/wallets/evmRpc";

const prisma = new PrismaClient();

/** Approximate seconds per block, for the human-readable time estimate ONLY.
 *  The BLOCK COUNT is the precise figure; this just makes it legible.
 *  HyperEVM measured at 0.984s; the rest are the chains' documented targets. */
const BLOCK_SECONDS: Partial<Record<SigmaChain, number>> = {
  base: 2,
  bsc: 3,
  robinhood: 1,
  ethereum: 12,
  hyperevm: 1,
};

/** Time-based, because block times differ by 12× across these chains — a
 *  "1,000 blocks behind" that is 20 minutes on Ethereum is 16 minutes on
 *  HyperEVM and 33 on Base. Minutes are comparable; blocks are not. */
const WARN_MINUTES = 5;
const CRITICAL_MINUTES = 30;

/** Minutes → something a human reads at a glance. "~170379m" is technically
 *  correct and useless: the whole point of the alarm is that someone glances
 *  at it and reacts, so a four-month lag must say "118d", not six digits. */
function duration(mins: number): string {
  if (mins < 90) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}

function ago(d: Date | null): string {
  if (!d) return "never";
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs}h` : `${Math.round(hrs / 24)}d`;
}

async function headBlock(chain: SigmaChain): Promise<number | null> {
  try {
    const res = await fetch(evmRpcUrl(chain), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_blockNumber",
        params: [],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { result?: string };
    const n = parseInt(j.result ?? "", 16);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** Resolve a cursor key to a chain.
 *
 *  ⚠️ Solana keys are `solana:<genesis>:<address>` — PER-ADDRESS, three
 *  segments — so chainForCaip2 (which expects the bare two-segment caip2)
 *  returns null for them. That is handled explicitly rather than falling
 *  through to "unknown", because the distinction drives whether a lag
 *  figure means anything at all. */
function resolveKey(
  caip2: string
): { chain: SigmaChain | null; perAddress: boolean } {
  const direct = chainForCaip2(caip2);
  if (direct) return { chain: direct, perAddress: false };
  const solanaPrefix = `${CHAINS.solana.caip2}:`;
  if (caip2.startsWith(solanaPrefix)) {
    return { chain: "solana", perAddress: true };
  }
  return { chain: null, perAddress: false };
}

async function main() {
  const rows = await prisma.chainCursor.findMany({ orderBy: { caip2: "asc" } });
  if (rows.length === 0) {
    console.log("    (no cursor rows yet)");
    return;
  }

  // One head read per EVM chain, not per row.
  const evmChains = SIGMA_CHAINS.filter((c) => CHAINS[c].chainType === "EVM");
  const heads = new Map<SigmaChain, number | null>(
    await Promise.all(
      evmChains.map(async (c) => [c, await headBlock(c)] as const)
    )
  );

  let worst = 0;
  for (const r of rows) {
    const { chain, perAddress } = resolveKey(r.caip2);

    let lag: string;
    if (perAddress) {
      // ⚠️ DO NOT COMPUTE A LAG HERE. A Solana cursor stores the slot of the
      // last PROCESSED SIGNATURE for one address; the chain's head slot
      // advances constantly regardless. Subtracting them produces a number
      // that looks like a problem and means nothing — a real six-day
      // investigation started from exactly that subtraction.
      lag = "lag n/a (per-address signature cursor, not chain progress)";
    } else if (!chain || CHAINS[chain].chainType !== "EVM") {
      lag = "lag n/a (unknown chain key)";
    } else {
      const head = heads.get(chain) ?? null;
      if (head === null) {
        lag = "lag ? (head unreadable — RPC down or rate-limited)";
      } else {
        const blocks = Math.max(0, head - Number(r.lastBlock));
        const mins = Math.round((blocks * (BLOCK_SECONDS[chain] ?? 2)) / 60);
        worst = Math.max(worst, mins);
        const mark =
          mins >= CRITICAL_MINUTES ? "✗" : mins >= WARN_MINUTES ? "⚠" : "✓";
        lag = `${mark} lag ${String(blocks).padStart(7)} blocks (~${duration(mins)})`;
      }
    }

    // "never" must not read as a duration ("checked never ago"), and it is
    // expected on any row written before lastCheckedAt existed.
    const checked =
      r.lastCheckedAt === null
        ? "checked never "
        : `checked ${ago(r.lastCheckedAt).padStart(5)} ago`;

    console.log(
      `    ${r.caip2.slice(0, 46).padEnd(46)} ` +
        `advanced ${ago(r.updatedAt).padStart(5)} ago  ${checked}  ${lag}`
    );
  }

  if (worst >= CRITICAL_MINUTES) {
    console.log("");
    console.log(
      `    ✗ A cursor is ${duration(worst)} behind. Past a certain depth public RPCs`
    );
    console.log(
      "      REFUSE the getLogs range needed to catch up (see evmRpc.ts) —"
    );
    console.log(
      "      at that point it does not recover on its own. Check the log and"
    );
    console.log("      the endpoint's plan limits now, not later.");
  }
}

main()
  .catch((e) => {
    console.log(`    (unavailable — ${(e as Error).message.slice(0, 70)})`);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
