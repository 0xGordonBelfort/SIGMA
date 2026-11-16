"use client";

// DashboardView — the client view for /dashboard, the creator's management hub.
// Shares the Portfolio / Diamond page grammar: max-w column, header row (icon disc
// + title + right control), KPI tiles, section tabs, active panel.
//
// The launches list is REAL when the server shell resolves the creator's tokens
// (TokenLaunch where createdById = user.id); it falls back to the demo sample
// otherwise, flagged "Preview data". Earnings + Big Red pot are demo until their
// read layers land, and the Big Red controls are captured-intent only (the program
// is not wired to the app yet). No funds move here.
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  BarChart3,
  Coins,
  LayoutDashboard,
  Plus,
  Rocket,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatUsd, formatCompactUsd, formatPct, deltaColor } from "@/lib/portfolio/format";
import type { DashboardData } from "@/lib/dashboard/types";
import type { MembershipDemo } from "@/components/wallet/PanelMembershipTab";
import type { CreatorSubsState } from "@/app/(app)/settings/CreatorSubsCard";
import { DashboardTabs, type DashboardTab } from "./DashboardTabs";
import { ContractFamiliesPanel } from "./ContractFamiliesPanel";
import {
  OverviewPanel,
  TokensPanel,
  MembershipPanel,
  EarningsPanel,
  EngagementPanel,
  GoldPanel,
  FeeSharingPanel,
  ToolsPanel,
  PerTokenPanel,
  BigRedPanel,
  LiquidityPanel,
} from "./DashboardPanels";

export function DashboardView({
  data,
  membershipDemo,
  creatorSubsDemo,
  embedded = false,
}: {
  data: DashboardData;
  /** Mount inside a page that already owns the column and the page title.
   *
   *  /portfolio renders this hub as its "Creator" mode (founder, 2026-10-09),
   *  and two things must NOT come along: the `mx-auto max-w-[1280px]` column
   *  (the host already established one — nesting them re-centres the content
   *  inside its own parent and the two never agree at the edges) and the
   *  `<h1>Creator Dashboard</h1>` + icon disc (the host's own h1 already says
   *  "Dashboard"; a second h1 is both a document-outline bug and a visible
   *  duplicate title).
   *
   *  The "Create token" CTA DOES survive — it is the hub's only primary
   *  action, it is not a title, and dropping it would quietly delete the
   *  shortest path to the launchpad from the merged surface. Embedded, it
   *  sits right-aligned on its own row above the KPI tiles. */
  embedded?: boolean;
  /** Dev previews only — freeze the Membership section on canned data
   *  (the real page lets PanelMembershipTab fetch /api/me/subscriptions). */
  membershipDemo?: MembershipDemo;
  /** Dev previews only — freeze the creator-subs card on canned data. */
  creatorSubsDemo?: CreatorSubsState;
}) {
  const [tab, setTab] = useState<DashboardTab>("overview");
  const [selected, setSelected] = useState<string>(
    () => data.launches[0]?.mint ?? ""
  );

  const liveCount = data.launches.filter((l) => l.phase === "live").length;
  const gradCount = data.launches.filter((l) => l.phase === "graduated").length;
  const combinedMcap = useMemo(
    () => data.launches.reduce((s, l) => s + l.marketCapUsd, 0),
    [data.launches]
  );
  const combinedVol = useMemo(
    () => data.launches.reduce((s, l) => s + l.volume24hUsd, 0),
    [data.launches]
  );
  const mcapChange = useMemo(() => {
    if (combinedMcap === 0) return 0;
    return data.launches.reduce((s, l) => s + l.marketCapUsd * l.change24hPct, 0) / combinedMcap;
  }, [data.launches, combinedMcap]);

  const onManage = (mint: string) => {
    setSelected(mint);
    setTab("bigred");
  };

  const createToken = (
    <Link
      href="/launchpad"
      className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-2xl bg-green-400 px-4 text-[13px] font-bold text-green-950 transition-transform duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97]"
    >
      <Plus size={16} /> Create token
    </Link>
  );

  return (
    // Embedded: NO column of our own. /portfolio has already opened a
    // max-w-[1280px] one and nesting a second re-centres this content inside
    // it. `contents` makes this wrapper vanish from layout entirely so the
    // tiles and tabs below become direct children of the host's column.
    // Ground matches the merged Dashboard and the left nav — see the note in
    // PortfolioView. `-mx-4 px-4` cancels <main>'s px-4 (AppShell.tsx:518).
    // Embedded, the HOST already painted it; painting again would double the
    // padding and stripe the column.
    <div
      className={
        embedded
          ? "contents"
          : "-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4"
      }
    >
      <div className={embedded ? "contents" : "mx-auto max-w-[1280px]"}>
      {/* ── Header row ── Standalone only: embedded, the host owns the <h1>
          and the icon disc, and a second h1 would both duplicate the visible
          title and break the document outline. The CTA survives either way. */}
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          {createToken}
        </div>
      ) : (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center avatar-square bg-green-400/15 text-green-300">
              <LayoutDashboard size={20} />
            </span>
            <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
              Creator Dashboard
            </h1>
          </div>
          {createToken}
        </div>
      )}

      {/* ── KPI tiles ── */}
      <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <KpiTile
          icon={<Rocket size={15} />}
          label="Launches"
          value={String(data.launches.length)}
          sub={`${liveCount} live · ${gradCount} graduated`}
        />
        {/* null = not tracked (no read layer, demo switch off): an em dash,
            never a confident $0. */}
        <KpiTile
          icon={<Coins size={15} />}
          label="Creator earnings"
          value={data.earnings ? formatUsd(data.earnings.total) : "\u2014"}
          valueClass={data.earnings ? "text-green-400" : "text-ink-500"}
          sub={data.earnings ? "super chats + fees" : "not tracked yet"}
          preview={data.earnings != null}
          accent
        />
        <KpiTile
          icon={<BarChart3 size={15} />}
          label="Combined mcap"
          value={formatCompactUsd(combinedMcap)}
          sub={formatPct(mcapChange)}
          subClass={deltaColor(mcapChange)}
        />
        <KpiTile
          icon={<Activity size={15} />}
          label="24h volume"
          value={formatCompactUsd(combinedVol)}
          sub="across tokens"
        />
      </div>

      {/* ── Tabs ── */}
      <div className="mb-3">
        <DashboardTabs value={tab} onChange={setTab} />
      </div>

      {/* ── Active panel ── */}
      {tab === "overview" && (
        <OverviewPanel data={data} onTab={setTab} onManage={onManage} />
      )}
      {tab === "tokens" && <TokensPanel data={data} onManage={onManage} />}
      {tab === "membership" && <MembershipPanel membershipDemo={membershipDemo} />}
      {tab === "gold" && (
        <PerTokenPanel
          data={data}
          selected={selected}
          onSelect={setSelected}
          render={(l) => <GoldPanel launch={l} preview={data.demo} />}
        />
      )}
      {tab === "feesharing" && (
        <PerTokenPanel
          data={data}
          selected={selected}
          onSelect={setSelected}
          render={(l) => <FeeSharingPanel launch={l} preview={data.demo} />}
        />
      )}
      {tab === "engagement" && <EngagementPanel data={data} />}
      {tab === "liquidity" && (
        <PerTokenPanel
          data={data}
          selected={selected}
          onSelect={setSelected}
          render={(l) => <LiquidityPanel launch={l} preview={data.demo} />}
        />
      )}
      {/* ⚠️ NOT THROUGH PerTokenPanel. Big Red owns its own token control now
          (founder: "one Big Red button, not a hundred") — the selector has to
          sit INSIDE the card, beside the button it arms, rather than floating
          above a panel as generic chrome. It also renders for a single launch,
          which PerTokenPanel's `length > 1` gate suppressed. */}
      {tab === "bigred" && (
        <BigRedPanel
          data={data}
          selected={selected}
          onSelect={setSelected}
          preview={data.demo}
        />
      )}
      {tab === "earnings" && (
        <EarningsPanel data={data} creatorSubsDemo={creatorSubsDemo} />
      )}
      {/* The eight contract families. Authored state, nothing fetched —
          see lib/dashboard/contractFamilies.ts for why that is the honest
          shape rather than a stub. */}
      {tab === "contracts" && <ContractFamiliesPanel />}
      {tab === "tools" && <ToolsPanel />}
      </div>
    </div>
  );
}

function KpiTile({
  icon,
  label,
  value,
  valueClass,
  sub,
  subClass,
  preview,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  valueClass?: string;
  sub: string;
  subClass?: string;
  /** Flags a figure that has no real read layer yet (e.g. earnings). */
  preview?: boolean;
  /** The money tile. Takes the green edge so it is not one of four identical
   *  tiles — "the numbers people care about most" (founder, 2026-10-09).
   *  Exactly one tile per row may set this; two accents is no accent. */
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border bg-[#151815] p-3",
        accent ? "border-green-400/25 bg-[#151815]" : "border-[#232723]"
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-ink-500">
        {icon}
        {label}
        {preview ? (
          <span className="ml-auto rounded-full border border-ink-700 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-ink-500">
            Preview
          </span>
        ) : null}
      </div>
      <div className={cn("mt-1.5 text-[22px] font-extrabold tabular-nums", valueClass ?? "text-white")}>
        {value}
      </div>
      <div className={cn("mt-0.5 text-[11px] font-semibold", subClass ?? "text-ink-400")}>
        {sub}
      </div>
    </div>
  );
}
