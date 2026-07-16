// Auctions — dev seed (founder-run). Creates a few REAL Auction rows so the
// bidding flow is testable end-to-end before the Create Auction ceremony
// ships. Sellers = the newest founder/admin-ish user (falls back to the
// first user). Run from the repo root:
//
//   npx tsx scripts/seed-auctions.ts
//
// Idempotent-ish: skips seeding if any LIVE auction already exists.

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const existing = await prisma.auction.count({ where: { status: "LIVE" } });
  if (existing > 0) {
    console.log(`skip: ${existing} LIVE auction(s) already exist`);
    return;
  }
  const seller = await prisma.user.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true, username: true } });
  if (!seller) throw new Error("no users in DB");

  const inMin = (m: number) => new Date(Date.now() + m * 60_000);
  const sol = (n: number) => BigInt(Math.round(n * 1e9));

  const rows = await prisma.$transaction([
    prisma.auction.create({
      data: {
        kind: "NFT", title: "Gold Diamond #0042", glyph: "◆", tier: "gold",
        currency: "SOL", startPrice: sol(0.1), minIncrement: sol(0.05),
        endsAt: inMin(90), sellerUserId: seller.id,
      },
    }),
    prisma.auction.create({
      data: {
        kind: "NFT", title: "CRT Ghost — animated", glyph: "👾", tier: "green",
        currency: "SOL", startPrice: sol(0.05), minIncrement: sol(0.01),
        reservePrice: sol(0.5), endsAt: inMin(45), sellerUserId: seller.id,
      },
    }),
    prisma.auction.create({
      data: {
        kind: "LOOT_BOX", title: "Σ Loot Box — Series 1", glyph: "🎁", tier: null,
        currency: "DIAMONDS", startPrice: 500n, minIncrement: 100n,
        endsAt: inMin(120), sellerUserId: seller.id,
        odds: [
          { label: "GOLD 5%", rgb: "251,191,36" },
          { label: "BLUE 20%", rgb: "96,165,250" },
          { label: "GREEN 75%", rgb: "74,222,128" },
        ],
      },
    }),
  ]);
  console.log(`seeded ${rows.length} auctions (seller @${seller.username}):`);
  rows.forEach((r) => console.log(` - ${r.id}  ${r.title}  ends ${r.endsAt.toISOString()}`));
  console.log("NOTE: the seller can't bid on their own rows — test bids from a second account.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
