"use client";

// Bag Work — right rail, Pump.fun-GO hierarchy on Sigma panels:
// post-access status → Highest value · Open (tinted top-bounty hero + ranked
// rows) → Recent payouts (live feed) → Top earners (medals + payout counts).
// Rendered inside the AppShell right-rail slot via useRightRailOverride.

import Link from "next/link";
import { Trophy, Lock, ArrowUpRight, ShieldCheck, Flame, Coins } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { formatCompactAmount, formatUsd } from "@/lib/bagwork/format";
import { UserShareMenu } from "./UserShareMenu";
import type { BagWorkEligibility, HighestOpenVM, RecentPayoutVM, TopEarnerVM } from "@/lib/bagwork/types";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

/**
 * Payout / earner row shell — always a profile link.
 *
 * NOTE for anyone tempted to gate this on isDemoCohortHandle the way the
 * leaderboard / diamonds / callout panels do: that guard exists because those
 * handles used to 404. They no longer do — /profile/[username] falls through
 * to demoPersonaProfile() for the canonical cohort under DEMO_MODE (verified:
 * all eight personas resolve), and the Bag Work rail is populated exclusively
 * from that cohort. Keep it a link.
 */
function RowShell({
  username,
  className,
  children,
}: {
  username: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={`/profile/${username}`} className={className}>
      {children}
    </Link>
  );
}

const MEDAL = ["#ffd76a", "#d6d6de", "#e0a06a"];

const VIA_LABEL: Record<string, string> = {
  MATRIX: "Matrix subscriber",
  GOLD_ORG: "Gold org owner",
  DELTA: "Team member",
  FOUNDER: "Founder access",
};

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800">{children}</div>;
}

function PanelHead({
  icon,
  title,
  meta,
  live,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  meta?: string;
  live?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-ink-700/60 px-4 py-3">
      <span className="text-green-400">{icon}</span>
      <h3 className="text-[12px] font-extrabold uppercase tracking-[0.14em] text-ink-300">{title}</h3>
      {meta ? (
        <span className="rounded bg-ink-700 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ink-400">{meta}</span>
      ) : null}
      <span className="ml-auto flex items-center gap-2">
        {live ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-green-300">
            <span className="h-1.5 w-1.5 rounded-full bg-green-400" style={{ boxShadow: "0 0 6px rgba(74,222,128,0.9)" }} />
            Live
          </span>
        ) : null}
        {action}
      </span>
    </div>
  );
}

function rewardText(usd: number | null, compact: string, symbol: string) {
  // USD-first: a SOL reward with no USD estimate withholds the figure
  // rather than printing SOL; token rewards keep their counts.
  if (usd != null) return formatUsd(usd);
  return symbol === "SOL" ? "—" : `${compact} ${symbol}`;
}

export function BagWorkRightRail({
  earners,
  highestOpen,
  recentPayouts,
  eligibility,
}: {
  earners: TopEarnerVM[];
  highestOpen: HighestOpenVM[];
  recentPayouts: RecentPayoutVM[];
  eligibility: BagWorkEligibility;
}) {
  // USD-first: earner totals at the live rate; withheld when down.
  const { price: railSolUsd } = useSolUsd();
  const top = highestOpen[0];
  const rest = highestOpen.slice(1);

  return (
    <aside className="flex w-full flex-col gap-4 overflow-y-auto pb-4">
      {/* Post access */}
      <Panel>
        <div className="p-4">
          {eligibility.ok ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-green-400/10 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/30">
                <ShieldCheck size={13} />
                {eligibility.via ? VIA_LABEL[eligibility.via] ?? "Approved" : "Approved"}
              </span>
              <p className="mt-2.5 text-[12.5px] leading-relaxed text-ink-400">
                You&apos;re cleared to post. Hit <span className="font-semibold text-white">Create bounty</span> up top — rewards fund escrow on-chain and go live once confirmed.
              </p>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ink-700 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-ink-300 ring-1 ring-inset ring-white/5">
                <Lock size={12} />
                Posting locked
              </span>
              <p className="mt-2.5 text-[12.5px] leading-relaxed text-ink-400">
                Posting is for paid members: the <span className="font-semibold text-white">$18 Matrix</span> check,
                a <span className="font-semibold text-white">$99 Gold org</span>, or a team <span className="font-semibold text-white">Δ</span> seat.
              </p>
              <Link
                href="/renew?kind=matrix"
                className="mt-3 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-green-500 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.98]"
              >
                Get posting access <ArrowUpRight size={15} />
              </Link>
            </>
          )}
        </div>
      </Panel>

      {/* Highest value · Open */}
      {top ? (
        <Panel>
          <PanelHead
            icon={<Flame size={16} />}
            title="Highest value"
            meta="open"
            action={
              <Link href="/diamonds?tab=bagwork" className="text-[10px] font-bold text-green-300/80 transition hover:text-green-300 hover:underline">
                All open →
              </Link>
            }
          />
          <div className="p-3">
            {/* Tinted top-bounty hero (Pump.fun "TOP OPEN BOUNTY") */}
            <div className="rounded-xl bg-green-500/[0.08] p-3.5 ring-1 ring-inset ring-green-400/25">
              <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-wider text-green-300/90">
                <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-green-400 font-mono text-[10px] font-black text-black">
                  1
                </span>
                Top open bounty
              </div>
              <div
                className="mt-2 font-mono text-[28px] font-extrabold leading-none tabular-nums text-green-300"
                style={{ textShadow: "0 0 14px rgba(74,222,128,0.5)" }}
              >
                {rewardText(top.rewardUsd, top.rewardCompact, top.rewardSymbol)}
              </div>
              <div className="mt-1.5 line-clamp-2 text-[13px] font-bold leading-snug text-white">{top.title}</div>
              {top.rewardUsd != null ? (
                <div className="mt-1 font-mono text-[11px] text-green-300/60">
                  {top.rewardCompact} {top.rewardSymbol}
                </div>
              ) : null}
            </div>
          </div>
          {rest.length ? (
            <div className="divide-y divide-ink-700/50 border-t border-ink-700/60">
              {rest.map((b, i) => (
                <div key={b.id} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.03]">
                  <span className="w-4 shrink-0 text-center font-mono text-[12px] font-extrabold text-ink-500">{i + 2}</span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink-200">{b.title}</span>
                  <span className="shrink-0 font-mono text-[12.5px] font-extrabold tabular-nums text-green-300">
                    {rewardText(b.rewardUsd, b.rewardCompact, b.rewardSymbol)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </Panel>
      ) : null}

      {/* Recent payouts */}
      {recentPayouts.length ? (
        <Panel>
          <PanelHead icon={<Coins size={16} />} title="Recent payouts" live />
          <div className="divide-y divide-ink-700/50">
            {recentPayouts.map((p) => {
              const amount = p.amountUsd != null ? formatUsd(p.amountUsd) : `${p.amountCompact} ${p.symbol}`;
              return (
                <RowShell
                  key={p.id}
                  username={p.username}
                  className="group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-green-500/[0.04]"
                >
                  <Avatar src={p.avatarUrl} alt={p.username} size={28} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-white">@{p.username}</span>
                  <span
                    className="shrink-0 font-mono text-[12.5px] font-extrabold tabular-nums text-green-300"
                    style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
                  >
                    +{amount}
                  </span>
                  <span className="shrink-0 opacity-40 transition-opacity group-hover:opacity-100">
                    <UserShareMenu user={{ username: p.username, avatarUrl: p.avatarUrl, context: `+${amount} payout` }} />
                  </span>
                </RowShell>
              );
            })}
          </div>
        </Panel>
      ) : null}

      {/* Top earners */}
      <Panel>
        <PanelHead icon={<Trophy size={16} />} title="Top earners" meta="all-time" />
        {earners.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12.5px] text-ink-500">No rewards redeemed yet. Be the first to bag one.</p>
        ) : (
          <div className="divide-y divide-ink-700/50">
            {earners.map((e) => {
              // Pick the earner's dominant denomination; token-only earners
              // show their meme-coin payout count instead of a bogus "◎ 0".
              const tokenOnly = e.totalSol === 0 && e.totalUsdc === 0 && e.totalTokenBounties > 0;
              // USD-first: SOL earnings state dollars at the live rate
              // ("—" withheld while it's down); token-only earners keep
              // their meme-coin payout count.
              const usesSol = !tokenOnly && (e.totalSol > 0 || e.totalUsdc === 0);
              const glyph = tokenOnly ? "◆" : "$";
              const value = tokenOnly
                ? formatCompactAmount(e.totalTokenBounties)
                : usesSol
                  ? railSolUsd != null
                    ? formatCompactAmount(e.totalSol * railSolUsd)
                    : "—"
                  : formatCompactAmount(e.totalUsdc);
              const medal = e.rank <= 3 ? MEDAL[e.rank - 1] : null;
              return (
                <RowShell
                  key={e.id}
                  username={e.username}
                  className="group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-green-500/[0.04]"
                >
                  <span
                    className="w-5 shrink-0 text-center font-mono text-[12px] font-extrabold tabular-nums"
                    style={medal ? { color: medal, textShadow: `0 0 8px ${medal}66` } : { color: "#6b7681" }}
                  >
                    {e.rank}
                  </span>
                  <Avatar src={e.avatarUrl} alt={e.username} size={30} className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold leading-tight text-white">@{e.username}</span>
                    <span className="block text-[10px] leading-tight text-ink-500">
                      {e.completed} payout{e.completed === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span
                    className="shrink-0 font-mono text-[13px] font-extrabold tabular-nums text-green-300"
                    style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
                  >
                    {glyph} {value}
                  </span>
                  <span className="shrink-0 opacity-40 transition-opacity group-hover:opacity-100">
                    <UserShareMenu
                      user={{ username: e.username, avatarUrl: e.avatarUrl, context: `#${e.rank} top earner · ${glyph} ${value}` }}
                    />
                  </span>
                </RowShell>
              );
            })}
          </div>
        )}
      </Panel>
    </aside>
  );
}
