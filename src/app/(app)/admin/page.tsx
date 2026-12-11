// Founder Dashboard — v4 (premium · rail-hosted Max).
//
// Direction:
//   · Move Max AI Co-Pilot into the global right-rail slot
//     (registered via useRightRailOverride). Tall sticky sidebar,
//     xl+ only. Below xl, Max falls back to an inline card so
//     the surface stays reachable.
//   · Points Playbook becomes a collapsible card — heavy on
//     rows when expanded, but collapsed by default so the page
//     reads short on first paint.
//   · KPI tiles upgraded to feel like real cue cards — larger,
//     bigger numerics, tactile hover/press, refined icon discs.
//   · Every interactive control gets a Polymarket / Pump.fun
//     "snap to attention" treatment: 200ms ease-out transitions,
//     `active:scale-[0.985]` press feedback, strong focus rings.

import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  Building2,
  Coins,
  DollarSign,
  Radio,
  Users,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { SUPER_CHAT_CREATOR_PCT } from "@/lib/super-chats-shared";
import { getCurrentUser } from "@/lib/auth";
import { canViewGrindAddresses, isAdminUser } from "@/lib/admin";
import { Avatar } from "@/components/ui/Avatar";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { MAX_AI_USERNAME } from "@/lib/max/identity";
import { PointsPlaybook } from "./_components/PointsPlaybook";
import { PredictionMarketManager } from "./PredictionMarketManager";
import { DistributePointsPanel } from "./_components/DistributePointsPanel";
import { ToolsButton } from "./_components/ToolsButton";
import { CollapsibleCard } from "./_components/CollapsibleCard";
import { TreasuryPanel } from "./_components/TreasuryPanel";
import { MaxAiRail } from "./_components/MaxAiRail";
import { KpiCueCard } from "./_components/KpiCueCard";
import { ExportSuperChatsButton } from "./ExportSuperChatsButton";
import { listLoreEntries } from "@/lib/max/lore";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const TOP_EARNER_LIMIT = 3;

export default async function FounderDashboard() {
  const me = await getCurrentUser();
  if (!isAdminUser(me)) redirect("/feed");

  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  // ── Single fan-out for the whole page ───────────────────────
  const [
    userTotal,
    newUsersToday,
    dauPosters,
    dauChatters,
    dauDmSenders,
    maxLiveStream,
    scAggAll,
    scAggMonth,
    scTopEarners,
    loreEntries,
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
    prisma.stream.findFirst({
      where: {
        status: "LIVE",
        creator: { username: MAX_AI_USERNAME },
      },
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        hosts: { select: { id: true } },
      },
      orderBy: { startedAt: "desc" },
    }),
    prisma.superChat.aggregate({
      where: { status: "PAID" },
      _sum: { amountUsd: true },
    }),
    prisma.superChat.aggregate({
      where: { status: "PAID", paidAt: { gte: monthStart } },
      _sum: {
        amountUsd: true,
        creatorAmountCents: true,
        platformAmountCents: true,
      },
      _count: { _all: true },
    }),
    prisma.superChat.findMany({
      where: { status: "PAID", paidAt: { gte: monthStart } },
      select: {
        amountUsd: true,
        stream: {
          select: {
            creator: {
              select: {
                id: true,
                username: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    }),
    listLoreEntries({ take: 200 }).catch(
      () => [] as Array<{ updatedAt: Date }>
    ),
  ]);

  // ── DAU ─────────────────────────────────────────────────────
  const dauSet = new Set<string>();
  dauPosters.forEach((p) => dauSet.add(p.authorId));
  dauChatters.forEach((p) => dauSet.add(p.userId));
  dauDmSenders.forEach((p) => dauSet.add(p.senderId));
  const dau = dauSet.size;

  // ── Revenue ─────────────────────────────────────────────────
  const grossAllUsd = scAggAll._sum.amountUsd ?? 0;
  const grossMonthUsd = scAggMonth._sum.amountUsd ?? 0;
  const creatorMonthUsd = (scAggMonth._sum.creatorAmountCents ?? 0) / 100;
  const platformMonthUsd = (scAggMonth._sum.platformAmountCents ?? 0) / 100;

  const earnerMap = new Map<
    string,
    {
      id: string;
      username: string;
      avatarUrl: string | null;
      amountUsd: number;
    }
  >();
  for (const sc of scTopEarners) {
    const c = sc.stream.creator;
    const prev = earnerMap.get(c.id);
    earnerMap.set(c.id, {
      id: c.id,
      username: c.username,
      avatarUrl: c.avatarUrl,
      amountUsd: (prev?.amountUsd ?? 0) + sc.amountUsd,
    });
  }
  const topEarners = [...earnerMap.values()]
    .sort((a, b) => b.amountUsd - a.amountUsd)
    .slice(0, TOP_EARNER_LIMIT);

  // ── Lore stats ──────────────────────────────────────────────
  const loreEntryCount = loreEntries.length;
  const lorePinnedCount = (
    loreEntries as Array<{ pinned?: boolean }>
  ).filter((e) => e.pinned === true).length;
  const lastLoreEditAgo = (() => {
    if (loreEntries.length === 0) return "—";
    const newest = loreEntries.reduce<Date | null>((acc, e) => {
      const d = e.updatedAt instanceof Date ? e.updatedAt : new Date(e.updatedAt);
      return acc === null || d > acc ? d : acc;
    }, null);
    if (!newest) return "—";
    return relativeTime(newest);
  })();

  const isMaxLive = !!maxLiveStream;

  return (
    <div className="space-y-5">
      {/* ── Header ────────────────────────────────────────── */}
      <header className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-[26px] font-extrabold text-white tracking-tight leading-[1.15]">
            Founder dashboard
          </h1>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="relative inline-flex h-2 w-2">
              <span className="absolute inset-0 rounded-full bg-green-400 animate-ping opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-green-400" />
            </span>
            <span className="text-[11.5px] font-bold text-green-300">
              All systems normal
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/streams/new"
            className="group inline-flex items-center gap-1.5 text-[12px] font-bold text-black border border-green-300/60 bg-gradient-to-b from-green-400 to-green-500 hover:from-green-300 hover:to-green-400 rounded-full px-3.5 py-1.5 transition-all duration-150 ease-out hover:-translate-y-px active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40"
            style={{
              boxShadow:
                "0 6px 16px -6px rgba(74, 222, 128, 0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
            }}
          >
            <Radio size={12} /> Go live
          </Link>
          <ToolsButton showGrindAddresses={canViewGrindAddresses(me)} />
        </div>
      </header>

      {/* ── KPI cue cards · 3 across at sm+ ──────────────────
          Three larger cards — Live Now lives in its own cue
          card below, so this row is purely platform metrics.
          Each card gets meaningfully more width (~33% vs ~25%
          before) so the numerics breathe. */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCueCard
          icon={<Users size={18} />}
          label="Total users"
          value={userTotal.toLocaleString()}
          delta={`+${newUsersToday.toLocaleString()} today`}
        />
        <KpiCueCard
          icon={<Activity size={18} />}
          label="DAU (24h)"
          value={dau.toLocaleString()}
          delta={`${pct(dau, userTotal)}% of base`}
        />
        <KpiCueCard
          icon={<DollarSign size={18} />}
          label="Revenue"
          value={`$${formatMoney(grossAllUsd)}`}
          delta={`$${formatMoney(grossMonthUsd)} this month`}
          tone="brand"
        />
      </section>

      {/* ── Live Now · cue card ────────────────────────────
          Only renders when Max is broadcasting. Treated as a
          full cue card (not a thin strip): large avatar tile,
          weighty title, metadata row, and a dedicated
          "Join the stream" CTA at the bottom. The whole card
          is also a tap target — clicking anywhere routes to
          the stream. Brand-green accent so the live moment
          reads as the canvas's hero alongside Max AI in the
          rail. */}
      {maxLiveStream && (
        <Link
          href={`/streams/${maxLiveStream.id}`}
          className={cn(
            "group block rounded-2xl border border-green-500/30 bg-ink-900/30 p-5",
            "transition-all duration-150 ease-out will-change-transform",
            "hover:border-green-500/50 hover:-translate-y-0.5 active:scale-[0.99]",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40"
          )}
          style={{
            boxShadow:
              "0 0 32px -16px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.03)",
          }}
        >
          {/* Eyebrow row */}
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="min-w-0">
              <div
                className="text-[10.5px] uppercase font-bold text-ink-200"
                style={{ letterSpacing: "0.14em" }}
              >
                Live now
              </div>
              <div className="text-[11.5px] text-ink-400 leading-snug mt-0.5">
                Max AI's current broadcast
              </div>
            </div>
            <LiveBadge />
          </div>

          {/* Hero row — bigger avatar tile + title block */}
          <div className="flex items-start gap-4">
            <div className="relative shrink-0">
              <Avatar
                src={maxLiveStream.creator.avatarUrl}
                alt={maxLiveStream.creator.username}
                size={72}
              />
              {/* Subtle green pulse ring around the avatar so
                  the live status reads even at a glance. */}
              <span
                aria-hidden
                className="absolute inset-0 rounded-full ring-2 ring-green-400/40 animate-pulse pointer-events-none"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[17px] font-extrabold text-white leading-tight tracking-tight">
                {maxLiveStream.title}
              </div>
              <div className="text-[12px] text-ink-400 leading-snug mt-1.5">
                @{maxLiveStream.creator.username}
                {maxLiveStream.hosts.length > 0 && (
                  <> · {maxLiveStream.hosts.length} co-hosts</>
                )}
                {maxLiveStream.startedAt && (
                  <> · started {relativeTime(maxLiveStream.startedAt)}</>
                )}
              </div>
            </div>
          </div>

          {/* Footer CTA — visually present but not a separate
              tap target, since the whole card is already a
              link. group-hover styles tie its motion to the
              parent card. */}
          <div
            className={cn(
              "mt-5 flex items-center justify-center gap-1.5 h-10 rounded-xl",
              "text-[13px] font-extrabold tracking-tight",
              "bg-gradient-to-b from-green-400 to-green-500 text-black border border-green-300/60",
              "transition-all duration-150 ease-out",
              "group-hover:from-green-300 group-hover:to-green-400"
            )}
            style={{
              boxShadow:
                "0 8px 20px -8px rgba(74, 222, 128, 0.45), 0 1px 0 0 rgba(255,255,255,0.25) inset",
            }}
          >
            Join the stream
            <ArrowUpRight
              size={13}
              className="transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            />
          </div>
        </Link>
      )}

      {/* ── Revenue ───────────────────────────────────────── */}
      <Card
        title="Revenue"
        subtitle={`Super chats · this month · ${scAggMonth._count._all.toLocaleString()} total`}
        compact
      >
        {/* Three revenue tiles sized exactly like the KPI cue
            cards (same p-6, h-10 icon disc, text-[32px] value,
            same hover treatment) so the entire dashboard reads
            as one consistent grid of premium cards. */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <RevenueCueCard
            icon={<Coins size={18} />}
            label="Gross"
            value={`$${formatMoney(grossMonthUsd)}`}
            sub={`$${grossMonthUsd.toLocaleString()} exact`}
            tone="brand"
          />
          <RevenueCueCard
            icon={<Users size={18} />}
            // Labels are derived from the SINGLE source of truth so they can
            // never drift from the arithmetic again — these read 39%/61% while
            // splitSuperChatCents was paying 75%/25%.
            label={`Creator / Affiliate ${SUPER_CHAT_CREATOR_PCT}%`}
            value={`$${formatMoney(creatorMonthUsd)}`}
            sub={`$${creatorMonthUsd.toLocaleString()} exact`}
          />
          <RevenueCueCard
            icon={<Building2 size={18} />}
            label={`Platform ${100 - SUPER_CHAT_CREATOR_PCT}%`}
            value={`$${formatMoney(platformMonthUsd)}`}
            sub={`$${platformMonthUsd.toLocaleString()} exact`}
          />
        </div>
        {topEarners.length > 0 && (
          <div className="mt-4">
            <div className="flex items-center gap-2 mb-2">
              <span
                className="text-[10.5px] uppercase font-bold text-ink-200"
                style={{ letterSpacing: "0.14em" }}
              >
                Top earners · this month
              </span>
              <div className="flex-1 h-px bg-gradient-to-r from-ink-700/60 via-ink-700/30 to-transparent" />
            </div>
            <div className="divide-y divide-ink-800/70">
              {topEarners.map((e, i) => (
                <div key={e.id} className="flex items-center gap-3 py-2.5">
                  <span className="text-[11px] font-extrabold text-ink-500 w-4 tabular-nums">
                    {i + 1}
                  </span>
                  <Avatar src={e.avatarUrl} alt={e.username} size={28} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-bold text-white truncate">
                      @{e.username}
                    </div>
                  </div>
                  <div className="text-[13px] font-extrabold text-green-300 tabular-nums shrink-0">
                    ${e.amountUsd.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* Export CSV — bottom-right, subtle. Lives inside the
            card so it reads as a secondary action attached to
            the revenue numbers above, not a primary header CTA. */}
        <div className="mt-3 flex justify-end">
          <ExportSuperChatsButton
            total={scAggMonth._count._all}
            variant="subtle"
          />
        </div>
      </Card>

      {/* ── Distribute Points ─────────────────────────────── */}
      <Card
        title="Distribute Points"
        subtitle="Search any user and grant points manually."
      >
        <DistributePointsPanel
          canGift={!!(me as { canGiftPoints?: boolean } | null)?.canGiftPoints}
        />
      </Card>

      {/* ── Points Playbook · collapsible ────────────────── */}
      <CollapsibleCard
        title="Points Playbook"
        subtitle="Sketch reward rates. Not wired yet — live rates are compiled in src/lib/points.ts."
        accent="brand"
        summary={
          <>
            <DiamondGlyph
              size={12}
              glow={false}
              className="text-green-300"
            />
            13 actions
          </>
        }
      >
        <PointsPlaybook />
      </CollapsibleCard>

      {/* ── Treasury · platform earnings ──────────────────
          The admin-only /api/treasury/summary endpoint had no UI caller,
          so the founder had no in-app view of earnings, held fees or
          degraded pool scans. Collapsed by default: the panel only
          mounts (and the chain scan only runs) when opened. */}
      <CollapsibleCard
        title="Treasury"
        subtitle="Platform earnings across both chains — booked, collected, unclaimed and held, in USD."
        accent="brand"
      >
        <TreasuryPanel />
      </CollapsibleCard>

      {/* ── Thesis markets ──────────────────────────────
          MOUNTED 2026-08-30. This component existed, fetched its own data,
          and was imported by NOTHING — so the approve/reject surface behind
          /api/admin/prediction-markets/[id] was unreachable and the
          moderation queue was invisible.

          Read what it can and cannot do. A user-created market is an ON-CHAIN
          parimutuel escrow: PredictionMarketsPageLayout signs create_market
          first and only then mirrors a row with status OPEN
          (predictions/escrow/markets/route.ts:230). That market is live and
          bettable on chain from the signature onward, so it CANNOT be
          pre-moderated — routing the mirror to SUGGESTED would hide it from
          the feed while leaving it fully bettable, which is worse than
          showing it. What this surface gives back is POST-HOC control: see
          every market, edit it, and reject one that shouldn't be promoted.
          Genuine pre-moderation needs the create path itself to be gated,
          which is a product decision, not a wiring one. */}
      <CollapsibleCard
        title="Thesis markets"
        subtitle="Review, edit and reject markets. On-chain markets are live from creation — this is post-hoc moderation, not an approval gate."
        accent="brand"
      >
        <PredictionMarketManager />
      </CollapsibleCard>

      {/* ── Max AI · Co-Pilot ───────────────────────────────
          Registers itself into the global right-rail slot at
          xl+, AND renders an inline fallback card below xl so
          smaller screens still get the surface. */}
      <MaxAiRail
        loreEntryCount={loreEntryCount}
        lorePinnedCount={lorePinnedCount}
        lastLoreEditAgo={lastLoreEditAgo}
      />
    </div>
  );
}

/* ── Presentational helpers ────────────────────────────────── */

function pct(n: number, base: number): string {
  if (!base) return "0";
  return ((n / base) * 100).toFixed(1);
}

function formatMoney(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function relativeTime(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const ms = Date.now() - date.getTime();
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return `${days}d ago`;
}

/* ── Section card ────────────────────────────────────────── */
function Card({
  title,
  subtitle,
  rightActions,
  accent,
  compact,
  children,
}: {
  title: string;
  subtitle?: string;
  rightActions?: React.ReactNode;
  accent?: "brand";
  /** When true, the card uses tighter vertical padding (py-4
   *  instead of py-5) and a smaller header→body gap. Used by the
   *  Revenue card so its mass doesn't dominate the KPI row above. */
  compact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border bg-ink-900/30",
        compact ? "px-5 py-4" : "p-5",
        accent === "brand" ? "border-green-500/25" : "border-ink-700/80"
      )}
      style={
        accent === "brand"
          ? {
              boxShadow:
                "0 0 32px -16px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.03)",
            }
          : undefined
      }
    >
      <div
        className={cn(
          "flex items-start justify-between gap-3",
          compact ? "mb-3" : "mb-4"
        )}
      >
        <div className="min-w-0">
          <h2 className="text-[14px] font-extrabold text-white tracking-tight">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[11.5px] text-ink-400 leading-snug mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
        {rightActions && <div className="shrink-0">{rightActions}</div>}
      </div>
      {children}
    </section>
  );
}

/* ── Revenue cue card ────────────────────────────────────────
   Visually identical to KpiCueCard so the Revenue card's three
   tiles read as siblings of the top KPI row — same padding,
   same icon disc treatment, same numeric scale, same hover
   choreography. Reuses the KpiCueCard component directly, just
   in a non-clickable, no-tone-live variant. */
function RevenueCueCard({
  icon,
  label,
  value,
  sub,
  tone = "default",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  /** Optional secondary line (e.g. exact dollar amount when the
   *  primary value is abbreviated). */
  sub?: string;
  tone?: "default" | "brand";
}) {
  return (
    <KpiCueCard
      icon={icon}
      label={label}
      value={value}
      delta={sub ?? ""}
      tone={tone}
    />
  );
}
