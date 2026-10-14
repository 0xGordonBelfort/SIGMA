"use client";

// DashboardModeSwitch — the top-level Holdings ⇄ Creator control on the merged
// Dashboard (/portfolio).
//
// WHY A SECOND LEVEL AT ALL. The founder's merge puts both halves on one
// surface: holdings (overview · tokens · diamonds · collectibles · liquidity ·
// activity) and the creator hub (overview · my launches · membership · pools ·
// Big Red · golden hour · earnings · engagement · tools). Flattening those into
// one strip gives fifteen pills, and three of the labels mean DIFFERENT THINGS
// on the two sides:
//
//   Overview   a wallet digest, or a creator digest — and both are the
//              landing tab of their own half.
//   Tokens     coins you HOLD, or coins you LAUNCHED.
//   Liquidity  your LP across every pool, or one token's pool — where the
//              post-graduation figure deliberately excludes the locked
//              graduation float. Two different LP dollar amounts for the same
//              pool under one word is the collision that costs money.
//
// Two of those are renamed on the creator side (→ "My launches", → "Pools"),
// but Overview cannot be: it is the default tab of each half. So the halves
// stay scoped, and this control is the scope.
//
// ⚠️ THIS IS NOT A TABLIST, DELIBERATELY. The strip underneath it already is
// one (PortfolioTabs or DashboardTabs, whichever the mode selects), and nesting
// a tablist inside a tablist announces as two unrelated "sections" controls
// with no containment relationship — there are no `role="tabpanel"` elements
// and no `aria-controls` anywhere in this repo to tie them together. The house
// precedent is LaunchpadPageLayout, which keeps ONE tablist whose children swap
// behind a mode and hangs the mode's own controls OUTSIDE it as siblings. This
// follows that: a labelled group of toggle buttons, each carrying
// `aria-pressed`, and exactly one tablist on the page at any time.
import { Gift, LayoutDashboard, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

export type DashboardMode = "holdings" | "creator" | "rewards";

const MODES: { key: DashboardMode; label: string; icon: typeof Wallet }[] = [
  { key: "holdings", label: "Holdings", icon: Wallet },
  { key: "creator", label: "Creator", icon: LayoutDashboard },
  // The referrals screen, moved in as a tab (founder 2026-10-13): pending
  // rewards and the breakdown by badge, subscription, token, trading and DEX.
  { key: "rewards", label: "Rewards", icon: Gift },
];

export function DashboardModeSwitch({
  value,
  onChange,
  /** Shown on the Creator pill. Suppressed when the creator half is empty, so
   *  a user who has never launched anything does not get a "0" badge — the
   *  half still opens and states that honestly inside. */
  launchCount,
}: {
  value: DashboardMode;
  onChange: (mode: DashboardMode) => void;
  launchCount?: number;
}) {
  return (
    <div
      role="group"
      aria-label="Dashboard section"
      // ⚠️ max-w-full IS LOAD-BEARING. `inline-flex` sizes to its CONTENT, so
      // `overflow-x-auto` never engaged — the strip simply grew past the
      // viewport and scrolled the whole PAGE sideways instead of scrolling
      // itself. Measured on /dashboard-preview at a 684px viewport: a 960px
      // strip, 300px of horizontal page overflow. Constrain the width and the
      // overflow rule finally has something to overflow.
      // ⚠️ LITERAL HEX, NOT ink-* — THE SAME REASON PortfolioPanels' CARD
      // gives: TwoToneTheme repaints the ink scale on (app) routes, but the
      // -preview routes do NOT mount it, so `bg-ink-850` renders #18181b and
      // `bg-ink-700` renders #34343c on exactly the pages this design is
      // reviewed on — cool zinc beside the warm charcoal bubbles. #151815 is
      // the net-worth and rewards bubbles' own fill, matched exactly rather
      // than approximated (founder 2026-10-13); #1e221e is the raised tone
      // TwoToneTheme itself produces for ink-700, so the active pill still
      // reads as lifted.
      className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-[#232723] bg-[#151815] p-1"
    >
      {MODES.map((m) => {
        const active = m.key === value;
        const Icon = m.icon;
        const badge =
          m.key === "creator" && launchCount != null && launchCount > 0
            ? launchCount
            : null;
        return (
          <button
            key={m.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(m.key)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              active
                ? "bg-[#1e221e] text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                : "text-ink-400 hover:bg-[#1e221e] hover:text-white"
            )}
          >
            <Icon size={15} />
            {m.label}
            {badge != null && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums",
                  active ? "bg-green-400/15 text-green-300" : "bg-[#1e221e] text-ink-400"
                )}
              >
                {badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
