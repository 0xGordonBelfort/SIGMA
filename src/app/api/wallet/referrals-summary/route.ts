// GET /api/wallet/referrals-summary — the viewer's referral program state
// for the wallet-panel Referrals tab (PanelReferralsTab). All REAL:
//   • code / referralUrl — the viewer's referralCode, formatted exactly the
//     way the (app) layout builds the nav's referral link
//     (`${NEXT_PUBLIC_APP_URL}/signup?ref=<code>`).
//   • referred — every Affiliate row where the viewer is the referrer, with
//     each referee's public profile bits + their lifetime launch (bonding
//     curve TokenTrade) and DEX (DexSwap) volumes.
//   • totals — referred count, summed volumes, dexEarningsSol = the
//     EXACT on-chain truth: sum of DexSwap.referralLamports paid to the
//     viewer's wallets (referrerAddress), not a client-side re-derivation,
//     and tradeEarningsUsd = their share of the fees on everything else
//     their people traded (src/lib/referralTrades.ts), claimed or not.
//
// Per-referee volumes are resolved in TWO groupBy queries total (one per
// ledger) over the union of all referees' wallet addresses — no N+1. A
// wallet address can only belong to one user (both columns are @unique),
// so mapping trader → user back is unambiguous.
//
// Honest empties: no affiliates → referred: [] and zeroed totals. BigInt
// lamports become Number SOL before JSON (BigInt is not serializable).
// Tight selects only — no emails or ids leak for referred users.
//
// WHO GETS A CODE: every account. Since 2026-12-23 every account may refer and earn (src/lib/referralProgram.ts has the founder's words), so
// `code` / `referralUrl` are returned to every caller and `programAccess` is
// true. The route still asks the one rule (hasReferralProgramAccess) and
// keeps the locked shape (code: null + programAccess: false) it returned
// while the program required the $18 Matrix subscription or a $9 Delta seat,
// so the panel never shows a link that would not pay if a rule returns.
// Everything already EARNED always comes back.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { referralLink } from "@/lib/appOrigin";
import { hasReferralProgramAccess } from "@/lib/referral";
import { tradeEarningsUsd } from "@/lib/referralTrades";
import {
  REFERRAL_LOCKED_REASON,
  REFERRAL_UNLOCK_LABEL,
} from "@/lib/referralProgram";

export const dynamic = "force-dynamic";

/** BigInt lamports (nullable aggregate) → Number SOL. */
function toSol(lamports: bigint | null | undefined): number {
  return Number(lamports ?? 0n) / 1e9;
}

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Referral link — same construction the (app) layout hands the nav, but
  // withheld unless the program is unlocked for this viewer.
  const programAccess = await hasReferralProgramAccess(me.id);
  const code = programAccess ? me.referralCode : null;
  const referralUrl = code ? await referralLink(code) : null;

  // Everyone the viewer referred. joinedAt = the Affiliate row's createdAt
  // (written at signup, i.e. when the referee joined through the link).
  const affiliates = await prisma.affiliate.findMany({
    where: { referrerId: me.id },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      referred: {
        select: {
          username: true,
          displayName: true,
          avatarUrl: true,
          embeddedWalletAddress: true,
          walletAddress: true,
        },
      },
    },
  });

  // Union of every referee wallet + trader-wallet → username lookup.
  const refereeWallets: string[] = [];
  const walletToUsername = new Map<string, string>();
  for (const a of affiliates) {
    for (const w of [a.referred.embeddedWalletAddress, a.referred.walletAddress]) {
      if (w) {
        refereeWallets.push(w);
        walletToUsername.set(w, a.referred.username);
      }
    }
  }

  // Per-referee volumes: TWO groupBy queries over the wallet union, then
  // fold each trader's sum into its owner's per-user bucket (a user can
  // have traded from both wallets).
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

  // Earnings — what the viewer's wallets were ACTUALLY paid on-chain: the
  // DexSwap referral slice routed to them as the swap's referrer account.
  const myWallets = [me.embeddedWalletAddress, me.walletAddress].filter(
    (w): w is string => Boolean(w)
  );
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

  return NextResponse.json({
    code,
    referralUrl,
    programAccess,
    lockedReason: programAccess ? null : REFERRAL_LOCKED_REASON,
    unlockLabel: programAccess ? null : REFERRAL_UNLOCK_LABEL,
    totals: {
      referredCount: referred.length,
      launchVolumeSol: referred.reduce((s, r) => s + r.launchVolumeSol, 0),
      dexVolumeSol: referred.reduce((s, r) => s + r.dexVolumeSol, 0),
      dexEarningsSol,
      tradeEarningsUsd: await tradeEarningsUsd(me.id),
    },
    referred,
  });
}
