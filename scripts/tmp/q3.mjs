import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
const n = await p.marketToken.count();
const fresh = await p.marketToken.findMany({
  where: { priceUsd: { not: null } },
  select: { chain: true, symbol: true, priceUsd: true, updatedAt: true },
  orderBy: { updatedAt: "desc" }, take: 5,
});
console.log("MarketToken rows:", n);
console.log(JSON.stringify(fresh, (k, v) => typeof v === "bigint" ? String(v) : v, 2));
await p.$disconnect();
