import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
(async () => {
  try {
    const total = await p.tokenLaunch.count();
    const byStatus = await p.tokenLaunch.groupBy({ by: ["status"], _count: true });
    const trades = await p.tokenTrade.count();
    const withPrice = await p.tokenLaunch.count({ where: { lastPriceUsd: { not: null } } });
    const recent = await p.tokenLaunch.findMany({ orderBy: { createdAt: "desc" }, take: 5, select: { mint: true, name: true, ticker: true, status: true, createTxHash: true, createdAt: true, lastPriceUsd: true } });
    console.log(JSON.stringify({ total, byStatus, trades, withPrice, recent }, null, 2));
  } catch (e) { console.error("ERR", (e as Error).message); }
  finally { await p.$disconnect(); }
})();
