import { redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { HandleBlacklistManager } from "./HandleBlacklistManager";
import { MerchManager } from "./MerchManager";
import { PredictionMarketManager } from "./PredictionMarketManager";
import { OrgWhitelistManager } from "./OrgWhitelistManager";
import { OrgDiscountCodeManager } from "./OrgDiscountCodeManager";
import { SuperChatAnalytics } from "./SuperChatAnalytics";
import { UserManager } from "./UserManager";
import { computePointsForUsers, formatPoints } from "@/lib/points";
import {
  Users,
  Activity,
  Radio,
  DollarSign,
  Heart,
  Bookmark,
  TrendingUp,
  UserPlus,
  Building2,
  Trophy,
  ChevronRight,
} from "lucide-react";

export const dynamic = "force-dynamic";

export default async function AdminDashboard() {
  const me = await getCurrentUser();
  if (!isAdminUser(me)) redirect("/feed");

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [
    userTotal,
    newUsersToday,
    dauPosters,
    dauChatters,
    dauDmSenders,
    postTotal,
    postsToday,
    bookmarkTotal,
    followsTotal,
    liveStreams,
    streamsTotal,
    streamsThisWeek,
    activeSubs,
    totalSubRevenueCents,
    activeOrgs,
    pendingPayoutsCents,
    paidPayoutsCents,
    trendingPosts,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: dayAgo } } }),
    prisma.post.findMany({
      where: { createdAt: { gte: dayAgo } },
      select: { authorId: true },
      distinct: ["authorId"],
    }),
    prisma.chatMessage.findMany({
      where: { createdAt: { gte: dayAgo } },
      select: { userId: true },
      distinct: ["userId"],
    }),
    prisma.directMessage.findMany({
      where: { createdAt: { gte: dayAgo } },
      select: { senderId: true },
      distinct: ["senderId"],
    }),
    prisma.post.count(),
    prisma.post.count({ where: { createdAt: { gte: dayAgo } } }),
    prisma.bookmark.count(),
    prisma.follow.count(),
    prisma.stream.findMany({
      where: { status: "LIVE" },
      include: {
        creator: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
        hosts: { select: { id: true } },
      },
      orderBy: { startedAt: "desc" },
      take: 5,
    }),
    prisma.stream.count(),
    prisma.stream.count({ where: { startedAt: { gte: weekAgo } } }),
    prisma.subscription.count({ where: { status: "ACTIVE" } }),
    prisma.payment.aggregate({
      where: { status: "succeeded" },
      _sum: { amountUsdCents: true },
    }),
    prisma.organization.count({ where: { status: "ACTIVE" } }),
    prisma.affiliatePayout.aggregate({
      where: { status: "pending" },
      _sum: { amountUsdCents: true },
    }),
    prisma.affiliatePayout.aggregate({
      where: { status: "paid" },
      _sum: { amountUsdCents: true },
    }),
    prisma.post.findMany({
      where: { createdAt: { gte: weekAgo } },
      include: {
        author: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
        _count: { select: { bookmarks: true } },
      },
      take: 50,
    }),
  ]);

  // DAU = unique users who took an active action in 24h
  const dauSet = new Set<string>();
  dauPosters.forEach((p) => dauSet.add(p.authorId));
  dauChatters.forEach((p) => dauSet.add(p.userId));
  dauDmSenders.forEach((p) => dauSet.add(p.senderId));
  const dau = dauSet.size;

  // Platform-wide airdrop points distributed — matches /parlor's math by
  // running computePointsForUsers across the entire user table and
  // summing the map. Heart-points are bucketed per user (every 25 hearts
  // = N points) so this can't be computed by raw column sums alone.
  const allUserIds = (
    await prisma.user.findMany({ select: { id: true } })
  ).map((u) => u.id);
  const pointsMap = await computePointsForUsers(allUserIds);
  let totalAirdropPoints = 0;
  for (const v of pointsMap.values()) totalAirdropPoints += v;

  const ranked = trendingPosts
    .sort(
      (a, b) =>
        b._count.bookmarks - a._count.bookmarks ||
        b.createdAt.getTime() - a.createdAt.getTime()
    )
    .slice(0, 10);

  const subRevUsd = (totalSubRevenueCents._sum.amountUsdCents ?? 0) / 100;
  const pendingPayoutUsd =
    (pendingPayoutsCents._sum.amountUsdCents ?? 0) / 100;
  const paidPayoutUsd = (paidPayoutsCents._sum.amountUsdCents ?? 0) / 100;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Founder dashboard</h1>
        <p className="text-sm text-ink-400 mt-1">
          Internal analytics. Admin-only view.
        </p>
      </div>

      {/* Top stat row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
        <Stat icon={<Users size={16} />} label="Total users" value={userTotal} />
        <Stat
          icon={<UserPlus size={16} />}
          label="New today"
          value={newUsersToday}
        />
        <Stat icon={<Activity size={16} />} label="DAU (24h)" value={dau} />
        <Stat
          icon={<Heart size={16} />}
          label="Total follows"
          value={followsTotal}
        />
      </div>

      {/* Airdrop points distributed — full-width hero metric. Kept on its
          own row in green to match the green-glow points language used
          across the app (Parlor leaderboard, profile points badge, etc). */}
      <Card className="p-5 mb-6 border border-green-500/40 bg-green-500/5">
        <div className="flex items-center gap-3">
          <span
            className="h-10 w-10 rounded-2xl border border-green-400 bg-black inline-flex items-center justify-center"
            aria-hidden
            style={{
              boxShadow:
                "0 0 8px rgba(74, 222, 128, 0.5), 0 0 16px rgba(74, 222, 128, 0.25)",
            }}
          >
            <Trophy size={16} className="text-green-300" />
          </span>
          <div className="flex-1">
            <div className="text-[11px] uppercase tracking-widest text-ink-300 font-bold">
              Airdrop points distributed
            </div>
            <div className="text-[11px] text-ink-400 mt-0.5">
              Platform-wide total across {userTotal.toLocaleString()} users.
            </div>
          </div>
          <div className="text-right">
            <div
              className="text-3xl font-extrabold text-green-300 tabular-nums leading-none"
              style={{
                textShadow:
                  "0 0 8px rgba(74, 222, 128, 0.85), 0 0 16px rgba(74, 222, 128, 0.5)",
              }}
            >
              {formatPoints(totalAirdropPoints)}
            </div>
            <div className="text-[11px] uppercase tracking-widest text-ink-400 font-bold mt-1">
              Points
            </div>
          </div>
        </div>
      </Card>

      {/* Content + engagement */}
      <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mb-2">
        Content
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <Stat
          icon={<Activity size={16} />}
          label="Total posts"
          value={postTotal}
        />
        <Stat
          icon={<Activity size={16} />}
          label="Posts today"
          value={postsToday}
        />
        <Stat
          icon={<Bookmark size={16} />}
          label="Bookmarks"
          value={bookmarkTotal}
        />
        <Stat
          icon={<Radio size={16} />}
          label="Streams (week)"
          value={streamsThisWeek}
        />
      </div>

      {/* Revenue */}
      <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mb-2">
        Revenue
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <Stat
          icon={<DollarSign size={16} />}
          label="Active subs"
          value={activeSubs}
        />
        <Stat
          icon={<DollarSign size={16} />}
          label="Lifetime revenue"
          value={`$${subRevUsd.toFixed(2)}`}
        />
        <Stat
          icon={<DollarSign size={16} />}
          label="Affiliate payouts (paid)"
          value={`$${paidPayoutUsd.toFixed(2)}`}
        />
        <Stat
          icon={<DollarSign size={16} />}
          label="Affiliate payouts (pending)"
          value={`$${pendingPayoutUsd.toFixed(2)}`}
        />
        <Stat
          icon={<Building2 size={16} />}
          label="Active orgs"
          value={activeOrgs}
        />
      </div>

      {/* Live spaces */}
      <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mb-2 mt-4">
        Active live spaces ({liveStreams.length})
      </h2>
      {liveStreams.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 mb-6">No spaces live now.</Card>
      ) : (
        <div className="space-y-2 mb-6">
          {liveStreams.map((s) => (
            <Link key={s.id} href={`/streams/${s.id}`}>
              <Card className="p-3 flex items-center gap-3 hover:bg-ink-700/40 transition">
                <Avatar
                  src={s.creator.avatarUrl}
                  alt={s.creator.username}
                  size={36}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold truncate">{s.title}</div>
                  <div className="text-xs text-ink-400 truncate">
                    @{s.creator.username} · {s.hosts.length} host
                    {s.hosts.length !== 1 ? "s" : ""}
                  </div>
                </div>
                <LiveBadge />
              </Card>
            </Link>
          ))}
        </div>
      )}

      {/* Trending content */}
      <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mb-2 mt-4 flex items-center gap-2">
        <TrendingUp size={14} /> Trending this week (by bookmarks)
      </h2>
      {ranked.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400">
          No trending content yet.
        </Card>
      ) : (
        <div className="space-y-2">
          {ranked.map((p) => (
            <Card key={p.id} className="p-3 flex items-center gap-3">
              <Avatar
                src={p.author.avatarUrl}
                alt={p.author.username}
                size={32}
              />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-bold truncate">
                  @{p.author.username}
                </div>
                <div className="text-sm text-white truncate">
                  {p.body ?? <em className="text-ink-400">(media-only post)</em>}
                </div>
              </div>
              <span className="text-xs text-ink-300 font-mono shrink-0">
                {p._count.bookmarks} ★
              </span>
            </Card>
          ))}
        </div>
      )}

      {/* Handle blacklist (admin-only management) */}
      <HandleBlacklistManager />

      {/* User accounts — search / freeze / delete */}
      <UserManager />

      {/* Super Chat analytics + CSV export */}
      <SuperChatAnalytics />

      {/* Org-badge program: free-access whitelist + discount codes */}
      <OrgWhitelistManager />
      <OrgDiscountCodeManager />

      {/* Merchandise (founder-only catalog management) */}
      <MerchManager />

      {/* Prediction markets — create, edit, approve suggested, set
          diamond reward + market number per-market. */}
      <PredictionMarketManager />

      {/* Max AI · Core Lore — dedicated page link. Surfaces the
          knowledge-base editor without inlining its UI (which is
          rich enough to deserve its own canvas). */}
      <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mt-6 mb-2">
        Max AI · Core Lore
      </h2>
      <Link href="/admin/max-lore">
        <Card
          className="p-4 flex items-center gap-3 hover:bg-ink-700/40 transition cursor-pointer ring-1 ring-green-500/30"
          style={{
            boxShadow:
              "0 0 8px rgba(74, 222, 128, 0.10), inset 0 0 12px rgba(74, 222, 128, 0.04)",
          }}
        >
          <div
            className="h-10 w-10 rounded-xl bg-black border-2 border-green-400 inline-flex items-center justify-center text-green-300 shrink-0"
            style={{
              boxShadow:
                "0 0 8px rgba(74, 222, 128, 0.55), inset 0 0 8px rgba(74, 222, 128, 0.10)",
            }}
            aria-hidden
          >
            <Trophy size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-extrabold text-white">
              Edit Max's Core Lore
            </div>
            <div className="text-xs text-ink-400 leading-snug">
              Curated knowledge base — Pump.Max outcomes, prediction
              markets, founders, what's working. Edits propagate to live
              chat within ~30s.
            </div>
          </div>
          <ChevronRight size={16} className="text-ink-400 shrink-0" />
        </Card>
      </Link>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | string;
}) {
  return (
    <Card className="p-3">
      <div className="text-ink-400 flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wide mb-1">
        {icon} {label}
      </div>
      <div className="text-2xl font-bold">{value}</div>
    </Card>
  );
}
