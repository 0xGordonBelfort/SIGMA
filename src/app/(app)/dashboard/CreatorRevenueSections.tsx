"use client";

// Creator revenue band — earnings over time, referral / affiliate performance,
// subscribers and payouts, appended below the Creator Dashboard's tab panel.
//
// WHY IT LIVES HERE AND NOT IN A TAB. None of these four surfaces exist in
// DashboardView's tab set, and none of them has a read layer anywhere in the
// app: there is no earnings-history table, no referral-performance aggregate,
// no subscriber roster endpoint and no payout ledger. They are therefore a
// DEMO_MODE-only band rendered by the page shell — the same pattern
// FounderToolsSection already uses — rather than data threaded through
// DashboardData.
//
// ⚠️ GATING. getCreatorRevenueDemo(demo) returns null unless the viewer's demo
// switch is on (useDemoMode — the build ceiling AND the admin's cookie), and
// this component returns null on null. With the switch off /dashboard renders
// no extra section, no invented subscriber, no invented dollar. Nothing here ever mixes with real data —
// there is no real data to mix with.
//
// ⚠️ THE "use client" ON LINE 1 IS LOAD-BEARING, AND THE GATE ABOVE IS WHY THIS
// WENT UNNOTICED. Referrals() calls useSolUsd() — a "use client" hook with
// useState/useEffect — and this file shipped without a directive, so it
// compiled into the SERVER graph (both importers, /dashboard and
// /dashboard-preview, are server components; importing a "use client" module
// does not move you across the boundary, only the directive does).
//
// That throws, but ONLY when the component actually renders, and the gate four
// lines up means it only renders with the flag ON. So the whole surface was
// green on a flag-off checkout and 500ing on beta, where
// NEXT_PUBLIC_DEMO_MODE=1 — the error lands in (app)/error.tsx, which is a
// group-wide boundary, so the symptom was the amber "Something went wrong"
// card on /dashboard rather than a stack trace. That is a plausible second
// cause of the "the dashboard button does nothing" report that e7dc55b6 read
// as missing founder tools.
//
// Keep the directive. Everything this file imports is client-safe
// (lib/dashboard/demo pulls only fixtures, no prisma, no auth), and the gate
// is useDemoMode(), a client hook — outside the (app) layout's provider (the
// dev previews) it falls back to the build flag.
//
// COHERENCE. Every name is a canonical persona (PERSONAS + EXTRA_AUDIENCE, the
// same two pools the points leaderboard draws from) and every figure comes from
// lib/portfolio/demoStory, so the referral cut is the real 39% / 20% rule-sheet
// arithmetic and "creator earnings" reads identically on /portfolio.
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Banknote,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsd, formatCompactUsd } from "@/lib/portfolio/format";
import { getCreatorRevenueDemo } from "@/lib/dashboard/demo";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { CreatorRevenueVM } from "@/lib/dashboard/types";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
// Read the volume rate, never type it. Both Stat subs below stated "0.15%" as
// literals across the migration that moved the DEX referral leg to 10 bps.
import { REFERRAL_VOLUME_LABEL } from "@/lib/referralProgram";

// The flat-charcoal plate — byte-identical to DockSemiExpanded.tsx:469 and
// src/lib/ui/surface.ts SURFACE, so the Dashboard and the semi-expanded
// trading modals cannot drift. LITERAL HEX on purpose: TwoToneTheme already
// repaints bg-ink-800 to #151815 on (app) routes, but the -preview routes do
// NOT mount it, so an ink token renders #242429 on exactly the pages used to
// review the design. The white/[0.08] hairline this replaces was the pale
// outline sitting ON TOP of an already-charcoal plate.
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";
// Rows FLOAT now: rounded, hover-lit, separated by the gap rather than by a
// rule. The rounding is what makes a divider unnecessary.
const ROW_HOVER =
  "rounded-lg transition-colors duration-150 hover:bg-[#1e221e]";

/** Two-decimal USD for the small recurring figures ($7.02 / $19.80 / $595.20). */
function usd2(n: number): string {
  return (
    "$" +
    n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

function PreviewChip() {
  return (
    <span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
      Preview data
    </span>
  );
}

function Header({
  icon,
  title,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2.5">
      <span className="text-ink-400">{icon}</span>
      <h3 className="text-lg font-bold text-white">{title}</h3>
      <PreviewChip />
      {action ? <span className="ml-auto">{action}</span> : null}
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  valueClass,
}: {
  label: string;
  value: string;
  sub?: string;
  valueClass?: string;
}) {
  return (
    /* Literal hex, same reason as CARD above: ink-900/60 renders a cool
       translucent grey on the preview routes. */
    <div className="rounded-2xl bg-[#151815] p-3.5">
      <div className="truncate text-[11px] text-ink-500">{label}</div>
      <div
        className={cn(
          "mt-1 text-[19px] font-extrabold tabular-nums",
          valueClass ?? "text-white"
        )}
      >
        {value}
      </div>
      {sub ? <div className="mt-0.5 text-[11px] text-ink-500">{sub}</div> : null}
    </div>
  );
}

function Avatar({ url, name }: { url: string | null; name: string }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={url}
        alt=""
        width={28}
        height={28}
        className="avatar-square h-7 w-7 shrink-0 object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden
      className="avatar-square grid h-7 w-7 shrink-0 place-items-center bg-ink-700 text-[11px] font-bold text-white"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/* ── 1. Earnings over time ─────────────────────────────────────────── */

function EarningsOverTime({ rev }: { rev: CreatorRevenueVM }) {
  const max = Math.max(...rev.earningsSeries.map((p) => p.usd), 1);
  return (
    <section>
      <Header
        icon={<TrendingUp size={18} />}
        title="Earnings over time"
        action={
          <span className="text-sm font-semibold text-ink-400">
            {formatUsd(rev.earningsLifetimeUsd)} lifetime
          </span>
        }
      />
      <div className={cn(CARD, "p-5")}>
        {/* Fixed-height track: a percentage bar height only resolves against a
            parent with a DEFINITE height, so the column is pinned to the same
            180px as the row and the bar is capped at 78% of it to leave room for
            the value label above. */}
        <div className="flex items-end gap-3" style={{ height: 180 }}>
          {rev.earningsSeries.map((p, i) => {
            const last = i === rev.earningsSeries.length - 1;
            return (
              <div
                key={p.label}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
              >
                <div className="text-[11px] font-bold tabular-nums text-ink-300">
                  {formatCompactUsd(p.usd)}
                </div>
                <div
                  className={cn(
                    "w-full rounded-t-lg",
                    last ? "bg-green-400" : "bg-green-400/35"
                  )}
                  style={{ height: `${Math.max(5, (p.usd / max) * 78)}%` }}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex gap-3 pt-2">
          {rev.earningsSeries.map((p) => (
            <div
              key={p.label}
              className="min-w-0 flex-1 text-center text-[11px] font-semibold text-ink-500"
            >
              {p.label}
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          <Stat
            label="Last 30 days"
            value={formatUsd(rev.earnings30dUsd)}
            sub="Super Chats + prediction + DEX fees"
            valueClass="text-green-400"
          />
          <Stat
            label="Lifetime"
            value={formatUsd(rev.earningsLifetimeUsd)}
            sub="all six periods above"
          />
          <Stat
            label="Paid out"
            value={formatUsd(rev.payouts.lifetimeUsd)}
            sub="earnings + subs + referrals"
          />
        </div>
      </div>
    </section>
  );
}

/* ── 2. Referral / affiliate performance ───────────────────────────── */

function Referrals({ rev }: { rev: CreatorRevenueVM }) {
  // USD-first: referred-volume figures at the live rate; withheld when down.
  const { price: refSolUsd } = useSolUsd();
  const refUsd = (sol: number, dp = 0): string =>
    refSolUsd != null
      ? `$${(sol * refSolUsd).toLocaleString("en-US", { maximumFractionDigits: dp })}`
      : "—";
  const r = rev.referrals;
  return (
    <section>
      <Header
        icon={<UserPlus size={18} />}
        title="Referral performance"
        action={
          <Link
            href="/referrals"
            className="inline-flex items-center gap-1 text-[13px] font-semibold text-green-400 hover:text-green-300"
          >
            Open referrals <ArrowRight size={14} />
          </Link>
        }
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Stat label="Signups" value={r.signups.toLocaleString()} sub="on your link" />
        <Stat
          label="Active plans"
          value={String(r.activePlans)}
          sub={`${usd2(r.matrixCutUsd)} Matrix · ${usd2(r.founderCutUsd)} Founder`}
        />
        <Stat
          label="Recurring"
          value={usd2(r.monthlyUsd)}
          sub="per month"
          valueClass="text-green-400"
        />
        <Stat
          label="Lifetime"
          value={formatUsd(r.lifetimeUsd)}
          sub="subscription + volume side"
        />
      </div>
      <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
        <div className="grid grid-cols-[1.8fr_1fr_1fr] gap-3 px-4 py-2 text-[10px] uppercase tracking-[0.08em] text-ink-600">
          <span>Referred</span>
          <span className="text-right">Plan</span>
          <span className="text-right">Your cut / mo</span>
        </div>
        {r.users.map((u) => (
          <div
            key={u.username}
            className={cn(
              "grid grid-cols-[1.8fr_1fr_1fr] items-center gap-3 px-4 py-2.5",
              ROW_HOVER
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Avatar url={u.avatarUrl} name={u.displayName} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold text-white">
                  {u.displayName}
                </div>
                <div className="truncate text-[11px] text-ink-500">
                  @{u.username} · joined {u.joinedLabel}
                </div>
              </div>
            </div>
            <div className="text-right">
              {u.plan ? (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-px text-[10px] font-bold",
                    u.plan === "FOUNDER"
                      ? "border border-amber-400/30 text-amber-400"
                      : "border border-green-400/30 text-green-400"
                  )}
                >
                  {u.plan === "FOUNDER" ? "Founder $99" : "Matrix $18"}
                </span>
              ) : (
                <span className="text-[11px] text-ink-600">no plan</span>
              )}
            </div>
            <div
              className={cn(
                "text-right text-[13px] font-bold tabular-nums",
                u.monthlyUsd > 0 ? "text-white" : "text-ink-600"
              )}
            >
              {u.monthlyUsd > 0 ? usd2(u.monthlyUsd) : "—"}
            </div>
          </div>
        ))}
      </div>
      {/* The volume side, stated honestly: the slice is charged per trade and
          only below the $15M market-cap ceiling, so most referred volume on the
          big caps earns nothing. The rate itself is interpolated from
          REFERRAL_VOLUME_LABEL rather than written here — this comment named
          0.15% for a while after the chain had moved to 0.10%, and a figure in
          prose beside a figure in JSX is how the two drift apart. */}
      <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
        <Stat
          label="Referred volume"
          value={refUsd(r.volumeTotalSol)}
          sub="all referred trades"
        />
        <Stat
          label="Under the $15M cap"
          value={refUsd(r.volumeUnderCapSol)}
          sub={`the only slice that pays ${REFERRAL_VOLUME_LABEL}`}
        />
        <Stat
          label="Volume earnings"
          value={refUsd(r.volumeEarnedSol, 2)}
          sub={`${REFERRAL_VOLUME_LABEL} of the slice above`}
          valueClass="text-green-400"
        />
      </div>
    </section>
  );
}

/* ── 3. Subscribers ────────────────────────────────────────────────── */

function Subscribers({ rev }: { rev: CreatorRevenueVM }) {
  const s = rev.subscribers;
  return (
    /* `xl:col-start-1` lived here while the band was a grid, to force this
       card onto a fresh row. The band is two independent columns now, so
       column position is structural and the class would be inert. */
    <section>
      <Header
        icon={<Users size={18} />}
        title="Subscribers"
        action={
          <span className="text-sm font-semibold text-ink-400">
            {s.count.toLocaleString()} active · ${s.priceUsd}/mo
          </span>
        }
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Stat label="Active subscribers" value={s.count.toLocaleString()} sub="paying monthly" />
        <Stat label="Gross MRR" value={usd2(s.grossMonthlyUsd)} sub={`${s.count} × $${s.priceUsd}`} />
        <Stat
          label="Net MRR"
          value={usd2(s.netMonthlyUsd)}
          sub={`you keep ${s.netSharePct}%`}
          valueClass="text-green-400"
        />
        <Stat
          label="Annualised"
          value={formatUsd(s.netMonthlyUsd * 12)}
          sub="net, at today's count"
        />
      </div>
      <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
        <div className="grid grid-cols-[1.8fr_1fr_1fr] gap-3 px-4 py-2 text-[10px] uppercase tracking-[0.08em] text-ink-600">
          <span>Longest-running</span>
          <span className="text-right">Months</span>
          <span className="text-right">Lifetime</span>
        </div>
        {s.top.map((u) => (
          <div
            key={u.username}
            className={cn(
              "grid grid-cols-[1.8fr_1fr_1fr] items-center gap-3 px-4 py-2.5",
              ROW_HOVER
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Avatar url={u.avatarUrl} name={u.displayName} />
              <div className="min-w-0">
                <div className="flex items-center gap-1 truncate text-[13px] font-bold text-white">
                  {u.displayName}
                  <BadgeCheck size={13} className="shrink-0 text-green-400" />
                </div>
                <div className="truncate text-[11px] text-ink-500">@{u.username}</div>
              </div>
            </div>
            <div className="text-right text-[13px] tabular-nums text-ink-300">
              {u.months}
            </div>
            <div className="text-right text-[13px] font-bold tabular-nums text-white">
              {formatUsd(u.lifetimeUsd)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── 4. Payouts ────────────────────────────────────────────────────── */

function Payouts({ rev }: { rev: CreatorRevenueVM }) {
  const p = rev.payouts;
  return (
    <section>
      <Header
        icon={<Banknote size={18} />}
        title="Payouts"
        action={
          <span className="text-sm font-semibold text-ink-400">
            {formatUsd(p.lifetimeUsd)} paid out
          </span>
        }
      />
      <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
        <div className="grid grid-cols-[0.7fr_2fr_1fr_1fr] gap-3 px-4 py-2 text-[10px] uppercase tracking-[0.08em] text-ink-600">
          <span>Date</span>
          <span>Source</span>
          <span className="text-right">Amount</span>
          <span className="text-right">Status</span>
        </div>
        {p.rows.map((row) => (
          <div
            key={row.id}
            className={cn(
              "grid grid-cols-[0.7fr_2fr_1fr_1fr] items-center gap-3 px-4 py-2.5",
              ROW_HOVER
            )}
          >
            <div className="text-[12px] tabular-nums text-ink-400">{row.dateLabel}</div>
            <div className="truncate text-[13px] font-semibold text-white">
              {row.source}
            </div>
            <div className="text-right text-[13px] font-bold tabular-nums text-white">
              {usd2(row.amountUsd)}{" "}
              <span className="text-[10px] font-semibold text-ink-500">{row.asset}</span>
            </div>
            <div className="text-right">
              <span
                className={cn(
                  "rounded-md px-1.5 py-px text-[10px] font-bold",
                  row.status === "Settled"
                    ? "border border-green-400/30 text-green-400"
                    : "border border-amber-400/30 text-amber-400"
                )}
              >
                {row.status}
              </span>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
        Creator payouts settle in USDC straight to your Sigma Wallet — no payout
        schedule and no minimum. Nothing on this page moves funds.
      </p>
    </section>
  );
}

/* ── The band ──────────────────────────────────────────────────────── */

/* The Manage whitelist block that sat here moved out of this band on
   2026-10-17: it is src/components/dashboard/ManagedListsSection.tsx now, a
   real section under the hub with the Pre-launch tab first (founder's
   directive; docs/pre-launch-marketing-2026-10-17.md §3.6). Its measured
   xl:min-h alignment constant and its reading-order note went with it — both
   existed only because the box sat between Earnings and Subscribers. */

export function CreatorRevenueSections() {
  const demo = useDemoMode();
  const rev = getCreatorRevenueDemo(demo);
  if (!rev) return null;
  return (
    /* Two-up instead of four full-width bands you scroll past — the single
       biggest answer to "everything is stretched out across the wide screen".

       ⚠️ TWO INDEPENDENT COLUMNS, NOT A GRID, AND THE REASON IS MEASURED.
       This was `xl:grid-cols-2`, and a grid ROW is as tall as its tallest
       item: Referral performance is 1160px against the earnings chart's 423,
       so row 1 was 1160 tall, the chart stretched to fill it, and anything in
       row 2 could not begin until that whole row ended. That left ~737px of
       dead space under the chart — the gap the founder reported, because CSS
       grid has no masonry.

       Each column now stacks on its own, so a short card is followed
       immediately by the next one. `items-start` keeps each column at its
       natural height rather than stretching both to the taller.

       ⚠️ NOT PURSUED, DELIBERATELY: the Subscribers cue cards still do not sit
       on the referral cards' eye line — those sit at the BOTTOM of a 1160px
       section and these near the TOP of their own. Aligning them would mean
       forcing both columns to equal heights, which is a bigger edit than this
       pass warrants. Parked by the founder 2026-10-13. */
    <div className="mx-auto mt-6 flex max-w-[1280px] flex-col gap-3 pt-5 xl:flex-row xl:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <EarningsOverTime rev={rev} />
        <Subscribers rev={rev} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Referrals rev={rev} />
        <Payouts rev={rev} />
      </div>
    </div>
  );
}
