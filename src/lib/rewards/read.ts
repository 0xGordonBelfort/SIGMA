import "server-only";

// What one person has earned, read off the app's own records.
//
// OWNER-ONLY. The caller is the signed-in person and there is no way to ask
// about anyone else: this is their money, and the only public surface for
// holdings is the one on a profile (founder, 2026-10-09).
//
//   trades on their launches   TokenTrade (Solana, on the curve), DexSwap
//                              (Solana, after graduation, with the creator's
//                              share as it was paid), EvmTrade (Robinhood)
//   super chats                SuperChat.creatorAmountCents, paid ones
//   subscriptions              CreatorSubPayment.creatorNetCents
//   a referred person's plan   AffiliatePayout
//   a referred person's trades the share kept on each order (referralTrades.ts);
//                              on a pool of ours, DexSwap's referral column
//
// What a trade paid the creator is worked out from the launch's own split at
// the rates in fees.ts (creatorShare.ts). Two things are left out:
//   Big Red        its trades fill the pot, not a wallet: on Robinhood Chain for
//                  good, on Solana until the coin graduates. From then on the
//                  pool pays the creator, and its own record has it
//   a paired coin  the share is paid in the other asset, not in SOL or ETH
//
// TWO THINGS THE RECORDS DO NOT HOLD YET. Nothing writes EvmTrade, so a
// Robinhood launch's fees stand at nothing until something does. And a creator's
// share handed to a fee sharing list is still counted here: the chain keeps no
// date for that, and no list can be made before its program is out.
//
// ⚠️ ONE STATEMENT AFTER ANOTHER, never Promise.all: the database is reached
// through a pooler in transaction mode, where parallel queries fail first
// (portfolio/page.tsx has the whole of it). The day-by-day sums are one
// statement for the same reason.

import { Prisma } from "@prisma/client";
import { PublicKey } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { referralLink } from "@/lib/appOrigin";
import { referralRows } from "@/lib/referralTrades";
import { toFeeChain } from "@/lib/launchpad/fees";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { DEX_PROGRAM_ID, isDexConfigured } from "@/lib/solana/dexPrograms";
import { isPairMarket } from "@/lib/solana/launchSplit";
import { deriveFeeVault } from "@/lib/solana/programs";
import { curveShare, feeShare, sharesOf } from "./creatorShare";
import { localDay, type ClaimRow, type Paid, type RewardRow, type RewardsAnswer, type RewardSource } from "./types";

const MAX_LAUNCHES = 500;
const MAX_CLAIMS = 60;

export interface RewardsReader {
  id: string;
  referralCode: string | null;
  embeddedWalletAddress: string | null;
  walletAddress: string | null;
}

/** The address a pool pays each of these wallets at. A swap on a pool Sigma
 *  launched names it where a partner would stand (useSigmaDex dexVault), so it
 *  is what a team wallet's share is found by. */
function poolVaults(wallets: readonly string[]): string[] {
  if (!isDexConfigured()) return [];
  return wallets.flatMap((w) => {
    try {
      return [deriveFeeVault(new PublicKey(w), DEX_PROGRAM_ID)[0].toBase58()];
    } catch {
      return []; // a Robinhood address
    }
  });
}

interface SumRow {
  day: string | null;
  src: string;
  mint: string | null;
  side: string | null;
  amount: number;
}

/** Everything but the sample. `offset` is the reader's own clock, in minutes
 *  behind UTC, so that a day is their day. */
export async function readRewards(me: RewardsReader, offset: number): Promise<RewardsAnswer> {
  const wallets = [me.embeddedWalletAddress, me.walletAddress].filter((w): w is string => Boolean(w));

  const launches = await prisma.tokenLaunch.findMany({
    where: {
      status: { not: "FAILED" },
      AND: [
        { OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
        { OR: [{ createdById: me.id }, ...(wallets.length > 0 ? [{ referralWallet: { in: wallets } }] : [])] },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: MAX_LAUNCHES,
    select: {
      mint: true,
      chain: true,
      createdById: true,
      referralWallet: true,
      teamBps: true,
      devBps: true,
      holdersBps: true,
      bigRedButton: true,
      quoteAssetKey: true,
    },
  });

  // Each launch's share of a trade that is this person's.
  const mine = new Map<string, { bps: number; poolToo: boolean; evm: boolean }>();
  for (const l of launches) {
    if (isPairMarket(l.quoteAssetKey)) continue;
    const chain = toFeeChain(l.chain);
    const share = sharesOf({
      chain,
      teamBps: l.teamBps,
      devBps: l.devBps,
      holdersBps: l.holdersBps,
      hasTeamWallet: l.referralWallet !== null,
      bigRed: l.bigRedButton,
    });
    const made = l.createdById === me.id;
    const team = l.referralWallet !== null && wallets.includes(l.referralWallet);
    const evm = chain === "robinhood";
    mine.set(evm ? l.mint.toLowerCase() : l.mint, {
      bps: (made ? share.dev : 0) + (team ? share.team : 0),
      // After graduation the pool's own record has the creator's share as it
      // was paid, to the creator's own vault with Big Red on too (feedsBigRed,
      // components/rewards/phone/launch.ts). The team wallet's is a column of
      // its own, 'team' below.
      poolToo: made,
      evm,
    });
  }
  const solana = [...mine].filter(([, m]) => !m.evm).map(([mint]) => mint);
  const robinhood = [...mine].filter(([, m]) => m.evm).map(([mint]) => mint);

  const day = (column: string) => Prisma.sql`to_char(${Prisma.raw(column)} - make_interval(mins => ${offset}::int), 'YYYY-MM-DD')`;
  const sums = await prisma.$queryRaw<SumRow[]>(Prisma.sql`
    SELECT ${day('"createdAt"')} AS "day", "kind" AS "src", NULL::text AS "mint", NULL::text AS "side", SUM("cents")::float8 AS "amount"
      FROM ${referralRows(me.id)} WHERE "status" IN ('pending', 'processing', 'paid', 'held') GROUP BY 1, 2
    UNION ALL
    SELECT ${day('COALESCE(c."paidAt", c."createdAt")')}, 'chats', NULL, NULL, SUM(c."creatorAmountCents")::float8
      FROM "SuperChat" c JOIN "Stream" s ON s."id" = c."streamId"
      WHERE s."creatorId" = ${me.id} AND c."status" = 'PAID' GROUP BY 1
    UNION ALL
    SELECT ${day('p."createdAt"')}, 'subs', NULL, NULL, SUM(p."creatorNetCents")::float8
      FROM "CreatorSubPayment" p JOIN "CreatorSubscription" cs ON cs."id" = p."subscriptionId"
      WHERE cs."creatorId" = ${me.id} GROUP BY 1
    UNION ALL
    SELECT ${day('"createdAt"')}, 'volume', NULL, NULL, SUM("referralLamports")::float8
      FROM "DexSwap" WHERE "referrerAddress" = ANY(${wallets}::text[]) GROUP BY 1
    UNION ALL
    SELECT ${day('"createdAt"')}, 'team', "mint", NULL, SUM("referralLamports")::float8
      FROM "DexSwap" WHERE "referrerAddress" = ANY(${poolVaults(wallets)}::text[]) GROUP BY 1, "mint"
    UNION ALL
    SELECT ${day('"createdAt"')}, 'pool', "mint", NULL, SUM("creatorLamports")::float8
      FROM "DexSwap" WHERE "mint" = ANY(${solana}::text[]) GROUP BY 1, "mint"
    UNION ALL
    SELECT ${day('"createdAt"')}, 'curve', "mint", "side"::text, SUM("solLamports")::float8
      FROM "TokenTrade" WHERE "mint" = ANY(${solana}::text[]) GROUP BY 1, "mint", "side"
    UNION ALL
    SELECT NULL, CASE "status" WHEN 'pending' THEN 'waiting' ELSE 'moving' END, NULL, NULL, FLOOR(SUM("cents"))::float8
      FROM ${referralRows(me.id)} WHERE "status" IN ('pending', 'processing') GROUP BY "status"
    UNION ALL
    SELECT NULL, 'referred', NULL, NULL, COUNT(*)::float8 FROM "Affiliate" WHERE "referrerId" = ${me.id}
  `);

  const byDay = new Map<string, RewardRow>();
  const add = (at: string, source: RewardSource, paid: Partial<Paid>) => {
    const key = `${at}|${source}`;
    const was = byDay.get(key) ?? { day: at, source, cents: 0, sol: 0, eth: 0 };
    byDay.set(key, {
      ...was,
      cents: was.cents + (paid.cents ?? 0),
      sol: was.sol + (paid.sol ?? 0),
      eth: was.eth + (paid.eth ?? 0),
    });
  };
  const counts = { waiting: 0, moving: 0, referred: 0 };
  for (const r of sums) {
    if (r.src === "waiting" || r.src === "moving" || r.src === "referred") counts[r.src] = r.amount;
    else if (r.day === null || !(r.amount > 0)) continue;
    else if (r.src === "plans" || r.src === "chats" || r.src === "subs") add(r.day, r.src, { cents: r.amount });
    else if (r.src === "trades") add(r.day, "volume", { cents: r.amount });
    else if (r.src === "volume") add(r.day, "volume", { sol: r.amount / 1e9 });
    else if (r.mint !== null) {
      const m = mine.get(r.mint);
      if (!m) continue;
      if (r.src === "team") add(r.day, "fees", { sol: r.amount / 1e9 });
      else if (r.src === "pool") {
        if (m.poolToo) add(r.day, "fees", { sol: r.amount / 1e9 });
      } else {
        const share = curveShare(m.bps, r.side === "BUY" ? "BUY" : "SELL", r.amount);
        if (share > 0) add(r.day, "fees", { sol: share / 1e9 });
      }
    }
  }

  if (robinhood.length > 0) {
    for (const r of await robinhoodFees(robinhood, day)) {
      const share = feeShare(mine.get(r.mint)?.bps ?? 0, "robinhood", r.amount);
      if (share > 0) add(r.day, "fees", { eth: share / 1e18 });
    }
  }

  const claims = await prisma.$queryRaw<{ at: Date; cents: number; tx: string | null; done: boolean }[]>(Prisma.sql`
    SELECT MAX(COALESCE("paidAt", "createdAt")) AS "at", SUM("cents")::float8 AS "cents", "tx", bool_and("status" = 'paid') AS "done"
      FROM ${referralRows(me.id)} WHERE "status" IN ('processing', 'paid')
      GROUP BY "tx" ORDER BY 1 DESC LIMIT ${MAX_CLAIMS}
  `);

  return {
    today: localDay(Date.now(), offset),
    rows: [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)),
    referred: counts.referred,
    waitingCents: counts.waiting,
    movingCents: counts.moving,
    claims: claims.map(
      (c): ClaimRow => ({
        at: c.at.toISOString(),
        name: "Referral rewards",
        paid: { cents: c.cents, sol: 0, eth: 0 },
        tx: c.tx,
        done: c.done,
      })
    ),
    link: me.referralCode ? { url: await referralLink(me.referralCode), code: me.referralCode } : null,
    sample: null,
  };
}

/** The fees a day's trades paid on each Robinhood launch, in wei. The table
 *  is added to a database by hand (prisma/sql/2026-11-13-evm-trade.sql): one
 *  that does not have it has no such trades on record, and nothing else about
 *  the read fails for it. */
async function robinhoodFees(tokens: string[], day: (column: string) => Prisma.Sql): Promise<{ day: string; mint: string; amount: number }[]> {
  try {
    return await prisma.$queryRaw<{ day: string; mint: string; amount: number }[]>(Prisma.sql`
      SELECT ${day('"blockTime"')} AS "day", lower("tokenAddress") AS "mint", SUM("fee")::float8 AS "amount"
        FROM "EvmTrade" WHERE lower("tokenAddress") = ANY(${tokens}::text[]) AND NOT "orphaned" GROUP BY 1, 2
    `);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2021" || String(e.meta?.code) === "42P01")) return [];
    throw e;
  }
}
