import "server-only";

// Stored-diamond EARN crediting — the single place the 2× Diamond
// multiplier is applied to PERSISTED greenDiamonds balances.
//
// Discipline (mirrors the points.ts notes): the multiplier applies AT
// EARN TIME — the moment a diamond is minted into User.greenDiamonds —
// and never retroactively. Stored balances are append-only history;
// subscribing later must not recompute or double old credits, and
// lapsing must not claw them back. (The computed-points engine in
// points.ts is the opposite by documented design: it recomputes live
// totals and applies the multiplier at read time. The two systems stay
// separate on purpose.)
//
// WHAT COUNTS AS AN EARN (wrapped through here):
//   • bagwork bounty hearts (+1 poster / +1 hearter) — api/bagwork/bounties/[id]/heart
//   • callout hearts (+1 callout author / +1 hearter) — api/callouts/[id]/heart,
//     deliberately the same route shape as bagwork's: same currency, same
//     helper, so the 2× multiplier applies identically
//   • any future organic earn path — grep `greenDiamonds: { increment`
//     before shipping one and route it through this helper.
// EXCLUDED BY DESIGN (never multiplied):
//   • refunds / lock releases — vault scan refunds (vaultLedger),
//     auction outbid refunds + settle releases: these RETURN diamonds
//     the user already owned; multiplying returns would mint value
//   • admin grants (/api/diamonds/rewards/grant): the operator names
//     an explicit amount — silently doubling it would betray the
//     operator's intent (flagged as a product exemption)
//   • spends (vault scan cost, auction bid locks) — debits, obviously.
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getDiamondMultipliers } from "@/lib/subscriptionPerks";

type Db = PrismaClient | Prisma.TransactionClient;

export interface EarnCredit {
  userId: string;
  /** Base amount before the multiplier. */
  amount: number;
  /** Multiplier applied (1 or 2 — org badge tiers only, per P1). */
  multiplier: number;
  /** amount × multiplier — what actually lands on the balance. */
  credited: number;
}

/**
 * Resolve the earn-time credit for a batch of earns WITHOUT writing —
 * for callers that fold the increments into their own atomic
 * transaction (the bounty-heart route's array transaction). One
 * batched multiplier lookup (subscriptionPerks discipline: fixed query
 * count regardless of batch size).
 */
export async function resolveEarnCredits(
  earns: { userId: string; amount: number }[]
): Promise<EarnCredit[]> {
  if (earns.length === 0) return [];
  const multipliers = await getDiamondMultipliers(earns.map((e) => e.userId));
  return earns.map((e) => {
    const multiplier = multipliers.get(e.userId) ?? 1;
    return {
      userId: e.userId,
      amount: e.amount,
      multiplier,
      credited: e.amount * multiplier,
    };
  });
}

/**
 * Credit an EARN of stored Green Diamonds, applying the badge-tier
 * multiplier at earn time. `reason` is a short audit tag that lands in
 * the server log when a multiplier actually fired (there is no earn
 * ledger table — DiamondReward is the admin-grant audit only; a
 * dedicated ledger is a future schema pass).
 *
 * Pass `opts.tx` to ride an existing interactive transaction (the
 * multiplier lookup still runs on the root client — it's a read).
 */
export async function creditGreenDiamonds(
  userId: string,
  amount: number,
  reason: string,
  opts?: { tx?: Db }
): Promise<EarnCredit> {
  const [credit] = await resolveEarnCredits([{ userId, amount }]);
  const db = opts?.tx ?? prisma;
  await db.user.update({
    where: { id: userId },
    data: { greenDiamonds: { increment: credit.credited } },
  });
  if (credit.multiplier !== 1) {
    console.log(
      `[diamonds] ${reason}: credited ${credit.credited} (${credit.amount} × ${credit.multiplier}) to ${userId}`
    );
  }
  return credit;
}
