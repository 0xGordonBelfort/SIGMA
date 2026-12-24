// People this user referred to Sigma. Owner sees a small earnings panel too.
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Users } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { formatRelative } from "@/lib/utils";
import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_SUB_PCT_FOUNDER,
  REFERRAL_DURATION_LABEL,
  REFERRAL_UNLOCK_LABEL,
  badgesGrantReferralAccess,
} from "@/lib/referralProgram";
import { getBadgesForUser } from "@/lib/badges";
// Demo switch only. Both are null/[] with the viewer's switch off, so the
// notFound() and the empty state below are the real ones.
import { demoFollowRows, demoPersonaProfile } from "@/lib/profile-demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { tunedInFor } from "@/lib/mock-content";

export const dynamic = "force-dynamic";

export default async function ProfileReferralsPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username: rawUsername } = await params;
  // Usernames are stored lowercase — normalize the route param so
  // capitalized links resolve instead of 404ing.
  const username = rawUsername.toLowerCase();
  const [me, user, demo] = await Promise.all([
    getCurrentUser(),
    prisma.user.findUnique({
      where: { username },
      include: {
        referrals: {
          include: {
            referred: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
                createdAt: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    }),
    getDemoMode(),
  ]);
  // Demo switch only: with it on, the eight canonical personas render a
  // profile (see ../page.tsx) and their Referrals tile links here.
  // `demoPersonaProfile` is null unless the viewer's switch is on AND the
  // handle is in the demo cohort, so an unknown handle still 404s, and so
  // does every handle without a User row with the switch off.
  const persona = user ? null : demoPersonaProfile(username, demo);
  if (!user && !persona) notFound();

  const isOwner = !!user && me?.id === user.id;

  /* Demo-switch-only referred-accounts list. Applies to a persona (no User row
   * at all) and to a real account whose referral list is genuinely empty —
   * the profile's Referrals tile carries a demo count in that case and a tile
   * reading 218 over "No referrals yet" is the contradiction this avoids.
   *
   * NO MONEY IS INVENTED. The owner's Earnings / Pending panel below stays on
   * the REAL affiliatePayout aggregate ($0.00 here), because a fabricated
   * payout figure is exactly the thing this codebase must never print. A
   * referral count is not a payout. */
  const demoReferrals =
    persona || (user && user.referrals.length === 0)
      ? demoFollowRows(username, "followers", demo)
          .slice(0, 12)
          .map((r) => ({
            id: `demo-ref-${r.id}`,
            referred: {
              id: r.id,
              username: r.username,
              displayName: r.displayName,
              avatarUrl: r.avatarUrl,
              // Joined 5-320 days ago, stable per handle (no clock, no random).
              createdAt: new Date(
                Date.parse("2026-08-01T09:00:00.000Z") -
                  tunedInFor(`refjoin_${r.username}`, 5, 320) * 86_400_000
              ),
            },
          }))
      : [];

  const referralRows = user && user.referrals.length > 0 ? user.referrals : demoReferrals;

  // Whether the owner may earn, asked of the SAME rule the payout writers
  // ask, so the copy cannot drift from them. Since 2026-12-23 that rule is
  // "every account" (src/lib/referralProgram.ts has the founder's words), so
  // an owner always gets the earning sentence. Until then it was gated on
  // holding $18 Matrix or a $9 Delta seat, and this check kept the empty
  // state from promising 39%/20% to an owner who would earn nothing; the
  // other sentence below is that state's, and no account reaches it now.
  // Owner-only, so this adds no query for visitors.
  const ownerHasReferralAccess =
    isOwner && user
      ? badgesGrantReferralAccess(
          await getBadgesForUser(user.id).catch(() => [])
        )
      : false;

  // Earnings (owner only)
  let paidCents = 0;
  let pendingCents = 0;
  if (isOwner && user) {
    const [paid, pending] = await Promise.all([
      prisma.affiliatePayout.aggregate({
        where: { payeeId: user.id, status: "paid" },
        _sum: { amountUsdCents: true },
      }),
      prisma.affiliatePayout.aggregate({
        where: { payeeId: user.id, status: "pending" },
        _sum: { amountUsdCents: true },
      }),
    ]);
    paidCents = paid._sum.amountUsdCents ?? 0;
    pendingCents = pending._sum.amountUsdCents ?? 0;
  }

  return (
    <div className="-mx-4">
      <header className="px-3 h-14 border-b border-ink-600 flex items-center gap-3 sticky top-0 bg-black/90 backdrop-blur z-10">
        <Link
          href={`/profile/${username}`}
          className="h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="font-bold leading-tight">Referrals</h1>
          <div className="text-xs text-ink-400">@{username}</div>
        </div>
      </header>

      {isOwner && (
        <div className="px-4 pt-4 grid grid-cols-2 gap-2">
          <Card className="p-3">
            <div className="text-[10px] uppercase tracking-wide text-ink-400 font-bold mb-1">
              Earnings (paid)
            </div>
            <div className="text-2xl font-bold">
              ${(paidCents / 100).toFixed(2)}
            </div>
          </Card>
          <Card className="p-3">
            <div className="text-[10px] uppercase tracking-wide text-ink-400 font-bold mb-1">
              Pending payouts
            </div>
            <div className="text-2xl font-bold">
              ${(pendingCents / 100).toFixed(2)}
            </div>
          </Card>
        </div>
      )}

      {referralRows.length === 0 ? (
        <div className="px-6 py-16 text-center text-ink-400">
          <Users size={28} className="mx-auto mb-3" />
          <p className="font-semibold text-white mb-1">No referrals yet</p>
          <p className="text-sm">
            {!isOwner
              ? `@${username} hasn't referred anyone.`
              : ownerHasReferralAccess
                ? `Share your code to earn ${REFERRAL_SUB_PCT_MATRIX}% of every Matrix payment and ${REFERRAL_SUB_PCT_FOUNDER}% of every org payment they make — paid ${REFERRAL_DURATION_LABEL}.`
                : `${REFERRAL_UNLOCK_LABEL}. Until then your code earns nothing on new payments; anything you have already earned stays yours.`}
          </p>
        </div>
      ) : (
        <div className="space-y-1 p-4">
          {referralRows.map((r) => (
            <Link
              key={r.id}
              href={`/profile/${r.referred.username}`}
            >
              <Card className="p-3 flex items-center gap-3 hover:bg-ink-700/40 transition">
                <Avatar
                  src={r.referred.avatarUrl}
                  alt={r.referred.username}
                  size={36}
                />
                <div className="flex-1 min-w-0">
                  <div className="font-bold truncate">
                    {r.referred.displayName ?? r.referred.username}
                  </div>
                  <div className="text-xs text-ink-400 truncate">
                    @{r.referred.username} · joined{" "}
                    {formatRelative(r.referred.createdAt)}
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
