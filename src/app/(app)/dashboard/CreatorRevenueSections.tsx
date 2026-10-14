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
// ⚠️ GATING. getCreatorRevenueDemo() returns null unless NEXT_PUBLIC_DEMO_MODE
// is "1", and this component returns null on null. With the flag off /dashboard
// renders exactly what it renders today: no extra section, no invented
// subscriber, no invented dollar. Nothing here ever mixes with real data —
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
// (lib/dashboard/demo pulls only demoMode + fixtures, no prisma, no auth), and
// DEMO_MODE is NEXT_PUBLIC_*, inlined at build time, so the gate still works
// on the client.
//
// COHERENCE. Every name is a canonical persona (PERSONAS + EXTRA_AUDIENCE, the
// same two pools the points leaderboard draws from) and every figure comes from
// lib/portfolio/demoStory, so the referral cut is the real 39% / 20% rule-sheet
// arithmetic and "creator earnings" reads identically on /portfolio.
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Banknote,
  ListChecks,
  Search,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import { BadgeIcon, type UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";
import { formatUsd, formatCompactUsd } from "@/lib/portfolio/format";
import { getCreatorRevenueDemo } from "@/lib/dashboard/demo";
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

/* ══════════════════════════════════════════════════════════════════════
   MANAGE WHITELIST
   ══════════════════════════════════════════════════════════════════════ */

/** The creator's PRIVATE control over a grind whitelist (founder 2026-10-13).
 *
 *  The leaderboard under Communities is the PUBLIC view — who is grinding and
 *  where they rank. This is the other half: the place a creator physically
 *  adds or removes people. Manual picks always beat grind results, which is
 *  the whole reason this surface exists rather than the list being purely
 *  mechanical.
 *
 *  The grind side is unchanged by any of it: holders tag the hashtag on X, the
 *  API is pulled every 24 hours, and the leaderboard fills whatever spots the
 *  creator has not claimed by hand.
 *
 *  ⚠️ NOTHING HERE PERSISTS, AND THERE IS NO WHITELIST MODEL. No table, no
 *  spot allocation, no leaderboard, and no X pull — verified 2026-10-13: there
 *  is no X OAuth anywhere (Privy is `loginMethods: ["email"]`) and no
 *  authorisation button on the profile page. Edits live for the session so the
 *  shape can be reviewed and nothing is claimed to be saved.
 *
 *  The pipeline that would back it is specced in X_AUTHORIZATION_SPEC.md
 *  (2026-10-14): `GrindScore` ordered by score desc, filling whatever spots
 *  `total − curated.length` leaves. X OAuth goes through SUPABASE
 *  (`linkIdentity`, not `signInWithOAuth` — these users already have
 *  accounts), never Privy.
 *
 *  ⚠️ AND IT INHERITS THIS BAND'S DEMO GATE. CreatorRevenueSections returns
 *  null when getCreatorRevenueDemo() does, so with NEXT_PUBLIC_DEMO_MODE off
 *  this block does not render at all. That is right while it is a shape and
 *  wrong the moment it is real: when the whitelist ships it needs its own read
 *  layer and must move out from behind a demo-only parent, or creators in
 *  production will never see it. */
function ManageWhitelist({ launches }: { launches: ManagedLaunch[] }) {
  /* Two kinds of whitelist grind the same way and are managed the same way, so
     they share one panel and a toggle rather than two near-identical blocks
     (founder 2026-10-13). The toggle filters; it changes nothing else. */
  const [scope, setScope] = useState<"collection" | "presale">("presale");
  const [openMint, setOpenMint] = useState<string | null>(null);
  const [curated, setCurated] = useState<Record<string, string[]>>({});
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [results, setResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);

  /* ⚠️ THE FALLBACK IS PER SCOPE, NOT ALL-OR-NOTHING, and it has to be:
     COLLECTIONS ARE NOT IN CreatorLaunchVM AT ALL, so the hosts can only ever
     pass pre-sales. An all-or-nothing fallback therefore left the NFTs tab
     permanently empty the moment a creator had one pre-sale — which is most of
     them — and the tab could not be judged at all.

     Consistent rather than a lie: the band is demo-gated end to end
     (getCreatorRevenueDemo returns null with the flag off and the whole thing
     renders nothing) and its header carries a Preview chip. Real rows always
     win within their own scope; the sample only fills a scope the host has
     nothing for. */
  const real = launches.filter((l) => l.kind === scope);
  const inScope =
    real.length > 0 ? real : DEMO_WHITELISTS.filter((l) => l.kind === scope);
  const rows = [...launches, ...DEMO_WHITELISTS];
  const open = rows.find((l) => l.mint === openMint) ?? null;
  const list = openMint ? curated[openMint] ?? [] : [];

  /* Debounced because the route hits the database on every call. `cancelled`
     drops a stale answer so a slow early reply cannot overwrite a fast one. */
  useEffect(() => {
    if (!adding) return;
    const q = draft.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/search?q=${encodeURIComponent(q)}&limit=8`
        );
        if (cancelled) return;
        const data = (await res.json()) as { users?: SearchUser[] };
        if (!cancelled) setResults(data.users ?? []);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [draft, adding]);

  function addUser(username: string) {
    if (!openMint || list.includes(username)) return;
    setCurated({ ...curated, [openMint]: [...list, username] });
  }
  function remove(h: string) {
    if (!openMint) return;
    setCurated({ ...curated, [openMint]: list.filter((x: string) => x !== h) });
  }
  /** Reorder by one place. Order is the creator's priority, so it has to be
   *  editable — the leaderboard cannot express "this one first". */
  function move(h: string, dir: -1 | 1) {
    if (!openMint) return;
    const i = list.indexOf(h);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    setCurated({ ...curated, [openMint]: next });
  }

  return (
    <section>
      <Header
        icon={<ListChecks size={18} />}
        title="Manage whitelist"
        action={
          open ? (
            <button
              type="button"
              onClick={() => setOpenMint(null)}
              className="text-sm font-semibold text-ink-400 transition-colors hover:text-white"
            >
              ← All
            </button>
          ) : (
            <span className="text-sm font-semibold text-ink-400">
              {inScope.length} managed
            </span>
          )
        }
      />
      {/* ⚠️ THE MIN-HEIGHT IS AN ALIGNMENT, AND IT IS MEASURED, NOT GUESSED.
          The founder wants the Subscribers cue cards (Active subscribers /
          Gross MRR / Net MRR / Annualised) to share a baseline with the
          referral cards opposite them (Referred volume / Under the $15M cap /
          Volume earnings). Measured on /portfolio-preview in Creator mode at
          1680px: the subs cards sat at y=1894 and the referral cards at
          y=2136 — 242px apart. This block absorbs that 242 so the row below it
          starts lower, which is the founder's "the block extends downward to
          fill the space that opens up".

          xl: only. Below the two-column breakpoint there is nothing opposite
          to align with, and the extra height would be dead space.

          ⚠️ IT IS CONTENT-DEPENDENT AND WILL DRIFT. The referral cards sit at
          the BOTTOM of the Referral performance section, so their y is a
          function of how many referred users that list renders — ten on the
          demo fixture. A different count moves them and this number stops
          being right. There is no CSS that aligns two independently-flowing
          columns' inner rows, so a measured constant is the only way to do
          this at all; it is recorded as a constant with its inputs rather
          than passed off as structural. */}
      <div className={cn(CARD, "p-5 xl:min-h-[449px]")}>
        {/* Scope toggle — hidden while a list is open, because the list
            belongs to one launch and switching scope under it would be a
            silent context change. */}
        {!open ? (
          <div className="mb-3 inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#1e221e] p-1">
            {(
              [
                ["presale", "Pre-sales"],
                ["collection", "NFTs"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setScope(k)}
                aria-pressed={scope === k}
                className={cn(
                  "h-8 rounded-lg px-3 text-[12.5px] font-bold transition-colors",
                  scope === k
                    ? "bg-[#151815] text-white"
                    : "text-ink-400 hover:text-white"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {inScope.length === 0 ? (
          <p className="text-[13px] text-ink-400">
            {scope === "presale"
              ? "No pre-sales with a grind whitelist yet."
              : "No collections with a grind whitelist yet."}
          </p>
        ) : !open ? (
          /* The picker: which token or collection are we managing. */
          <div className="space-y-1">
            {inScope.map((l) => {
              const n = (curated[l.mint] ?? []).length;
              return (
                <button
                  key={l.mint}
                  type="button"
                  onClick={() => setOpenMint(l.mint)}
                  className={cn(
                    ROW_HOVER,
                    "flex w-full items-center gap-3 px-2 py-2 text-left"
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-bold text-white">
                      {l.name}
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-400">
                      ${l.symbol} · {l.kind === "collection" ? "Collection" : "Pre-sale"}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-[12px] tabular-nums text-ink-400">
                    {n} curated
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div>
            <div className="mb-3">
              <div className="text-[13.5px] font-bold text-white">
                {open.name}
              </div>
              <div className="text-[11.5px] text-ink-400">
                Curated picks are absolute — they take spots before the
                leaderboard does. Order is priority.
              </div>
            </div>

            {/* ── ADD: SEARCH REAL ACCOUNTS ────────────────────────────
                A bare handle box let a creator add a string that matches
                nobody. GET /api/users/search returns real users ALREADY
                DECORATED with real badges (it runs getBadgesForUsers before
                responding), so each result shows the square-rounded avatar,
                the name and whatever affiliate or verification badges that
                account actually holds — rendered with the app's own BadgeIcon
                rather than a second set of glyphs. */}
            {!adding ? (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="mb-3 inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2b302b] bg-[#1e221e] px-3 text-[12.5px] font-bold text-white transition-colors hover:border-[#3a413a]"
              >
                <UserPlus size={14} /> Add accounts
              </button>
            ) : (
              <div className="mb-3 rounded-xl border border-[#232723] bg-[#1e221e] p-2.5">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search
                      size={14}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
                    />
                    <input
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Search by name or @handle"
                      aria-label="Search accounts to add"
                      className="w-full rounded-lg border border-[#232723] bg-[#151815] py-2 pl-8 pr-3 text-[13px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAdding(false);
                      setDraft("");
                      setResults([]);
                    }}
                    className="shrink-0 rounded-lg px-2 text-[12.5px] font-bold text-ink-400 transition-colors hover:text-white"
                  >
                    Done
                  </button>
                </div>

                <div className="mt-2">
                  {searching ? (
                    <p className="px-1 py-2 text-[12px] text-ink-500">
                      Searching…
                    </p>
                  ) : draft.trim().length === 0 ? (
                    <p className="px-1 py-2 text-[12px] text-ink-500">
                      Type a name or handle.
                    </p>
                  ) : results.length === 0 ? (
                    <p className="px-1 py-2 text-[12px] text-ink-500">
                      Nobody matches &ldquo;{draft.trim()}&rdquo;.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {results.map((u) => {
                        const already = list.includes(u.username);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            disabled={already}
                            onClick={() => addUser(u.username)}
                            className={cn(
                              ROW_HOVER,
                              "flex w-full items-center gap-2.5 px-2 py-1.5 text-left",
                              already && "opacity-50"
                            )}
                          >
                            {/* Square with rounded corners — `.avatar-square`
                                is the app-wide helper, not a bespoke radius. */}
                            {u.avatarUrl ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={u.avatarUrl}
                                alt=""
                                aria-hidden
                                width={28}
                                height={28}
                                className="avatar-square h-7 w-7 shrink-0 bg-[#1e221e] object-cover"
                              />
                            ) : (
                              <span
                                aria-hidden
                                className="avatar-square grid h-7 w-7 shrink-0 place-items-center bg-[#1e221e] text-[11px] font-bold uppercase text-ink-400"
                              >
                                {u.username.slice(0, 1)}
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-1">
                                <span className="truncate text-[13px] font-bold text-white">
                                  {u.displayName || u.username}
                                </span>
                                {/* The account's REAL badges, from the same
                                    resolver the rest of the app uses. */}
                                {u.badges?.map((b, i) => (
                                  <BadgeIcon key={i} badge={b} size={12} />
                                ))}
                              </span>
                              <span className="block truncate text-[11.5px] text-ink-400">
                                @{u.username}
                              </span>
                            </span>
                            <span className="shrink-0 text-[11.5px] font-bold text-ink-400">
                              {already ? "Added" : "Add"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {list.length === 0 ? (
              <p className="text-[12.5px] text-ink-400">
                No curated picks. Every spot fills from the leaderboard.
              </p>
            ) : (
              <div className="space-y-1">
                {list.map((h, i) => (
                  <div
                    key={h}
                    className={cn(ROW_HOVER, "flex items-center gap-2 px-2 py-1.5")}
                  >
                    <span className="w-5 shrink-0 text-[11.5px] tabular-nums text-ink-500">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">
                      @{h}
                    </span>
                    <button
                      type="button"
                      onClick={() => move(h, -1)}
                      disabled={i === 0}
                      aria-label={`Move @${h} up`}
                      className="shrink-0 px-1 text-ink-400 transition-colors hover:text-white disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(h, 1)}
                      disabled={i === list.length - 1}
                      aria-label={`Move @${h} down`}
                      className="shrink-0 px-1 text-ink-400 transition-colors hover:text-white disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(h)}
                      aria-label={`Remove @${h}`}
                      className="shrink-0 px-1 text-ink-400 transition-colors hover:text-rose-300"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <p className="mt-3 border-t border-[#232723] pt-2.5 text-[11.5px] leading-snug text-ink-500">
              Changes aren&rsquo;t saved — there&rsquo;s no whitelist to write
              to yet. The grind side is unaffected either way: holders tag your
              hashtag on X and the leaderboard is pulled every 24 hours.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

/** One row of GET /api/users/search — real users, already decorated with real
 *  badges by the route itself. */
type SearchUser = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
};

/** Shape-only sample so both tabs render with content. Mirrors the demo
 *  launches' tone; never shown when the host passes real ones. */
const DEMO_WHITELISTS: ManagedLaunch[] = [
  { mint: "demo-nebl", name: "Nebula Networks", symbol: "NEBL", kind: "presale" },
  { mint: "demo-pyr", name: "Pyrite Finance", symbol: "PYR", kind: "presale" },
  { mint: "demo-netz", name: "Netizens", symbol: "NTZN", kind: "collection" },
  { mint: "demo-gcc", name: "Green Candle Club", symbol: "GCC", kind: "collection" },
];

export type ManagedLaunch = {
  mint: string;
  name: string;
  symbol: string;
  /** Which grind this list belongs to. Only these two have whitelists — a
   *  fair-launch coin has no spots to allocate. */
  kind: "presale" | "collection";
};

export function CreatorRevenueSections({
  /** The creator's own launches, for the whitelist block. Optional because
   *  both mount sites render this with no props today; absent, the block says
   *  there is nothing to manage rather than inventing rows. */
  launches = [],
}: {
  launches?: ManagedLaunch[];
} = {}) {
  const rev = getCreatorRevenueDemo();
  if (!rev) return null;
  return (
    /* Two-up instead of four full-width bands you scroll past — the single
       biggest answer to "everything is stretched out across the wide screen".

       ⚠️ TWO INDEPENDENT COLUMNS, NOT A GRID, AND THE REASON IS MEASURED.
       This was `xl:grid-cols-2`, and a grid ROW is as tall as its tallest
       item: Referral performance is 1160px against the earnings chart's 423,
       so row 1 was 1160 tall, the chart stretched to fill it, and anything in
       row 2 could not begin until that whole row ended. That left ~737px of
       dead space under the chart — the gap the founder reported, and one no
       change inside the whitelist block could reach, because CSS grid has no
       masonry.

       Each column now stacks on its own, so a short card is followed
       immediately by the next one. `items-start` keeps each column at its
       natural height rather than stretching both to the taller.

       ⚠️ KNOWN AND ACCEPTED: below xl the single-column reading order becomes
       Earnings → Manage whitelist → Subscribers → Referrals → Payouts, where
       it used to interleave the two columns. That is inherent to splitting the
       flow, and the founder accepted the equivalent trade (Payouts moving up)
       when approving this.

       ⚠️ NOT PURSUED, DELIBERATELY: the Subscribers cue cards still do not sit
       on the referral cards' eye line — those sit at the BOTTOM of a 1160px
       section and these near the TOP of their own. Aligning them would mean
       forcing both columns to equal heights, which is a bigger edit than this
       pass warrants. Parked by the founder 2026-10-13. */
    <div className="mx-auto mt-6 flex max-w-[1280px] flex-col gap-3 pt-5 xl:flex-row xl:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <EarningsOverTime rev={rev} />
        {/* Directly below the chart, at the chart's width — which is what the
            column flow now guarantees without any placement class. */}
        <ManageWhitelist launches={launches} />
        <Subscribers rev={rev} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Referrals rev={rev} />
        <Payouts rev={rev} />
      </div>
    </div>
  );
}
