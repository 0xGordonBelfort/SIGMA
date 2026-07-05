// Data-level verification for the two panel APIs — runs the SAME queries
// the routes run, against the real DB, for the signed-up user "max".
import { PrismaClient } from "/Users/maxgains/Documents/Claude/Projects/sigma app 1/node_modules/@prisma/client/index.js";

const prisma = new PrismaClient();

function toSol(lamports: bigint | null | undefined): number {
  return Number(lamports ?? 0n) / 1e9;
}

async function main() {
  const me = await prisma.user.findFirst({ where: { username: "max" } });
  if (!me) throw new Error("user 'max' not found");

  // ── creator-summary ─────────────────────────────────────────────
  const launches = await prisma.tokenLaunch.findMany({
    where: { createdById: me.id, status: { not: "FAILED" } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { mint: true, name: true, ticker: true, imageUrl: true, status: true, createdAt: true },
  });
  const volByMint = new Map<string, number>();
  if (launches.length > 0) {
    const sums = await prisma.tokenTrade.groupBy({
      by: ["mint"],
      where: { mint: { in: launches.map((l) => l.mint) } },
      _sum: { solLamports: true },
    });
    for (const row of sums) volByMint.set(row.mint, toSol(row._sum.solLamports));
  }
  const creatorSummary = {
    viewerWallet: me.embeddedWalletAddress ?? me.walletAddress ?? null,
    tokens: launches.map((l) => ({
      mint: l.mint,
      name: l.name,
      ticker: l.ticker,
      imageUrl: l.imageUrl ?? null,
      status: l.status,
      createdAt: l.createdAt.toISOString(),
      tradeVolumeSol: volByMint.get(l.mint) ?? 0,
    })),
  };

  // ── referrals-summary ───────────────────────────────────────────
  const code = me.referralCode;
  const referralUrl = `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/signup?ref=${code}`;
  const affiliates = await prisma.affiliate.findMany({
    where: { referrerId: me.id },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      referred: {
        select: {
          username: true, displayName: true, avatarUrl: true,
          embeddedWalletAddress: true, walletAddress: true,
        },
      },
    },
  });
  const refereeWallets: string[] = [];
  const walletToUsername = new Map<string, string>();
  for (const a of affiliates) {
    for (const w of [a.referred.embeddedWalletAddress, a.referred.walletAddress]) {
      if (w) { refereeWallets.push(w); walletToUsername.set(w, a.referred.username); }
    }
  }
  const launchByUser = new Map<string, number>();
  const dexByUser = new Map<string, number>();
  if (refereeWallets.length > 0) {
    const [launchSums, dexSums] = await Promise.all([
      prisma.tokenTrade.groupBy({
        by: ["traderAddress"],
        where: { traderAddress: { in: refereeWallets } },
        _sum: { solLamports: true },
      }),
      prisma.dexSwap.groupBy({
        by: ["traderAddress"],
        where: { traderAddress: { in: refereeWallets } },
        _sum: { solLamports: true },
      }),
    ]);
    for (const row of launchSums) {
      const u = walletToUsername.get(row.traderAddress);
      if (u) launchByUser.set(u, (launchByUser.get(u) ?? 0) + toSol(row._sum.solLamports));
    }
    for (const row of dexSums) {
      const u = walletToUsername.get(row.traderAddress);
      if (u) dexByUser.set(u, (dexByUser.get(u) ?? 0) + toSol(row._sum.solLamports));
    }
  }
  const myWallets = [me.embeddedWalletAddress, me.walletAddress].filter((w): w is string => Boolean(w));
  let dexEarningsSol = 0;
  if (myWallets.length > 0) {
    const earned = await prisma.dexSwap.aggregate({
      where: { referrerAddress: { in: myWallets } },
      _sum: { referralLamports: true },
    });
    dexEarningsSol = toSol(earned._sum.referralLamports);
  }
  const referred = affiliates.map((a) => ({
    username: a.referred.username,
    displayName: a.referred.displayName ?? null,
    avatarUrl: a.referred.avatarUrl ?? null,
    joinedAt: a.createdAt.toISOString(),
    launchVolumeSol: launchByUser.get(a.referred.username) ?? 0,
    dexVolumeSol: dexByUser.get(a.referred.username) ?? 0,
  }));
  const referralsSummary = {
    code,
    referralUrl,
    totals: {
      referredCount: referred.length,
      launchVolumeSol: referred.reduce((s, r) => s + r.launchVolumeSol, 0),
      dexVolumeSol: referred.reduce((s, r) => s + r.dexVolumeSol, 0),
      dexEarningsSol,
    },
    referred,
  };

  console.log("=== creator-summary ===");
  console.log(JSON.stringify(creatorSummary, null, 2));
  console.log("=== referrals-summary ===");
  console.log(JSON.stringify(referralsSummary, null, 2));
}

main().finally(() => prisma.$disconnect());
