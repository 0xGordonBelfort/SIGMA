// Server-only: the two welcome grants (see grant-ids.ts for the storage).
//
// Founder, 2026-12-20: "New accounts, never doubled". +1,000 Diamond Points on
// signup and +1,000 for finishing the tour; once per account (the fixed row id
// makes a second claim a no-op); accounts are verified by the email code or the
// provider sign-in; no captcha yet. The 2x exemption lives in points.ts.
import "server-only";
import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { forgetPointsFor, pointsTag } from "@/lib/points";
import { GRANT_AMOUNT, grantId, type GrantKind } from "@/lib/grant-ids";

export { GRANT_AMOUNT };

/** Accounts created on or after this instant get the grants ("new accounts":
 *  the release that ships them). */
export const GRANTS_FROM = new Date("2026-12-20T00:00:00.000Z");

export function isGrantEligible(user: { createdAt: Date }): boolean {
  return user.createdAt.getTime() >= GRANTS_FROM.getTime();
}

/** Pays one grant. Call from a route handler or server action only (it
 *  revalidates the points cache). "already" means it was paid before. */
export async function payGrant(
  kind: GrantKind,
  user: { id: string; createdAt: Date }
): Promise<"paid" | "already" | "ineligible"> {
  if (!isGrantEligible(user)) return "ineligible";
  const { count } = await prisma.pointGift.createMany({
    data: [
      {
        id: grantId(kind, user.id),
        // No UI shows a gift's sender, and a system sender would need a row
        // to exist; the account itself is the sender of its own grant.
        senderId: user.id,
        recipientId: user.id,
        amount: GRANT_AMOUNT,
        context: `grant:${kind}`,
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0) return "already";
  forgetPointsFor(user.id);
  revalidateTag(pointsTag(user.id));
  return "paid";
}

/** Which grants the account already has. */
export async function grantsPaid(
  userId: string
): Promise<Record<GrantKind, boolean>> {
  const rows = await prisma.pointGift.findMany({
    where: { id: { in: [grantId("signup", userId), grantId("tour", userId)] } },
    select: { id: true },
  });
  const ids = new Set(rows.map((r) => r.id));
  return {
    signup: ids.has(grantId("signup", userId)),
    tour: ids.has(grantId("tour", userId)),
  };
}
