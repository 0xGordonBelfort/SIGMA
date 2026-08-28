// Verification harness for the in-house Solana aggregator. DEV ONLY.
//
//   npx tsx scripts/verify-solana-aggregator.ts [--size 1] [--tokens 8]
//
// ── WHAT THIS MEASURES, AND WHY IT USES JUPITER ──
// The founder's decision is that Solana routing is ours end-to-end: no third
// party in the execution path. This harness does not contradict that. Jupiter
// appears here ONLY as a measuring stick, in a script that never ships and is
// never imported by the app.
//
// It is here because "own the fee stack" is an economic claim that can be lost
// on execution quality rather than on fees. If our router finds a route 2%
// worse than the best available, a user trading $1,000 loses $20 — more than
// the entire ~0.85% platform fee the ownership model exists to capture. Route
// quality IS the fee, and a fee we charge invisibly through bad fills is worse
// than one we charge openly.
//
// So the only responsible way to own routing is to measure it continuously
// against the best known reference and know the gap. A benchmark you refuse to
// run is not an advantage; it is an unmeasured liability. Delete this file only
// when something better measures the same thing.

import { poolsForMint, hasDedicatedRpc } from "../src/lib/execution/solana/discovery";
import { bestQuote, WSOL_MINT } from "../src/lib/execution/solana/venues";
import { PrismaClient } from "@prisma/client";

const args = process.argv.slice(2);
const argOf = (flag: string, dflt: number) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : dflt;
};
const SOL_IN = argOf("--size", 1);
const N_TOKENS = argOf("--tokens", 8);
const LAMPORTS = BigInt(Math.round(SOL_IN * 1e9));

/** Reference quote. Test oracle only — see the header. */
async function referenceOut(mint: string): Promise<bigint | null> {
  try {
    const url =
      `https://lite-api.jup.ag/swap/v1/quote?inputMint=${WSOL_MINT}` +
      `&outputMint=${mint}&amount=${LAMPORTS}&slippageBps=50`;
    const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.outAmount ? BigInt(j.outAmount) : null;
  } catch {
    return null;
  }
}

(async () => {
  const prisma = new PrismaClient();
  console.log(`\nSigma Solana aggregator — verification`);
  console.log(`  trade size : ${SOL_IN} SOL`);
  console.log(`  rpc        : ${hasDedicatedRpc() ? "dedicated" : "PUBLIC (rate-limited)"}\n`);

  const tokens = await prisma.marketToken.findMany({
    where: { chain: "solana" },
    select: { symbol: true, tokenAddress: true, dexId: true, liquidityUsd: true },
    orderBy: { volume24hUsd: "desc" },
    take: N_TOKENS,
  });

  let priced = 0;
  let refused = 0;
  const gaps: number[] = [];
  const venues = new Map<string, number>();

  for (const t of tokens) {
    let line = `  ${t.symbol.padEnd(10)}`;
    try {
      const { states, skipped } = await poolsForMint(t.tokenAddress, { max: 8 });
      if (states.length === 0) {
        refused++;
        const why = skipped[0]?.reason ?? "no pools";
        console.log(`${line} REFUSED  ${why.slice(0, 82)}`);
        continue;
      }
      const q = bestQuote(states, WSOL_MINT, LAMPORTS, t.tokenAddress);
      if (!q.ok) {
        refused++;
        console.log(`${line} REFUSED  ${q.reason.slice(0, 82)}`);
        continue;
      }
      priced++;
      venues.set(q.value.venue, (venues.get(q.value.venue) ?? 0) + 1);
      line += ` ${q.value.venue.padEnd(15)} out=${q.value.amountOut.toString().padEnd(18)}`;
      line += ` impact=${(q.value.priceImpactBps / 100).toFixed(2)}%`;
      line += ` pools=${states.length}/${states.length + skipped.length}`;

      const ref = await referenceOut(t.tokenAddress);
      if (ref && ref > 0n) {
        const gap = (Number(q.value.amountOut - ref) / Number(ref)) * 100;
        gaps.push(gap);
        const mark = gap >= -0.5 ? "≈" : gap >= -3 ? "·" : "!";
        line += `  ${mark} vs ref ${gap >= 0 ? "+" : ""}${gap.toFixed(2)}%`;
      } else {
        line += `  (no ref)`;
      }
      console.log(line);
    } catch (err) {
      refused++;
      console.log(`${line} ERROR    ${String(err).slice(0, 82)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  console.log(`\n  priced ${priced}/${tokens.length}, refused ${refused}`);
  console.log(`  venues used: ${[...venues].map(([v, n]) => `${v}=${n}`).join(", ") || "none"}`);
  if (gaps.length) {
    const sorted = [...gaps].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    const worst = sorted[0];
    console.log(
      `  vs reference (n=${gaps.length}): median ${med >= 0 ? "+" : ""}${med.toFixed(2)}%, ` +
        `worst ${worst.toFixed(2)}%`
    );
    console.log(
      `\n  Read this as the REAL cost of owning the route: a median gap of x% is\n` +
        `  x% taken from every user's fill, against a platform fee of ~0.85%.`
    );
  }
  await prisma.$disconnect();
})();
