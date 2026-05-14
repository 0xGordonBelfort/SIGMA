// Server component — analytics block embedded into the admin dashboard.
// Reads PAID super-chats once, builds three tiles (gross / creator share /
// platform share), a top-streamers leaderboard, and a recent-activity
// table. Client-only piece is the CSV download button (split out below).
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { Sparkles, DollarSign, TrendingUp } from "lucide-react";
import { ExportSuperChatsButton } from "./ExportSuperChatsButton";

const RECENT_LIMIT = 25;

export async function SuperChatAnalytics() {
  // Fan out: aggregate totals + group by creator + most-recent N rows.
  const [agg, allPaid, recent] = await Promise.all([
    prisma.superChat.aggregate({
      where: { status: "PAID" },
      _sum: {
        amountUsd: true,
        creatorAmountCents: true,
        platformAmountCents: true,
      },
      _count: { _all: true },
    }),
    prisma.superChat.findMany({
      where: { status: "PAID" },
      select: {
        amountUsd: true,
        creatorAmountCents: true,
        platformAmountCents: true,
        stream: {
          select: {
            creator: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    }),
    prisma.superChat.findMany({
      where: { status: "PAID" },
      orderBy: { paidAt: "desc" },
      take: RECENT_LIMIT,
      include: {
        sender: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        stream: {
          select: {
            id: true,
            title: true,
            creator: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    }),
  ]);

  const grossUsd = agg._sum.amountUsd ?? 0;
  const creatorUsd = (agg._sum.creatorAmountCents ?? 0) / 100;
  const platformUsd = (agg._sum.platformAmountCents ?? 0) / 100;
  const totalCount = agg._count._all;

  // Top streamers — bucket payouts by creatorId, then sort.
  type Bucket = {
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    };
    creatorCents: number;
    grossUsd: number;
    count: number;
  };
  const byCreator = new Map<string, Bucket>();
  for (const sc of allPaid) {
    const u = sc.stream.creator;
    const b = byCreator.get(u.id) ?? {
      user: u,
      creatorCents: 0,
      grossUsd: 0,
      count: 0,
    };
    b.creatorCents += sc.creatorAmountCents;
    b.grossUsd += sc.amountUsd;
    b.count += 1;
    byCreator.set(u.id, b);
  }
  const topStreamers = Array.from(byCreator.values())
    .sort((a, b) => b.creatorCents - a.creatorCents)
    .slice(0, 10);

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 flex items-center gap-2">
          <Sparkles size={14} className="text-yellow-300" /> Super Chat
          analytics
        </h2>
        <ExportSuperChatsButton total={totalCount} />
      </div>

      {/* Headline stats */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
        <Card className="p-3">
          <div className="text-ink-400 flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wide mb-1">
            <DollarSign size={14} /> Gross revenue
          </div>
          <div className="text-2xl font-bold tabular-nums">
            ${grossUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-ink-400">
            {totalCount.toLocaleString()} paid Super Chats
          </div>
        </Card>
        <Card className="p-3 border border-green-500/40 bg-green-500/5">
          <div className="text-ink-300 flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wide mb-1">
            <TrendingUp size={14} className="text-green-300" /> Creator
            payouts
          </div>
          <div
            className="text-2xl font-bold tabular-nums text-green-300"
            style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.55)" }}
          >
            ${creatorUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-ink-400">75% share routed out</div>
        </Card>
        <Card className="p-3 border border-yellow-500/40 bg-yellow-500/5">
          <div className="text-ink-300 flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wide mb-1">
            <DollarSign size={14} className="text-yellow-300" /> Platform
            share
          </div>
          <div
            className="text-2xl font-bold tabular-nums text-yellow-300"
            style={{ textShadow: "0 0 6px rgba(250, 204, 21, 0.45)" }}
          >
            ${platformUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-ink-400">25% to treasury</div>
        </Card>
        <Card className="p-3">
          <div className="text-ink-400 flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wide mb-1">
            <Sparkles size={14} /> Top streamers
          </div>
          <div className="text-2xl font-bold tabular-nums">
            {byCreator.size.toLocaleString()}
          </div>
          <div className="text-[11px] text-ink-400">
            unique earning hosts
          </div>
        </Card>
      </div>

      {/* Top streamers table */}
      <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-400 mb-2">
        Top streamers by Super Chat earnings
      </h3>
      {topStreamers.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center mb-4">
          No paid Super Chats yet.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700 mb-6 overflow-hidden">
          {topStreamers.map((b, i) => (
            <div
              key={b.user.id}
              className="flex items-center gap-3 px-3 py-2.5"
            >
              <span className="w-6 text-center font-extrabold text-sm text-ink-400">
                #{i + 1}
              </span>
              <Avatar
                src={b.user.avatarUrl}
                alt={b.user.username}
                size={32}
                className="!rounded-xl"
              />
              <div className="flex-1 min-w-0">
                <div className="font-bold truncate">
                  @{b.user.username}
                  {b.user.displayName && (
                    <span className="text-ink-400 font-normal">
                      {" · "}
                      {b.user.displayName}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-ink-400">
                  {b.count} super chat{b.count === 1 ? "" : "s"} · gross $
                  {b.grossUsd.toFixed(2)}
                </div>
              </div>
              <div
                className="text-right font-extrabold text-green-300 tabular-nums"
                style={{ textShadow: "0 0 5px rgba(74, 222, 128, 0.5)" }}
              >
                ${(b.creatorCents / 100).toFixed(2)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Recent transactions table */}
      <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-400 mb-2">
        Recent Super Chats ({recent.length} of{" "}
        {totalCount.toLocaleString()})
      </h3>
      {recent.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No paid Super Chats yet.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-800/60 text-[10px] uppercase tracking-widest text-ink-400 font-bold">
              <tr>
                <th className="text-left px-3 py-2">Sender</th>
                <th className="text-left px-3 py-2">Recipient</th>
                <th className="text-right px-3 py-2 w-20">Amount</th>
                <th className="text-right px-3 py-2 w-24 hidden sm:table-cell">
                  Platform
                </th>
                <th className="text-left px-3 py-2 w-28 hidden md:table-cell">
                  Method
                </th>
                <th className="text-left px-3 py-2 w-28 hidden lg:table-cell">
                  Paid
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {recent.map((r) => (
                <tr key={r.id} className="hover:bg-ink-800/40">
                  <td className="px-3 py-2">
                    <div className="font-bold truncate">
                      @{r.sender.username}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-bold truncate">
                      @{r.stream.creator.username}
                    </div>
                    <div className="text-[11px] text-ink-400 truncate max-w-[24ch]">
                      {r.stream.title}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-mono">
                    ${r.amountUsd}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-yellow-300 hidden sm:table-cell">
                    +${(r.platformAmountCents / 100).toFixed(2)}
                  </td>
                  <td className="px-3 py-2 hidden md:table-cell">
                    <span
                      className={
                        "text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-md " +
                        (r.method === "USDC"
                          ? "bg-green-500/15 text-green-300 border border-green-500/40"
                          : "bg-blue-500/15 text-blue-300 border border-blue-500/40")
                      }
                    >
                      {r.method}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-[11px] text-ink-300 hidden lg:table-cell">
                    {r.paidAt
                      ? new Date(r.paidAt).toLocaleDateString()
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
