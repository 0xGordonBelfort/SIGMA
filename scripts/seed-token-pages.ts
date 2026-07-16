// One-shot dev-DB seed for the cue-card token pages review — INSERT-ONLY
// (createMany + skipDuplicates on the unique mint; never updates existing
// rows). Same regime as the communities build's DemoCommunity rows:
//   • 6 PUMP_MAX pre-sales at staggered raise fills (the review needs the
//     blue grammar; the dev DB had zero PUMP_MAX rows)
//   • 2 GRADUATED fair launches (the review needs the graduated state;
//     the dev DB had zero GRADUATED rows)
// Run from the worktree: npx tsx --env-file=.env scripts/seed-token-pages.ts
import { prisma } from "../src/lib/prisma";

const SOL = 1_000_000_000n;
const d = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000);
const mintFor = (prefix: string, ticker: string) =>
  `${prefix}${ticker}${"x".repeat(Math.max(1, 32 - prefix.length - ticker.length))}sigma`;

async function main() {
  const presales = [
    { ticker: "HARBR", name: "Anchor Harbor",  tagline: "Safe harbor for heavy bags",   raised: 620n, holders: 812,  days: 3 },
    { ticker: "NEON",  name: "Neon District",  tagline: "The city that never rugs",      raised: 880n, holders: 1204, days: 5 },
    { ticker: "HALO",  name: "Halo Point",     tagline: "Ring the bell at graduation",   raised: 960n, holders: 1490, days: 8 },
    { ticker: "DRIFT", name: "Drift Fund",     tagline: "Slow money, fast lanes",        raised: 510n, holders: 566,  days: 2 },
    { ticker: "VAPOR", name: "Vaporwave Trust", tagline: "A E S T H E T I C liquidity",  raised: 340n, holders: 341,  days: 1 },
    { ticker: "RAILS", name: "Rail Runners",   tagline: "Full steam to the target",      raised: 120n, holders: 128,  days: 0.5 },
  ] as const;

  const grads = [
    { ticker: "LEDGR", name: "Ledger Legends", tagline: "Graduated with honors",  mc: "5600000", chg: "3.2",  holders: 12400, days: 21 },
    { ticker: "VAULT", name: "Vault Keepers",  tagline: "Keys thrown away",       mc: "2900000", chg: "-2.8", holders: 8100,  days: 34 },
  ] as const;

  const res1 = await prisma.tokenLaunch.createMany({
    data: presales.map((p) => ({
      mint: mintFor("DemoPresale", p.ticker),
      name: p.name,
      ticker: p.ticker,
      tagline: p.tagline,
      kind: "PUMP_MAX" as const,
      status: "LIVE" as const,
      liveAt: d(p.days),
      createdAt: d(p.days),
      raisedLamports: p.raised * SOL,
      holderCount: p.holders,
    })),
    skipDuplicates: true,
  });

  const res2 = await prisma.tokenLaunch.createMany({
    data: grads.map((g) => ({
      mint: mintFor("DemoGraduate", g.ticker),
      name: g.name,
      ticker: g.ticker,
      tagline: g.tagline,
      kind: "FAIR_LAUNCH" as const,
      status: "GRADUATED" as const,
      liveAt: d(g.days),
      createdAt: d(g.days),
      graduatedAt: d(g.days - 9),
      raisedLamports: 116n * SOL,
      marketCapUsd: g.mc,
      change24hPct: g.chg,
      holderCount: g.holders,
    })),
    skipDuplicates: true,
  });

  console.log(`presales inserted: ${res1.count}, graduates inserted: ${res2.count}`);
}

main().finally(() => prisma.$disconnect());
