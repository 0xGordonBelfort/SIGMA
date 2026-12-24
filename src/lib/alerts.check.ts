// A price alert goes off on the price its owner sees. For a tokenized stock
// that is one share, while the table holds the pool's price for one raw token.
//
// The real sweep runs over a database made up here: nothing leaves the
// machine.
//
// Run: npx tsx src/lib/alerts.check.ts

import { createRequire } from "node:module";
import { EVM_STOCK_TOKENS } from "./stocks/spotEquities";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const NOW = new Date("2026-12-24T12:00:00Z");
const SNDKc = EVM_STOCK_TOKENS.find((t) => t.symbol === "SNDKc")!.address;
const MEME = "0x00000000000000000000000000000000000000aa";

interface Row {
  id: string;
  subjectId: string;
  metric: string;
  direction: string;
  threshold: number;
}
let alerts: Row[] = [];
let fired: { id: string; at: number | null }[] = [];
const board = [
  { chain: "base", tokenAddress: SNDKc, priceUsd: 692, marketCapUsd: 25_000_000, change24hPct: 1, liquidityUsd: 1_000_000, lastSyncedAt: NOW },
  { chain: "base", tokenAddress: MEME, priceUsd: 692, marketCapUsd: 25_000_000, change24hPct: 1, liquidityUsd: 1_000_000, lastSyncedAt: NOW },
  { chain: "base", tokenAddress: "0xempty", priceUsd: null, marketCapUsd: 5, change24hPct: 1, liquidityUsd: 1_000_000, lastSyncedAt: NOW },
];

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
const alert = {
  findMany: async () => alerts.map((a) => ({ ...a, userId: "u", subjectLabel: a.subjectId, repeat: false, triggeredAt: null })),
  findUnique: async () => ({ status: "ARMED", repeat: false, triggeredAt: null }),
  update: async (q: { where: { id: string }; data: { triggeredValue: number | null } }) => void fired.push({ id: q.where.id, at: q.data.triggeredValue }),
  updateMany: async () => ({ count: 0 }),
};
const prisma = {
  alert,
  tokenLaunch: { findMany: async () => [] },
  marketToken: {
    findMany: async (q: { where: { tokenAddress: { in: string[] } } }) => board.filter((t) => q.where.tokenAddress.in.includes(t.tokenAddress)),
  },
  $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
    run({ alert, notification: { create: async () => ({ id: "n", recipientId: "u" }) } }),
};
stand("./prisma", { prisma });
stand("./notifications", { broadcastNotification: async () => {} });

async function main() {
  const { runAlertSweep } = load("./alerts") as typeof import("./alerts");
  const eight = async (_chain: string, address: string) => (address === SNDKc ? 8 : 1);
  const run = async (...rows: Row[]) => {
    alerts = rows;
    fired = [];
    const r = await runAlertSweep(eight, NOW);
    return { ids: fired.map((f) => f.id).join(), at: fired[0]?.at ?? null, r };
  };
  const row = (id: string, subjectId: string, direction: string, threshold: number, metric = "PRICE"): Row => ({ id, subjectId, metric, direction, threshold });

  const above = await run(row("a", `base:${SNDKc}`, "ABOVE", 100));
  check("SanDisk at $86.50 a share is not above $100, whatever its token costs", above.ids === "" && above.r.skipped === 0, above);
  const reached = await run(row("b", `base:${SNDKc}`, "ABOVE", 86));
  check("it is above $86, and that is the price the alert keeps", reached.ids === "b" && reached.at === 86.5, reached);
  const below = await run(row("c", `base:${SNDKc}`, "BELOW", 90));
  check("and below $90", below.ids === "c", below);
  const bare = await run(row("d", SNDKc, "ABOVE", 100));
  check("the same by its bare address", bare.ids === "", bare);
  const cap = await run(row("e", `base:${SNDKc}`, "ABOVE", 20_000_000, "MARKET_CAP"));
  check("its market cap is the token's own, never divided", cap.ids === "e" && cap.at === 25_000_000, cap);
  const meme = await run(row("f", `base:${MEME}`, "ABOVE", 100));
  check("any other token is judged on its own price", meme.ids === "f" && meme.at === 692, meme);
  const none = await run(row("g", "base:0xempty", "BELOW", 100));
  check("no price is still no answer, never a zero", none.ids === "" && none.r.skipped === 1, none);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
