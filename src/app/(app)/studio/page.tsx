import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { Radio, PenSquare, Video, BarChart3, Sparkles } from "lucide-react";
import { hasReferralProgramAccess } from "@/lib/referral";
import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_UNLOCK_LABEL,
} from "@/lib/referralProgram";

export const dynamic = "force-dynamic";

export default async function StudioPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  // Referral program entitlement — $18 Matrix subscription or a $9 Delta
  // seat, resolved from the same source the badges use.
  const referralAccess = await hasReferralProgramAccess(user.id);

  // Super-chat payout aggregations: sum the creator portion across every
  // PAID super chat on streams this creator hosted, plus pull the most
  // recent rows for the activity table below.
  const [
    streamCount,
    postCount,
    totalEarningsAgg,
    superChatTotalAgg,
    superChatCount,
    recentSuperChats,
  ] = await Promise.all([
    prisma.stream.count({ where: { creatorId: user.id } }),
    prisma.post.count({ where: { authorId: user.id } }),
    prisma.affiliatePayout.aggregate({
      where: { payeeId: user.id, status: "paid" },
      _sum: { amountUsdCents: true },
    }),
    // CHARITY tips are recorded with platformAmountCents = 0 and their
    // creatorAmountCents went to the stream's charity wallet, not to the
    // creator — so they are not the creator's payout and are left out here.
    prisma.superChat.aggregate({
      where: {
        status: "PAID",
        stream: { creatorId: user.id },
        platformAmountCents: { gt: 0 },
      },
      _sum: { creatorAmountCents: true },
    }),
    prisma.superChat.count({
      where: {
        status: "PAID",
        stream: { creatorId: user.id },
        platformAmountCents: { gt: 0 },
      },
    }),
    prisma.superChat.findMany({
      where: { status: "PAID", stream: { creatorId: user.id } },
      orderBy: { paidAt: "desc" },
      take: 10,
      include: {
        sender: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        stream: { select: { id: true, title: true } },
      },
    }),
  ]);
  const superChatPayoutCents = superChatTotalAgg._sum.creatorAmountCents ?? 0;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-2">Creator Studio</h1>
      <p className="text-sm text-ink-400 mb-6">
        Tools for creators on Sigma — go live, post, and track your earnings.
      </p>

      <div className="grid sm:grid-cols-2 gap-3 mb-8">
        <Card className="p-4">
          <div className="text-3xl font-bold">{streamCount}</div>
          <div className="text-sm text-ink-400">Streams hosted</div>
        </Card>
        <Card className="p-4">
          <div className="text-3xl font-bold">{postCount}</div>
          <div className="text-sm text-ink-400">Posts published</div>
        </Card>
        <Card className="p-4">
          <div className="text-3xl font-bold">
            ${((totalEarningsAgg._sum.amountUsdCents ?? 0) / 100).toFixed(2)}
          </div>
          <div className="text-sm text-ink-400">Affiliate earnings</div>
        </Card>
        {/* Super Chat creator payouts — the creator share recorded on each
            paid super chat on streams you've hosted (charity tips excluded:
            that money went to the charity wallet). */}
        <Card className="p-4 border border-green-500/40 bg-green-500/5">
          <div
            className="text-3xl font-bold text-green-300 tabular-nums"
            style={{
              textShadow:
                "0 0 8px rgba(74, 222, 128, 0.55), 0 0 14px rgba(74, 222, 128, 0.3)",
            }}
          >
            ${(superChatPayoutCents / 100).toFixed(2)}
          </div>
          <div className="text-sm text-ink-300 inline-flex items-center gap-1.5 mt-0.5">
            <Sparkles size={12} className="text-yellow-300" />
            Super Chat payouts ({superChatCount.toLocaleString()})
          </div>
          <div className="text-[11px] text-ink-400 mt-1">
            Your share of each paid tip, as recorded when it was sent. Tips
            routed to your charity wallet aren&apos;t counted.
          </div>
        </Card>
      </div>

      {/* Recent Super Chats — name-by-name payout breakdown so creators
          can see exactly what each tip contributed to their earnings. */}
      <div className="mb-8">
        <h2 className="text-sm font-bold uppercase tracking-wider text-ink-300 mb-3 flex items-center gap-2">
          <Sparkles size={14} className="text-yellow-300" /> Recent Super
          Chats
        </h2>
        {recentSuperChats.length === 0 ? (
          <Card className="p-6 text-center text-ink-400 text-sm">
            No paid Super Chats yet — go live and earn your first tip.
          </Card>
        ) : (
          <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700 overflow-hidden">
            {recentSuperChats.map((sc) => (
              <Link
                key={sc.id}
                href={`/streams/${sc.stream.id}`}
                className="flex items-center gap-3 px-3 py-2.5 hover:bg-ink-800/60 transition"
              >
                <Avatar
                  src={sc.sender.avatarUrl}
                  alt={sc.sender.username}
                  size={32}
                  className="!rounded-xl shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold truncate">
                    @{sc.sender.username}
                  </div>
                  <div className="text-[11px] text-ink-400 truncate">
                    {sc.stream.title} ·{" "}
                    {sc.paidAt
                      ? new Date(sc.paidAt).toLocaleDateString()
                      : "Pending"}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {sc.platformAmountCents === 0 ? (
                    <>
                      <div className="text-sm font-extrabold text-pink-300 tabular-nums">
                        ${(sc.creatorAmountCents / 100).toFixed(2)}
                      </div>
                      <div className="text-[10px] text-ink-500">
                        to charity
                      </div>
                    </>
                  ) : (
                    <>
                      <div
                        className="text-sm font-extrabold text-green-300 tabular-nums"
                        style={{
                          textShadow: "0 0 5px rgba(74, 222, 128, 0.5)",
                        }}
                      >
                        +${(sc.creatorAmountCents / 100).toFixed(2)}
                      </div>
                      <div className="text-[10px] text-ink-500 tabular-nums">
                        of ${sc.amountUsd}
                      </div>
                    </>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <Card className="p-4 mb-6 inline-block w-full">
        <div className="text-xs text-ink-400 inline-flex items-center gap-2">
          <span>Logged in as</span>
          <strong className="text-white">@{user.username}</strong>
          {/* Entitlement-gated: only Matrix / Delta holders can be paid on
              a referral code, so only they are shown one. */}
          {referralAccess && (
            <>
              <span className="text-ink-600">·</span>
              <span>Referral code: {user.referralCode}</span>
            </>
          )}
        </div>
      </Card>

      <div className="grid sm:grid-cols-2 gap-3">
        <Link href="/streams/new">
          <Card className="p-4 hover:bg-ink-700/40 transition cursor-pointer h-full">
            <Radio size={20} className="mb-2" />
            <h3 className="font-semibold">Go live</h3>
            <p className="text-sm text-ink-400">Start a video or audio room</p>
          </Card>
        </Link>
        <Card className="p-4">
          <PenSquare size={20} className="mb-2" />
          <h3 className="font-semibold">Compose a post</h3>
          <p className="text-sm text-ink-400">
            Use the <strong>Post</strong> button anywhere in the app.
          </p>
        </Card>
        <Link href={`/profile/${user.username}/streams`}>
          <Card className="p-4 hover:bg-ink-700/40 transition cursor-pointer h-full">
            <Video size={20} className="mb-2" />
            <h3 className="font-semibold">Past streams</h3>
            <p className="text-sm text-ink-400">Recap and re-post highlights</p>
          </Card>
        </Link>
        <Link href="/settings">
          <Card className="p-4 hover:bg-ink-700/40 transition cursor-pointer h-full">
            <BarChart3 size={20} className="mb-2" />
            <h3 className="font-semibold">Affiliate program</h3>
            <p className="text-sm text-ink-400">
              {referralAccess
                ? `Earn ${REFERRAL_SUB_PCT_MATRIX}% on every referral`
                : REFERRAL_UNLOCK_LABEL}
            </p>
          </Card>
        </Link>
      </div>
    </div>
  );
}
