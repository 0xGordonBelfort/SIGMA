"use client";

// TerminalBottomBar — the thin status/utility strip pinned to the very
// bottom of the Sigma Terminal. It's `fixed`, so it sits in the empty
// padding gap beneath the board and never affects the Q-card layout.
//
// LEFT: a live status chip + six quick-nav icons. Each icon shows a hover
// tooltip and, on click, opens a COMPACT slide-up panel anchored to the
// bottom-left of the content area (with a cushion off the left nav). There
// is NO backdrop — the board behind stays fully visible and interactive:
//   • Watchlist — tokens the user is watching
//   • Wallets   — tracked wallets + KOLs
//   • PnL       — profile header + balance + realized/unrealized + share
//   • Alerts    — price alerts + notifications
//   • Feed      — connect external social feeds (X / TikTok / Instagram…)
//   • News      — curated news feed
// RIGHT: at-a-glance market stats (SOL price, 24h volume, gas, TPS). On the
//        Perps tab the SOL price gives way to four: BTC, ETH, HYPE, SOL.
//
// Everything is presentational for now (mock data — shown only with the
// viewer's demo switch on, honest empty states otherwise; nothing executes a
// trade, posts to the timeline, or connects a real account).

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { createPortal } from "react-dom";
import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Droplets,
  Eye,
  EyeOff,
  Link2,
  MessageCircle,
  Music2,
  Newspaper,
  PictureInPicture2,
  PieChart,
  Loader2,
  Plus,
  Quote,
  Repeat2,
  Search,
  Share2,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { BadgeIcon, type UserBadge } from "@/components/org/BadgeIcon";
import {
  formatFeeTier,
  getPositionsSummary,
  getSigmaPools,
  getSigmaPositions,
  type SigmaPool,
} from "./liquidityMock";
import { useLiquidityWatchlist } from "./liquidityWatchlist";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "./terminalData";
import { useDexRows } from "./useDexRows";
import { type ShareDMPayload, type ShareDMRecipient } from "./useShareDM";
import { stashPendingShare } from "@/lib/pendingShare";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { Avatar } from "@/components/ui/Avatar";
import { useRouter } from "next/navigation";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { usePerpsTicker } from "@/components/nav/perpsTicker";
import {
  createAlert,
  deleteAlert,
  updateAlert,
  useAlerts,
} from "@/components/alerts/useAlerts";
import { formatAlertCondition } from "@/lib/alerts/format";
import { flashItemToast } from "./standardItemActions";
import { parseAlertCondition, resolveAlertSubject } from "./alertDrawerInput";

type DrawerKey = "watchlist" | "wallets" | "pnl" | "alerts" | "feed" | "news";

/** Build the share payload (preview + pre-filled message) for the active PnL
 *  tab — used to send the card into a DM via the existing share pipeline.
 *  `demo` is the viewer's demo switch; null when the tab has no PnL to share
 *  (no positions — the fixtures exist only in demo), so nothing is sent. */
function buildPnlSharePayload(
  tab: "tokens" | "liquidity",
  viewer: TerminalViewer | null | undefined,
  demo: boolean
): ShareDMPayload | null {
  const url =
    typeof window !== "undefined"
      ? `${window.location.origin}/launchpad`
      : "https://sigma.so/launchpad";
  const avatarUrl = viewer?.avatarUrl ?? undefined;
  const name = viewer?.displayName || viewer?.username || "You";
  const username = viewer?.username || "you";
  if (tab === "liquidity") {
    const positions = getSigmaPositions(demo);
    if (positions.length === 0) return null;
    const s = getPositionsSummary(positions);
    const primary = fmtCompactUsd(s.valueUsd);
    const secondary = `${s.weightedApr.toFixed(1)}% avg APR`;
    return {
      title: "My Liquidity PnL",
      subtitle: `${primary} · ${secondary}`,
      avatarUrl,
      emoji: "💧",
      message: `Check out my Liquidity PnL on Sigma 💧 — ${primary} across ${positions.length} pools (${secondary})\n${url}`,
      attachment: {
        type: "pnl_card",
        variant: "liquidity",
        title: "Liquidity PnL",
        primary,
        secondary,
        up: true,
        name,
        username,
        avatarUrl: viewer?.avatarUrl ?? null,
        url,
      },
    };
  }
  const pnl = pnlFixture(demo);
  if (!pnl) return null;
  const up = pnl.total.usd >= 0;
  const primary = `${up ? "+" : ""}$${Math.abs(pnl.total.usd).toLocaleString()}`;
  const secondary = `${up ? "+" : ""}${pnl.total.pct.toFixed(1)}%`;
  return {
    title: "My Sigma PnL",
    subtitle: `${primary} (${secondary})`,
    avatarUrl,
    emoji: "📈",
    message: `Check out my PnL on Sigma 📈 — ${primary} (${secondary})\n${url}`,
    attachment: {
      type: "pnl_card",
      variant: "token",
      title: "Sigma PnL",
      primary,
      secondary,
      up,
      name,
      username,
      avatarUrl: viewer?.avatarUrl ?? null,
      url,
    },
  };
}

/** Signed-in viewer, threaded from the server page for the PnL share card. */
export interface TerminalViewer {
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  walletAddress?: string | null;
  followers: number;
  following: number;
  /** The account's REAL badges (founder gold check + org affiliations like
   *  Delta), resolved server-side via getBadgesForUser — same source as
   *  profile pages and Q cards. Empty when the account has none. */
  badges?: UserBadge[];
}

export function TerminalBottomBar({
  viewer,
  onOpenLiquidity,
}: {
  viewer?: TerminalViewer | null;
  /** Opens the full Liquidity Pools view, optionally on a specific tab. Used
   *  by the Liquidity P&L drawer's "View all positions" CTA. */
  onOpenLiquidity?: (tab?: "positions") => void;
}) {
  // Live SOL price for the right-hand market stat — withheld ("—")
  // while the oracle is down, never the old hardcoded figure.
  const { price: bottomSolUsd } = useSolUsd();
  // On the Perps tab the right-hand end carries four prices, BTC, ETH, HYPE
  // and SOL, from the perps market list itself (founder, 2026-12-06;
  // perpsTicker.ts). Null everywhere else, where the one SOL figure stands.
  const perpsTicks = usePerpsTicker();
  // ── HYDRATION MOUNT GATE (the RelativeTime lesson) ──
  // The server renders "—" (no oracle server-side), but useSolUsd can
  // answer SYNCHRONOUSLY on the client's first render from its module
  // cache — so hydration painted "$100.96" against the server's "—",
  // React threw the recoverable hydration-mismatch error and regenerated
  // the tree client-side (a visible repaint + the dev overlay pill).
  // First client render now matches the server exactly; the price fills
  // in one effect-tick later.
  const [statsMounted, setStatsMounted] = useState(false);
  useEffect(() => setStatsMounted(true), []);
  // The viewer's demo switch: the fixture PnL / watchlist / wallets / news
  // and the hardcoded market stats render only with it on.
  const demo = useDemoMode();
  // Whether each PnL tab has anything to share — with no positions the
  // drawer shows its empty state and offers no Share / Send-to-DM. Sharing
  // reaches other users, so it reads the REAL-only variant (demo = false):
  // the demo card stays viewable but is never sent.
  const hasTokenPnl = pnlFixture(false) !== null;
  const hasLiquidityPnl = useMemo(
    () => getSigmaPositions(false).length > 0,
    []
  );
  // Two layers of "open":
  //   • hovered — a transient PREVIEW shown while the cursor is over an icon
  //     (or over the open drawer). Clears shortly after the cursor leaves.
  //   • pinned  — a LOCKED drawer opened by clicking. Stays open until the
  //     user clicks the X, clicks outside, or clicks the same icon again.
  // The visible drawer is `pinned ?? hovered`.
  // (`useTerminalMode`/`statusGlow` are gone with the "Stable · 75 FPS" pair
  // they lit: the glow was a ternary whose two branches were the same string,
  // and liquidityMode had no other reader in this file.)
  const [hovered, setHovered] = useState<DrawerKey | null>(null);
  const [pinned, setPinned] = useState<DrawerKey | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = pinned ?? hovered;

  // Round 9: the header kit's watchlist square opens this drawer via a
  // window event — the SigmaTopBar lives in a separate tree, so a tiny
  // event bridge beats threading state through the whole layout.
  useEffect(() => {
    const openWatchlist = () => setPinned("watchlist");
    window.addEventListener("sigma:open-watchlist", openWatchlist);
    return () =>
      window.removeEventListener("sigma:open-watchlist", openWatchlist);
  }, []);

  // Clip Studio reaction source (PnL drawers' React action). HOISTED here —
  // the launcher must outlive the drawers: BottomDrawer hard-unmounts its
  // children on close, and its outside-pointerdown / hover-leave close paths
  // fire on the first interaction with the full-screen studio. Living at the
  // bar level, the studio survives the drawer closing beneath it.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  // PnL card: hide the token ticker so a user can share PnL without revealing
  // which token it came from. Lifted here so the header dropdown (in the
  // drawer chrome) and the card (in the body) share one source of truth.
  const [pnlHideTicker, setPnlHideTicker] = useState(false);
  // P&L drawer mode: token P&L (green) vs liquidity P&L (blue). One bottom-bar
  // P&L icon now toggles between the two inside the same drawer.
  const [pnlTab, setPnlTab] = useState<"tokens" | "liquidity">("tokens");

  // Share-into-DM: stash the PnL card, then go STRAIGHT into the DM (the
  // recipient's thread when known, else the inbox). The ConversationThread
  // composer pre-loads the card, ready to send with an optional note.
  const router = useRouter();
  const shareToDM = async (recipient?: ShareDMRecipient) => {
    // A DM is persisted and delivered to another user: never the viewer's
    // demo fixtures (demo = false → nothing to share until a real feed).
    const payload = buildPnlSharePayload(pnlTab, viewer, false);
    if (!payload) return;
    if (payload.attachment) stashPendingShare({ attachment: payload.attachment });
    if (recipient) {
      try {
        const res = await fetch("/api/conversations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId: recipient.id }),
        });
        const data = await res.json();
        const convId: string | undefined = data?.conversation?.id;
        if (res.ok && convId) {
          router.push(`/messages/${convId}`);
          return;
        }
      } catch {
        /* fall through to the inbox */
      }
    }
    router.push("/messages");
  };

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    // Generous delay so the cursor can travel from the icon up into the
    // drawer (which is butted against the bar) without it flickering shut.
    closeTimer.current = setTimeout(() => setHovered(null), 220);
  };
  const onIconEnter = (k: DrawerKey) => {
    cancelClose();
    setHovered(k);
  };
  const onIconClick = (k: DrawerKey) => {
    cancelClose();
    if (pinned === k) {
      // Same icon → close.
      setPinned(null);
      setHovered(null);
    } else {
      setPinned(k);
      setHovered(k);
    }
  };
  const closeAll = () => {
    cancelClose();
    setPinned(null);
    setHovered(null);
  };

  const drawerProps = {
    onClose: closeAll,
    onMouseEnter: cancelClose,
    onMouseLeave: scheduleClose,
  };

  return (
    <>
      <div
        data-terminalbar
        // ── LEFT OFFSET FOLLOWS THE RAIL, NOT A LITERAL ────────────────
        // The wide rail is 288px times `--perps-rail-k`, which LeftSidebar
        // sets only while it shows the Perps page's left column on a page
        // drawn smaller (features/perps/pageScale.ts), and is 1 otherwise.
        // `left-72` (288px) is only right while LeftSidebar is WIDE. At
        // ≤1440 it collapses to w-[76px] and stamps `sigma-nav-collapsed`
        // on itself (LeftSidebar.tsx:378) — AppShell's <main> is a flex
        // sibling with no fixed padding, so content starts at 76px and a
        // hard 288px left the bar floating with ~212px of bare page beside
        // it at the 1440×790 target. The rail is frozen, so we read its
        // own state class off <body> with :has() instead of duplicating
        // the breakpoint. Pinning the rail open at ≤1440 drops the class
        // and the 288px offset comes straight back.
        className="hidden lg:flex fixed bottom-0 left-[calc(18rem*var(--perps-rail-k,1))] [body:has(.sigma-nav-collapsed)_&]:left-[76px] right-0 z-30 h-[calc(1.5rem*var(--perps-k,1))] items-center justify-between gap-[calc(1rem*var(--perps-k,1))] border-t border-white/[0.06] bg-ink-900/95 px-[calc(0.625rem*var(--perps-k,1))] text-[11px] text-ink-400 backdrop-blur-md select-none"
      >
        {/* LEFT — quick navigation.
            The "● Stable · 75 FPS" pair that used to open this row is GONE
            (2026-08-12): both were literal JSX. Nothing sampled a frame time
            and nothing measured a connection — permanently-visible chrome
            asserting two metrics the app never took. There is no rAF sampler
            here to replace them with, so they are deleted rather than faked. */}
        {/* Both clusters are drawn at the Perps page's factor while that tab
            is mounted (features/perps/pageScale.ts: `--perps-k`, 1 without
            it), and so are the bar's own 24px, its padding and its gap (the
            calc()s on the bar): the Perps pane is fitted to whatever height
            the bar has (PerpsFitPane measures it). */}
        <div className="flex min-w-0 items-center gap-0.5 [zoom:var(--perps-k,1)]">
          <BarButton icon={<Star size={13} />} label="Watchlist" active={active === "watchlist"} onEnter={() => onIconEnter("watchlist")} onLeave={scheduleClose} onClick={() => onIconClick("watchlist")} />
          <BarButton icon={<Wallet size={13} />} label="Wallets" active={active === "wallets"} onEnter={() => onIconEnter("wallets")} onLeave={scheduleClose} onClick={() => onIconClick("wallets")} />
          <BarButton icon={<BarChart3 size={13} />} label="PnL" active={active === "pnl"} onEnter={() => onIconEnter("pnl")} onLeave={scheduleClose} onClick={() => onIconClick("pnl")} />
          <BarButton icon={<Bell size={13} />} label="Alerts" active={active === "alerts"} onEnter={() => onIconEnter("alerts")} onLeave={scheduleClose} onClick={() => onIconClick("alerts")} />
          <BarButton icon={<Activity size={13} />} label="Feed" active={active === "feed"} onEnter={() => onIconEnter("feed")} onLeave={scheduleClose} onClick={() => onIconClick("feed")} />
          <BarButton icon={<Newspaper size={13} />} label="News" active={active === "news"} onEnter={() => onIconEnter("news")} onLeave={scheduleClose} onClick={() => onIconClick("news")} />
        </div>

        {/* RIGHT — market stats */}
        <div className="flex shrink-0 items-center gap-3 tabular-nums [zoom:var(--perps-k,1)]">
          {perpsTicks ? (
            perpsTicks.map((t) => (
              <BottomStat
                key={t.coin}
                label={t.coin}
                value={
                  t.markPx != null && Number.isFinite(t.markPx)
                    ? `$${t.markPx.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : "—"
                }
                tone="green"
              />
            ))
          ) : (
            <BottomStat
              label="SOL"
              value={
                statsMounted && bottomSolUsd != null
                  ? `$${bottomSolUsd.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`
                  : "—"
              }
              tone="green"
            />
          )}
          <span className="h-3 w-px bg-white/10" />
          {/* "24h Vol" and "TPS" are hardcoded literals with no source behind
              them — demo furniture, shown only with the viewer's demo switch
              on; otherwise the slots are hidden rather than faked. */}
          {demo && <BottomStat label="24h Vol" value="$619.2M" />}
          {/* The "Gas 0.002" stat is gone. It was a hardcoded native figure
              with no unit and no dollar value — a raw SOL amount presented as
              a headline stat, which the USD rule forbids outright. There is no
              USD equivalent to put here either: it was never computed from
              anything, so replacing it with a converted figure would just be
              inventing a different number. */}
          {demo && (
            <>
              <span className="hidden h-3 w-px bg-white/10 xl:block" />
              <span className="hidden xl:inline">
                <BottomStat label="TPS" value="1,803" />
              </span>
            </>
          )}
        </div>
      </div>

      {/* ── Drawers ──────────────────────────────────────────────── */}
      <BottomDrawer open={active === "watchlist"} icon={<Star size={14} />} title="Watchlist" {...drawerProps}>
        <WatchlistDrawer />
      </BottomDrawer>
      <BottomDrawer open={active === "wallets"} icon={<Wallet size={14} />} title="Wallets" {...drawerProps}>
        <WalletsDrawer />
      </BottomDrawer>
      <BottomDrawer
        open={active === "pnl"}
        icon={pnlTab === "liquidity" ? <Droplets size={14} /> : <BarChart3 size={14} />}
        title="PnL"
        accent={pnlTab === "liquidity" ? "blue" : "default"}
        // FIXED height so the panel never jumps when toggling Token ↔ Liquidity.
        heightClass="h-[440px] max-h-[80vh]"
        headerAction={
          pnlTab === "tokens" ? (
            hasTokenPnl ? (
              <PnlHeaderControls
                hideTicker={pnlHideTicker}
                onToggleHideTicker={() => setPnlHideTicker((v) => !v)}
                onSendDM={shareToDM}
              />
            ) : null
          ) : hasLiquidityPnl ? (
            <ShareMenu accent="blue" kind="liquidity" onSendDM={shareToDM} />
          ) : null
        }
        {...drawerProps}
      >
        <PnlModeToggle tab={pnlTab} onTab={setPnlTab} />
        <div className="min-h-0 flex-1">
          {pnlTab === "tokens" ? (
            <PnlDrawer
              viewer={viewer}
              hideTicker={pnlHideTicker}
              onReact={setReactSource}
            />
          ) : (
            <LiquidityPnlDrawer
              viewer={viewer}
              onOpenPositions={() => {
                closeAll();
                onOpenLiquidity?.("positions");
              }}
              onReact={setReactSource}
            />
          )}
        </div>
      </BottomDrawer>
      <BottomDrawer open={active === "alerts"} icon={<Bell size={14} />} title="Alerts" {...drawerProps}>
        <AlertsDrawer />
      </BottomDrawer>
      <BottomDrawer open={active === "feed"} icon={<Activity size={14} />} title="Social Feeds" {...drawerProps}>
        <FeedDrawer />
      </BottomDrawer>
      <BottomDrawer open={active === "news"} icon={<Newspaper size={14} />} title="News" {...drawerProps}>
        <NewsDrawer />
      </BottomDrawer>

      {/* Clip Studio in reaction mode (PnL React) — mounted at the bar
          level so it survives the drawer's close/unmount cycle. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </>
  );
}

/* ── Bar building blocks ─────────────────────────────────────────── */

function BarButton({
  icon,
  label,
  active,
  onEnter,
  onLeave,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onEnter: () => void;
  onLeave: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={onClick}
      aria-label={label}
      aria-expanded={active}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 transition-colors",
        active
          ? "bg-green-500/15 text-green-300"
          : "text-green-400 hover:bg-green-500/10 hover:text-green-300"
      )}
    >
      {icon}
      {/* The label gives way under `xl`, except while the Perps page is
          drawn smaller (`data-perps-scaled` on the root): the bar is then
          the design's own, shrunk, labels included. */}
      <span className="hidden xl:inline [:root[data-perps-scaled]_&]:inline">{label}</span>
    </button>
  );
}

function BottomStat({ label, value, tone }: { label: string; value: string; tone?: "green" }) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="text-[9.5px] font-bold uppercase tracking-wide text-ink-500">{label}</span>
      <span className={cn("font-bold", tone === "green" ? "text-green-300" : "text-ink-200")}>{value}</span>
    </span>
  );
}

/* ── Compact slide-up panel ──────────────────────────────────────────
 * A small floating card anchored to the bottom-left of the content area
 * (cushion off the left nav, sitting just above the status bar). NO
 * backdrop — the board behind stays fully visible/usable. Closes on
 * outside-click or Escape. */
function BottomDrawer({
  open,
  onClose,
  onMouseEnter,
  onMouseLeave,
  icon,
  title,
  headerAction,
  accent = "default",
  heightClass = "max-h-[52vh]",
  children,
}: {
  open: boolean;
  onClose: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  icon: ReactNode;
  title: string;
  /** Optional control rendered to the LEFT of the close button. */
  headerAction?: ReactNode;
  /** Header icon-tile tone. "blue" for the Liquidity P&L drawer so it reads as
   *  Liquidity mode even when the rest of the terminal is still green. */
  accent?: "default" | "blue";
  /** Panel sizing. Default is content-sized (≤52vh). Pass a FIXED height (e.g.
   *  "h-[440px] max-h-[80vh]") for drawers that must not resize as their inner
   *  content/tab changes — like the PnL drawer's Token ↔ Liquidity toggle. */
  heightClass?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 200);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      // Ignore clicks inside the panel AND on the bottom bar itself (so the
      // bar icons keep their own toggle behaviour).
      if (
        panelRef.current &&
        !panelRef.current.contains(t) &&
        !t.closest?.("[data-terminalbar]")
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    const id = setTimeout(() => document.addEventListener("pointerdown", onPointer), 0);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(id);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-label={title}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        // Compact floating card (~380px wide, ≤52vh tall) pinned to the
        // bottom-left with a cushion off the w-72 (288px) nav. `bottom-6`
        // (= the 24px status bar height) butts it flush against the bar with
        // NO gap; the bottom corners are squared so the join is seamless.
        // 19.5rem = 288 + a 24px cushion; the collapsed rail is 76px, so the
        // same cushion there is 100px (6.25rem). Same :has() hook as the bar.
        "fixed bottom-6 left-[calc(18rem*var(--perps-rail-k,1)+1.5rem)] [body:has(.sigma-nav-collapsed)_&]:left-[6.25rem] z-[200] flex w-[380px] flex-col overflow-hidden rounded-t-2xl border border-b-0 border-white/10 bg-ink-900/95 shadow-[0_-2px_70px_-12px_rgba(0,0,0,0.92)] backdrop-blur-xl transition-all duration-200 ease-out",
        heightClass,
        shown ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"
      )}
    >
      {/* Header */}
      <div className="relative z-20 flex items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-md ring-1 ring-inset",
              accent === "blue"
                ? "bg-green-500/15 text-green-300 ring-green-400/30"
                : "bg-green-500/15 text-green-300 ring-green-400/30"
            )}
          >
            {icon}
          </span>
          <span className="truncate text-[13px] font-extrabold text-white">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {headerAction}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {/* Scrollable body — flex column so a fixed-height drawer's content can
          fill the panel (and bottom-anchor its actions) without the box jumping. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 py-3">{children}</div>
    </div>,
    document.body
  );
}

/* (The old "RepostMenu" ⋮ — Repost to timeline / Share / Remove / Stop
 * tracking — was purely presentational: every item only closed the menu.
 * Destructive-looking no-ops are worse than no menu, so it's removed
 * until the actions are actually wired. MenuItem below stays — the PnL
 * drawers' Post/Quote/React menus use it with real handlers.) */

function MenuItem({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] font-semibold text-ink-200 transition hover:bg-white/[0.06] hover:text-white"
    >
      <span className="shrink-0 text-ink-400">{icon}</span>
      {label}
    </button>
  );
}

/* ── Shared primitives ───────────────────────────────────────────── */

function EmojiAvatar({ emoji, size = 8 }: { emoji: string; size?: 7 | 8 }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg bg-ink-800 ring-1 ring-inset ring-white/10",
        size === 8 ? "h-8 w-8 text-[16px]" : "h-7 w-7 text-[14px]"
      )}
    >
      {emoji}
    </span>
  );
}

function LetterAvatar({ seed }: { seed: string }) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const h1 = h % 360;
  const h2 = (h1 + 48) % 360;
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[12px] font-black text-white ring-1 ring-inset ring-white/15"
      style={{ background: `linear-gradient(135deg, hsl(${h1} 70% 42%), hsl(${h2} 72% 26%))` }}
    >
      {(seed[0] ?? "?").toUpperCase()}
    </span>
  );
}

function Delta({ pct }: { pct: number }) {
  const up = pct >= 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[11.5px] font-bold tabular-nums", up ? "text-green-400" : "text-rose-400")}>
      {up ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
      {up ? "+" : ""}
      {pct.toFixed(1)}%
    </span>
  );
}

/* ── Watchlist ───────────────────────────────────────────────────── */

const WATCHLIST = [
  { emoji: "🐿️", ticker: "PNUT", name: "Peanut", mc: "$4.2M", change: 12.4 },
  { emoji: "😺", ticker: "POPCAT", name: "Popcat", mc: "$890K", change: -3.1 },
  { emoji: "💪", ticker: "GIGA", name: "Gigachad", mc: "$2.1M", change: 28.7 },
  { emoji: "🐸", ticker: "GRUMPY", name: "Grumpy", mc: "$312K", change: 6.0 },
  { emoji: "🧇", ticker: "WAFFLES", name: "Waffles", mc: "$77K", change: -11.4 },
];

function WatchlistDrawer() {
  const [tab, setTab] = useState<"tokens" | "pools">("tokens");
  return (
    <div className="space-y-2.5">
      {/* Tokens / Liquidity Pools toggle */}
      <div className="inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5 text-[11px] font-bold">
        <WatchlistTab label="Tokens" active={tab === "tokens"} onClick={() => setTab("tokens")} />
        <WatchlistTab label="Liquidity Pools" active={tab === "pools"} onClick={() => setTab("pools")} />
      </div>
      {tab === "tokens" ? <TokensWatchlist /> : <PoolsWatchlist />}
    </div>
  );
}

function WatchlistTab({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-md px-2.5 py-1 transition",
        active ? "bg-white/10 text-white" : "text-ink-400 hover:text-white"
      )}
    >
      {label}
    </button>
  );
}

/** The fields a watchlist row actually renders. Deliberately narrower than
 *  TerminalEntry: a REAL mint resolves through GET /api/launchpad/[mint],
 *  which carries none of the board metrics — running it through
 *  terminalEntryFromLaunch would hash-seed fabricated insider/sniper/holder
 *  numbers onto a real token just to satisfy the wider type. */
interface WatchlistToken {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  marketCapUsd: number;
  change24h: number;
}

function toWatchlistToken(launch: TerminalEntry["launch"]): WatchlistToken {
  return {
    mint: launch.mint,
    ticker: launch.ticker,
    name: launch.name,
    emoji: launch.emoji,
    marketCapUsd: launch.marketCapUsd,
    change24h: launch.change24h,
  };
}

/** Same base58 guard /api/launchpad/[mint] applies to its path param —
 *  checked here so a tampered localStorage entry never costs a request. */
const WATCHLIST_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Resolved real (DB-backed) mints, module-scoped so reopening the drawer —
 *  or mounting a second watchlist surface — repaints instantly instead of
 *  refetching. A cached `null` is a DEFINITIVE miss (400/404): the launch
 *  does not exist, so we stop asking. Transient failures are left uncached. */
const REAL_MINT_CACHE = new Map<string, WatchlistToken | null>();

/** How many unknown mints one resolve pass looks up. Favorites are capped at
 *  500, and a cold drawer would otherwise fire that many requests at once;
 *  each finished pass caches its results, so the next pass drains the rest. */
const WATCHLIST_LOOKUPS_PER_PASS = 25;

/** The fields we read off GET /api/launchpad/[mint]. Structural on purpose so
 *  this client component never imports the Prisma-typed serializer (same
 *  convention as TokenLinkField). */
interface ApiWatchlistLaunch {
  mint?: unknown;
  ticker?: unknown;
  name?: unknown;
  emoji?: unknown;
  marketCapUsd?: unknown;
  change24h?: unknown;
}

function finiteNum(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

async function fetchWatchlistToken(mint: string): Promise<WatchlistToken | null> {
  const cached = REAL_MINT_CACHE.get(mint);
  if (cached !== undefined) return cached;
  if (!WATCHLIST_MINT_RE.test(mint)) {
    REAL_MINT_CACHE.set(mint, null);
    return null;
  }
  try {
    const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      // 400/404 are final answers about this mint; a 5xx is not — leaving it
      // uncached lets the next open retry rather than hiding the token forever.
      if (res.status === 400 || res.status === 404) REAL_MINT_CACHE.set(mint, null);
      return null;
    }
    const data = (await res.json().catch(() => null)) as
      | { launch?: ApiWatchlistLaunch }
      | null;
    const raw = data?.launch;
    const resolvedMint = typeof raw?.mint === "string" ? raw.mint : null;
    if (!raw || !resolvedMint) {
      REAL_MINT_CACHE.set(mint, null);
      return null;
    }
    const token: WatchlistToken = {
      mint: resolvedMint,
      ticker: typeof raw.ticker === "string" ? raw.ticker : resolvedMint.slice(0, 4),
      name: typeof raw.name === "string" ? raw.name : resolvedMint.slice(0, 4),
      emoji: typeof raw.emoji === "string" && raw.emoji ? raw.emoji : "🪙",
      marketCapUsd: finiteNum(raw.marketCapUsd),
      change24h: finiteNum(raw.change24h),
    };
    REAL_MINT_CACHE.set(mint, token);
    return token;
  } catch {
    return null; // network blip — uncached, so the next open retries
  }
}

/** Starred tokens — reads the SAME useLocalFavorites store (mint-keyed,
 *  localStorage `sigma:dex-favorites`) the DEX table's star column, the
 *  board rows' "Add to Watchlist" and the carousel cards' ★ chip write
 *  to, so starring anywhere shows up here live.
 *
 *  Resolution order is fixtures-then-API: the board pool + DEX screener
 *  universe answer synchronously, and anything they don't know is a REAL
 *  TokenLaunch mint (board rows star `launch.mint` straight from the DB), so
 *  it goes to GET /api/launchpad/[mint]. Do NOT drop back to
 *  "fixtures or nothing" — that silently vanished every real token a user
 *  starred, with no error and no empty-state explanation.
 *
 *  The old demo rows remain only as the nothing-starred-yet placeholder. */
function TokensWatchlist() {
  const favorites = useLocalFavorites();
  // The DEX screener's universe (the Dex Boost rail's source). Real market
  // rows now rather than a deterministic 50, so the lookup rebuilds when the
  // shared store refreshes instead of being built once.
  const { rows: dexRows } = useDexRows();
  const demo = useDemoMode();
  const dexByMint = useMemo(() => {
    const m = new Map<string, TerminalEntry>();
    for (const r of dexRows) {
      m.set(r.launch.mint, terminalEntryFromLaunch(r.launch, demo, r.bucket));
    }
    return m;
  }, [dexRows, demo]);
  const [realByMint, setRealByMint] = useState<Map<string, WatchlistToken | null>>(
    () => new Map(REAL_MINT_CACHE)
  );
  const [resolving, setResolving] = useState(false);

  const { tokens: starredTokens, pending } = useMemo(() => {
    const tokens: WatchlistToken[] = [];
    const pending: string[] = [];
    for (const mint of favorites.mints) {
      // A fixture mint (starred while the demo switch was on) renders only
      // with the switch on; otherwise it is skipped — never shown, never
      // sent to the API.
      const fixture = getTerminalEntryByMint(mint);
      if (fixture && !demo) continue;
      const entry = fixture ?? dexByMint.get(mint) ?? null;
      if (entry) {
        tokens.push(toWatchlistToken(entry.launch));
        continue;
      }
      const real = realByMint.get(mint);
      // undefined = never looked up → queue it. null = looked up and the
      // launch genuinely doesn't exist → nothing to render for it.
      if (real) tokens.push(real);
      else if (real === undefined) pending.push(mint);
    }
    return { tokens, pending };
  }, [favorites.mints, dexByMint, realByMint, demo]);

  // Join into a stable key so the effect re-runs on the mint SET, not on the
  // fresh array identity every render.
  const pendingKey = pending.slice(0, WATCHLIST_LOOKUPS_PER_PASS).join(",");
  useEffect(() => {
    if (!pendingKey) return;
    let cancelled = false;
    setResolving(true);
    void (async () => {
      const found = new Map<string, WatchlistToken | null>();
      for (const mint of pendingKey.split(",")) {
        found.set(mint, await fetchWatchlistToken(mint));
      }
      // A cancelled pass still populated REAL_MINT_CACHE above, so a remount
      // picks the results up without re-requesting.
      if (cancelled) return;
      setRealByMint((prev) => {
        const next = new Map(prev);
        for (const [mint, token] of found) next.set(mint, token);
        return next;
      });
      setResolving(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingKey]);

  if (starredTokens.length > 0) {
    return (
      <div className="space-y-1" data-testid="tokens-watchlist-real">
        {starredTokens.map((t) => (
          <div key={t.mint} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 transition hover:border-white/12 hover:bg-white/[0.05]">
            <EmojiAvatar emoji={t.emoji} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <span className="truncate text-[13px] font-extrabold text-white">{t.name}</span>
                <span className="shrink-0 text-[10px] font-bold text-ink-400">${t.ticker}</span>
              </div>
              <div className="text-[10px] text-ink-500">MC {fmtCompactUsd(t.marketCapUsd)}</div>
            </div>
            <Delta pct={t.change24h} />
            <button
              type="button"
              onClick={() => favorites.toggle(t.mint)}
              aria-label="Remove from watchlist"
              title="Remove from watchlist"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-yellow-300 transition hover:bg-white/10"
            >
              <Star size={13} fill="currentColor" />
            </button>
          </div>
        ))}
      </div>
    );
  }

  // Starred mints exist but none has resolved yet — say so rather than
  // claiming the watchlist is empty while the lookups are still in flight.
  if (resolving || pending.length > 0) {
    return (
      <div className="px-2 py-6 text-center text-[11px] text-ink-500">
        Loading your watchlist…
      </div>
    );
  }

  // Nothing starred. The hardcoded WATCHLIST below is a mockup fixture —
  // the viewer's demo switch only; a real user with an empty watchlist gets
  // told so rather than shown four tokens they never starred.
  if (!demo) {
    return (
      <div className="px-2 py-6 text-center text-[11px] text-ink-500">
        Nothing on your watchlist yet — tap ★ on any token to add it.
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {WATCHLIST.map((t) => (
        <div key={t.ticker} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 transition hover:border-white/12 hover:bg-white/[0.05]">
          <EmojiAvatar emoji={t.emoji} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="truncate text-[13px] font-extrabold text-white">{t.name}</span>
              <span className="shrink-0 text-[10px] font-bold text-ink-400">${t.ticker}</span>
            </div>
            <div className="text-[10px] text-ink-500">MC {t.mc}</div>
          </div>
          <Delta pct={t.change} />
        </div>
      ))}
    </div>
  );
}

/** Starred Liquidity pools — synced with the ☆ toggle in the Liquidity table. */
function PoolsWatchlist() {
  const { starred, toggle } = useLiquidityWatchlist();
  const demo = useDemoMode();
  const pools = useMemo(() => {
    const order = new Map(starred.map((id, i) => [id, i] as const));
    return getSigmaPools(demo)
      .filter((p) => order.has(p.id))
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }, [starred, demo]);

  if (pools.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 px-3 py-8 text-center">
        <Droplets className="mx-auto mb-2 text-green-400/70" size={20} />
        <div className="text-[12px] font-bold text-ink-300">No pools starred yet</div>
        <div className="mt-1 text-[11px] text-ink-500">
          Tap the ☆ on a pool in the Liquidity table to add it here.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {pools.map((p) => (
        <div key={p.id} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 transition hover:border-green-400/25 hover:bg-white/[0.05]">
          <PoolMiniAvatar pool={p} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="truncate text-[13px] font-extrabold text-white">
                {p.ticker}-{p.quote}
              </span>
              <span className="shrink-0 rounded border border-green-400/40 bg-green-500/10 px-1 py-px text-[8.5px] font-bold text-green-300">
                {formatFeeTier(p.feeBps)}
              </span>
            </div>
            <div className="text-[10px] text-ink-500">TVL {fmtCompactUsd(p.tvlUsd)}</div>
          </div>
          <span className="shrink-0 text-[12px] font-extrabold tabular-nums text-green-300">
            {p.apr.toFixed(0)}%
          </span>
          <button
            type="button"
            onClick={() => toggle(p.id)}
            aria-label="Remove from watchlist"
            title="Remove from watchlist"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-green-300 transition hover:bg-white/10"
          >
            <Star size={13} fill="currentColor" />
          </button>
        </div>
      ))}
    </div>
  );
}

function PoolMiniAvatar({ pool }: { pool: SigmaPool }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-800 text-[16px] ring-1 ring-inset ring-white/10">
      {pool.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={pool.imageUrl} alt="" aria-hidden loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ) : (
        <span aria-hidden>{pool.emoji}</span>
      )}
    </span>
  );
}

function fmtCompactUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/* ── Wallets ─────────────────────────────────────────────────────── */

const WALLETS = [
  { name: "Cupsey", handle: "cupsey", addr: "7xKX…9fWa", pnl: 412.5, kol: true },
  { name: "Euris", handle: "euris", addr: "3pQm…1zRt", pnl: 188.2, kol: true },
  { name: "Smart money", handle: "wallet9a", addr: "9aLp…4kWf", pnl: -22.4, kol: false },
  { name: "Frank", handle: "frankdegods", addr: "Hb2x…7nQd", pnl: 91.0, kol: true },
];

function WalletsDrawer() {
  // WALLETS is invented: made-up KOL names, truncated addresses and PnL
  // figures, presented as tracked smart money. The viewer's demo switch only.
  const demo = useDemoMode();
  if (!demo) {
    return (
      <div className="px-2 py-6 text-center text-[11px] text-ink-500">
        Wallet tracking isn&apos;t live yet.
      </div>
    );
  }
  return (
    <div className="space-y-1">
      {WALLETS.map((w) => (
        <div key={w.addr} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2">
          <LetterAvatar seed={w.handle} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="truncate text-[13px] font-extrabold text-white">{w.name}</span>
              {w.kol && (
                <span className="shrink-0 rounded bg-green-500/15 px-1 py-px text-[8px] font-bold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/30">
                  KOL
                </span>
              )}
            </div>
            <div className="font-mono text-[10px] text-ink-500">{w.addr}</div>
          </div>
          <span className={cn("text-[12px] font-extrabold tabular-nums", w.pnl >= 0 ? "text-green-400" : "text-rose-400")}>
            {w.pnl >= 0 ? "+" : ""}
            {w.pnl}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ── PnL ─────────────────────────────────────────────────────────── */

// Per-token + total PnL. Selecting a chip re-prices the share card.
// INVENTED figures. These render as the signed-in user's own realised PnL
// and feed a share card that can be posted / DM'd under their identity, so a
// user could broadcast a +34.1 SOL result they never made. The viewer's demo
// switch only — otherwise the drawer shows its empty state (and offers no
// Share / Post / DM) until a real positions feed is wired.
// USD-first (founder 2026-08-23): the demo PnL fixture is DOLLARS.
interface PnlFigure {
  usd: number;
  pct: number;
}
interface PnlPosition extends PnlFigure {
  emoji: string;
  ticker: string;
}
interface PnlFixture {
  total: PnlFigure;
  positions: PnlPosition[];
}

/** The fixture PnL, read per render from the viewer's switch (never frozen
 *  at import). null = no PnL to show → the empty state. */
function pnlFixture(demo: boolean): PnlFixture | null {
  if (!demo) return null;
  return {
    total: { usd: 5230, pct: 18.4 },
    positions: [
      { emoji: "🐿️", ticker: "PNUT", usd: 3440, pct: 41.2 },
      { emoji: "💪", ticker: "GIGA", usd: 1810, pct: 28.0 },
      { emoji: "😺", ticker: "POPCAT", usd: -630, pct: -9.3 },
    ],
  };
}

function shortAddr(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** Circular Share button for the drawer header — opens a native-style share
 *  sheet (recent DMs + search + a draggable row of share options). `accent`
 *  matches the active PnL theme, `kind` tailors the share copy. */
function ShareMenu({
  accent = "green",
  kind,
  onSendDM,
}: {
  accent?: "green" | "blue";
  kind: "token" | "liquidity";
  onSendDM: (recipient?: ShareDMRecipient) => void;
}) {
  const [open, setOpen] = useState(false);
  const tone =
    accent === "blue"
      ? "bg-green-500/15 text-green-300 hover:bg-green-500/25"
      : "bg-green-500/15 text-green-300 hover:bg-green-500/25";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Share PnL"
        title="Share PnL"
        className={cn(
          "inline-flex h-6 w-6 items-center justify-center rounded-full transition",
          tone
        )}
      >
        <Share2 size={13} />
      </button>
      <ShareSheet
        open={open}
        onClose={() => setOpen(false)}
        kind={kind}
        onSendDM={onSendDM}
      />
    </>
  );
}

/** Native-style share sheet rendered in a portal: dim backdrop, search,
 *  recent-DMs list, and a horizontally drag-scrollable row of share options. */
function ShareSheet({
  open,
  onClose,
  kind,
  onSendDM,
}: {
  open: boolean;
  onClose: () => void;
  kind: "token" | "liquidity";
  /** Opens the real Send-via-DM composer (pre-loaded with the PnL card),
   *  optionally targeted at a recipient. */
  onSendDM: (recipient?: ShareDMRecipient) => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [recents, setRecents] = useState<ShareDMRecipient[]>([]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ down: false, startX: 0, scrollLeft: 0, moved: false });

  // Real "recent people" = the other participant of each recent conversation.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/conversations");
        if (!res.ok) return;
        const data = await res.json();
        const seen = new Set<string>();
        const people: ShareDMRecipient[] = (data.conversations ?? [])
          .map((c: { other?: ShareDMRecipient | null }) => c.other)
          .filter((o: ShareDMRecipient | null | undefined): o is ShareDMRecipient => !!o)
          .filter((o: ShareDMRecipient) => (seen.has(o.id) ? false : (seen.add(o.id), true)))
          .slice(0, 10);
        if (!cancelled) setRecents(people);
      } catch {
        /* not signed in / offline — leave recents empty */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setQuery("");
      const r = requestAnimationFrame(() =>
        requestAnimationFrame(() => setShown(true))
      );
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 200);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const shareText =
    kind === "liquidity"
      ? "Check out my Liquidity PnL on Sigma 💧"
      : "Check out my PnL on Sigma 📈";
  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/launchpad`
      : "https://sigma.so/launchpad";

  const openExternal = (url: string) => {
    if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
    onClose();
  };
  const nativeShare = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: "Sigma PnL", text: shareText, url: shareUrl });
      }
    } catch {
      /* dismissed / unsupported */
    }
    onClose();
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${shareText} ${shareUrl}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  const shareToX = () =>
    openExternal(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`
    );
  // Web platforms can't pre-load arbitrary media, so copy the link first
  // (so it's ready to paste) and open the destination.
  const shareTo = (url: string) => {
    void copyLink();
    openExternal(url);
  };
  const openMessages = () => {
    onClose();
    onSendDM();
  };

  const options: {
    key: string;
    label: string;
    icon: ReactNode;
    bgClass?: string;
    bgStyle?: React.CSSProperties;
    onClick: () => void;
  }[] = [
    {
      key: "copy",
      label: copied ? "Copied!" : "Copy Link",
      icon: copied ? <Check size={20} /> : <Link2 size={20} />,
      bgClass: "bg-ink-700 text-white",
      onClick: copyLink,
    },
    {
      key: "messages",
      label: "Messages",
      icon: <MessageCircle size={22} className="fill-white" />,
      bgClass: "bg-green-500 text-white",
      onClick: openMessages,
    },
    {
      key: "x",
      label: "Post to X",
      icon: <span className="text-[18px] font-black leading-none">𝕏</span>,
      bgClass: "bg-black text-white",
      onClick: shareToX,
    },
    {
      key: "tiktok",
      label: "TikTok",
      icon: <Music2 size={20} />,
      bgClass: "bg-ink-700 text-white",
      onClick: () => shareTo("https://www.tiktok.com/upload"),
    },
    {
      key: "instagram",
      label: "Instagram",
      icon: <Plus size={22} />,
      bgStyle: {
        background: "linear-gradient(45deg, #f9ce34 0%, #ee2a7b 45%, #6228d7 100%)",
        color: "#fff",
      },
      onClick: () => shareTo("https://www.instagram.com"),
    },
    {
      key: "via",
      label: "Share via…",
      icon: <Upload size={20} />,
      bgClass: "bg-ink-700 text-white",
      onClick: nativeShare,
    },
  ];

  const q = query.trim().toLowerCase();
  const filteredRecents = q
    ? recents.filter(
        (r) =>
          (r.displayName ?? "").toLowerCase().includes(q) ||
          r.username.toLowerCase().includes(q)
      )
    : recents;

  // Desktop click-drag horizontal scroll for the options row.
  const onPointerDown = (e: React.PointerEvent) => {
    const el = scrollerRef.current;
    if (!el) return;
    drag.current = { down: true, startX: e.clientX, scrollLeft: el.scrollLeft, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const el = scrollerRef.current;
    if (!el || !drag.current.down) return;
    const dx = e.clientX - drag.current.startX;
    if (Math.abs(dx) > 3) drag.current.moved = true;
    el.scrollLeft = drag.current.scrollLeft - dx;
  };
  const endDrag = () => {
    drag.current.down = false;
  };
  const nudge = (dir: 1 | -1) =>
    scrollerRef.current?.scrollBy({ left: dir * 180, behavior: "smooth" });

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[300]">
      {/* Transparent click-catcher — closes on outside click, no dim/blur so
          the rest of the screen is untouched. */}
      <div onClick={onClose} className="absolute inset-0" />
      {/* Sheet — slides up from the bottom-left (over the PnL drawer area) */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Share"
        className={cn(
          // EXACT same frame as the PnL drawer (w-380, h-440, bottom-6,
          // rounded-t-2xl) so opening Share never resizes the drawer — only the
          // inner content swaps. The Recent list scrolls within the fixed box.
          // Solid background, NO backdrop-blur (the rest of the screen stays clear).
          // Left offset tracks the rail exactly like the drawer above.
          "fixed bottom-6 left-[calc(18rem*var(--perps-rail-k,1)+1.5rem)] [body:has(.sigma-nav-collapsed)_&]:left-[6.25rem] flex h-[440px] max-h-[80vh] w-[380px] flex-col overflow-hidden rounded-t-2xl border border-b-0 border-white/10 bg-ink-900 shadow-[0_-2px_70px_-12px_rgba(0,0,0,0.92)] transition-all duration-200 ease-out",
          shown ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"
        )}
      >
        {/* Grab handle */}
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/15" />

        {/* Search */}
        <div className="shrink-0 px-4 pt-3">
          <div className="flex h-11 items-center gap-2 rounded-2xl bg-white/[0.06] px-4 transition-colors focus-within:bg-white/[0.09]">
            <Search size={16} className="shrink-0 text-ink-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              aria-label="Search people"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-white placeholder:text-ink-400 focus:outline-none"
            />
          </div>
        </div>

        {/* Recent people — click to open the DM with the PnL card pre-loaded. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <div className="px-2 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-ink-500">
            Recent
          </div>
          {filteredRecents.length === 0 ? (
            <div className="px-2 py-8 text-center text-[12px] text-ink-500">
              {recents.length === 0
                ? "No recent chats yet — tap Messages below to start one."
                : `No people match “${query}”.`}
            </div>
          ) : (
            filteredRecents.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  onClose();
                  onSendDM(r);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-white/[0.05]"
              >
                <Avatar
                  src={r.avatarUrl}
                  alt={r.username}
                  size={44}
                  className="!rounded-xl shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-[14px] font-extrabold text-white">
                      {r.displayName ?? r.username}
                    </span>
                  </div>
                  <div className="truncate text-[12px] text-ink-400">@{r.username}</div>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Bottom options carousel — arrows are flex siblings (NOT overlays)
            so they never cover the share buttons. */}
        <div className="flex shrink-0 items-center gap-1 border-t border-white/[0.06] py-3 pl-1 pr-1">
          <button
            type="button"
            onClick={() => nudge(-1)}
            aria-label="Scroll left"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white lg:inline-flex"
          >
            <ChevronLeft size={18} />
          </button>
          <div
            ref={scrollerRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerLeave={endDrag}
            className="flex min-w-0 flex-1 cursor-grab gap-3 overflow-x-auto px-1.5 select-none active:cursor-grabbing [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {options.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => {
                  if (drag.current.moved) return; // ignore click that ended a drag
                  o.onClick();
                }}
                className="flex w-[56px] shrink-0 flex-col items-center gap-1.5"
              >
                <span
                  className={cn(
                    "flex h-12 w-12 items-center justify-center rounded-2xl transition active:scale-95",
                    o.bgClass
                  )}
                  style={o.bgStyle}
                >
                  {o.icon}
                </span>
                <span className="w-full truncate text-center text-[10.5px] font-semibold text-ink-300">
                  {o.label}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => nudge(1)}
            aria-label="Scroll right"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white lg:inline-flex"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Tokens (green) / Liquidity (blue) toggle pinned to the top of the P&L
 *  drawer body — one P&L button, two views. */
function PnlModeToggle({
  tab,
  onTab,
}: {
  tab: "tokens" | "liquidity";
  onTab: (t: "tokens" | "liquidity") => void;
}) {
  return (
    <div className="mb-3 inline-flex self-start rounded-lg border border-white/10 bg-white/[0.03] p-0.5 text-[11px] font-bold">
      <button
        type="button"
        onClick={() => onTab("tokens")}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition",
          tab === "tokens"
            ? "bg-green-500/20 text-green-300"
            : "text-ink-400 hover:text-white"
        )}
      >
        <BarChart3 size={12} /> Tokens
      </button>
      <button
        type="button"
        onClick={() => onTab("liquidity")}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition",
          tab === "liquidity"
            ? "bg-green-500/20 text-green-300"
            : "text-ink-400 hover:text-white"
        )}
      >
        <Droplets size={12} /> Liquidity
      </button>
    </div>
  );
}

/** Header controls for the PnL drawer: an options dropdown (currently a
 *  "Hide Ticker" toggle, so a user can share PnL without revealing the
 *  token) + the circular Share button, to the LEFT of the X. */
function PnlHeaderControls({
  hideTicker,
  onToggleHideTicker,
  onSendDM,
}: {
  hideTicker: boolean;
  onToggleHideTicker: () => void;
  onSendDM: (recipient?: ShareDMRecipient) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);
  return (
    <div className="flex items-center gap-1.5">
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Card options"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <ChevronDown size={14} />
        </button>
        {open && (
          <div className="absolute right-0 top-full z-30 mt-1.5 w-40 rounded-lg border border-white/10 bg-ink-800 p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)]">
            <MenuItem
              icon={hideTicker ? <Eye size={13} /> : <EyeOff size={13} />}
              label={hideTicker ? "Show Ticker" : "Hide Ticker"}
              onClick={() => {
                onToggleHideTicker();
                setOpen(false);
              }}
            />
          </div>
        )}
      </div>
      <ShareMenu kind="token" onSendDM={onSendDM} />
    </div>
  );
}

function PnlDrawer({
  viewer,
  hideTicker,
  onReact,
}: {
  viewer?: TerminalViewer | null;
  hideTicker?: boolean;
  /** Hands the React subject UP to TerminalBottomBar's launcher — the
   *  drawer unmounts on close, so the studio can't live down here. */
  onReact: (source: ReactionSourceClip) => void;
}) {
  // Presentational. Save / Post are safe stubs (posting to For You would
  // require explicit confirmation + a real pipeline). Profile data is the
  // REAL signed-in viewer, threaded from the server page.
  const [saved, setSaved] = useState(false);
  const [posted, setPosted] = useState<null | "repost" | "quote">(null);
  const [postMenu, setPostMenu] = useState(false);
  // Which PnL the card shows: null = total portfolio, else a position index.
  const [sel, setSel] = useState<number | null>(null);
  const postRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!postMenu) return;
    const onPointer = (e: PointerEvent) => {
      if (postRef.current && !postRef.current.contains(e.target as Node)) setPostMenu(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [postMenu]);

  const name = viewer?.displayName || viewer?.username || "You";
  const wallet = viewer?.walletAddress
    ? shortAddr(viewer.walletAddress)
    : viewer?.username
      ? `@${viewer.username}`
      : "@you";
  const avatarUrl = viewer?.avatarUrl ?? null;
  const initial = (name[0] ?? "?").toUpperCase();
  const following = viewer?.following ?? 0;
  const followers = viewer?.followers ?? 0;
  // The account's REAL badges (gold check, Delta, etc.) — dynamic per account.
  const badges = viewer?.badges ?? [];

  const demo = useDemoMode();
  const pnl = pnlFixture(demo);
  if (!pnl) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 px-3 py-8 text-center">
        <BarChart3 className="mx-auto mb-2 text-green-400/70" size={20} />
        <div className="text-[12px] font-bold text-ink-300">No positions yet</div>
        <div className="mt-1 text-[11px] text-ink-500">
          Your token PnL shows here once you hold a position.
        </div>
      </div>
    );
  }
  const positions = pnl.positions;
  const cur = sel === null ? pnl.total : positions[sel];
  const up = cur.usd >= 0;

  return (
    <div className="flex h-full flex-col gap-3">
      {/* ── PnL share card — the hero of the drawer ──────────────── */}
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-ink-950 p-3.5">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(120% 95% at 82% 8%, rgba(74,222,128,0.20), rgba(74,222,128,0.04) 45%, transparent 65%)",
          }}
        />
        <div className="relative">
          {/* Top: avatar + identity (left) · PnL amount + % (right). */}
          <div className="flex items-start gap-3">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt=""
                aria-hidden
                // 57px + high-quality scaling to keep it crisp.
                className="h-[57px] w-[57px] shrink-0 rounded-xl object-cover ring-1 ring-inset ring-white/15"
                style={{ imageRendering: "auto" }}
              />
            ) : (
              <span
                className="flex h-[57px] w-[57px] shrink-0 items-center justify-center rounded-xl text-[23px] font-black text-white ring-1 ring-inset ring-white/15"
                style={{ background: "linear-gradient(135deg, hsl(150 65% 45%), hsl(150 60% 28%))" }}
                aria-hidden
              >
                {initial}
              </span>
            )}
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-center gap-1">
                <span className="truncate text-[16px] font-black leading-tight text-white">{name}</span>
                {/* Real, per-account badges — sized up so the Delta (org)
                    tile is clearly readable. The gold check is a scalloped
                    shield that reads ~2px smaller than a solid tile at the
                    same box, so bump it so the two appear the SAME height. */}
                {badges.map((b, i) => (
                  <BadgeIcon
                    key={`${b.kind ?? "ORG"}:${b.orgSlug}:${i}`}
                    badge={b}
                    size={b.goldCheck && !b.badgeUrl ? 20 : 18}
                  />
                ))}
              </div>
              <div className="truncate font-mono text-[11px] text-ink-400">{wallet}</div>
            </div>
            {/* Prominent PnL — significantly larger. */}
            <div className="shrink-0 text-right">
              <div
                className={cn(
                  "text-[28px] font-black leading-none tabular-nums",
                  up ? "text-green-400" : "text-rose-400"
                )}
                style={up ? { textShadow: "0 0 24px rgba(74,222,128,0.5)" } : undefined}
              >
                {up ? "+" : ""}${Math.abs(cur.usd).toLocaleString()}
              </div>
              <div className={cn("mt-1 text-[16px] font-extrabold", up ? "text-green-400" : "text-rose-400")}>
                {up ? "+" : ""}
                {cur.pct.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Following / Followers — below the profile picture. */}
          <div className="mt-3 flex items-center gap-4 text-[12px] text-ink-400">
            <span>
              <span className="font-extrabold text-white">{following.toLocaleString()}</span> Following
            </span>
            <span>
              <span className="font-extrabold text-white">{followers.toLocaleString()}</span> Followers
            </span>
          </div>

          {/* Footer — Sigma logo (left, the framed brand mark in green) +
              the current token ticker (right). */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SigmaMark size={22} stroke="#4ade80" glyphFill="#4ade80" title="Sigma" />
              <span className="text-[15px] font-black text-green-400">Sigma</span>
            </div>
            {!hideTicker && (
              <span className="text-[17px] font-black tabular-nums text-white">
                {sel === null ? "Portfolio" : `$${positions[sel].ticker}`}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ── Open Positions — dropdown that re-prices the card ────── */}
      <OpenPositionsDropdown pnl={pnl} sel={sel} onSelect={setSel} />

      {/* ── Save + Post to Timeline (anchored to the drawer bottom) ── */}
      <div className="mt-auto grid grid-cols-2 gap-2">
        <ActionButton
          icon={saved ? <Check size={14} /> : <Download size={14} />}
          label={saved ? "Saved" : "Save"}
          onClick={() => setSaved(true)}
        />
        <div ref={postRef} className="relative">
          <button
            type="button"
            onClick={() => setPostMenu((o) => !o)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-500 px-2 py-2 text-[12px] font-bold text-black transition hover:bg-green-400 active:scale-[0.98]"
          >
            {posted ? (
              <>
                <Check size={14} /> {posted === "quote" ? "Quoted" : "Posted"}
              </>
            ) : (
              <>
                <Repeat2 size={14} /> Post PnL
              </>
            )}
          </button>
          {postMenu && (
            <div className="absolute bottom-full left-0 right-0 z-10 mb-1.5 rounded-lg border border-white/10 bg-ink-800 p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)]">
              <MenuItem
                icon={<Quote size={13} />}
                label="Quote Post"
                onClick={() => {
                  setPosted("quote");
                  setPostMenu(false);
                }}
              />
              <MenuItem
                icon={<Repeat2 size={13} />}
                label="Repost"
                onClick={() => {
                  setPosted("repost");
                  setPostMenu(false);
                }}
              />
              {/* React publishes a reaction other users see, so it only
                  ever carries REAL figures: with the switch on the card is
                  the fixture PnL and the item hides. */}
              {!demo && (
                <MenuItem
                  icon={<PictureInPicture2 size={13} />}
                  label="React"
                  onClick={() => {
                    setPostMenu(false);
                    onReact(
                      makeReactionSource({
                        id: sel === null ? "terminal-pnl-portfolio" : `terminal-pnl-${positions[sel].ticker}`,
                        title: sel === null ? "My Sigma PnL" : `My $${positions[sel].ticker} PnL`,
                        postText: `My ${sel === null ? "Portfolio" : `$${positions[sel].ticker}`} PnL on Sigma 📈 — ${up ? "+" : ""}$${Math.abs(cur.usd).toLocaleString()} (${up ? "+" : ""}${cur.pct.toFixed(1)}%)`,
                        author: {
                          username: viewer?.username ?? "you",
                          displayName: name,
                          avatarUrl,
                        },
                      })
                    );
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}

/** "Open Positions" dropdown — selecting an option re-prices the PnL card.
 *  Opens UPWARD (over the card) so it's never clipped by the drawer's
 *  scroll area. */
function OpenPositionsDropdown({
  pnl,
  sel,
  onSelect,
}: {
  pnl: PnlFixture;
  sel: number | null;
  onSelect: (s: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const currentLabel = sel === null ? "Portfolio" : `$${pnl.positions[sel].ticker}`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 transition hover:border-white/20 hover:bg-white/[0.06]"
      >
        <span className="flex min-w-0 items-center gap-2 text-[12px] font-extrabold text-white">
          <PieChart size={14} className="shrink-0 text-green-300" />
          View all positions
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] font-bold text-ink-400">{currentLabel}</span>
          <ChevronDown size={14} className={cn("text-ink-400 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <div
          role="listbox"
          className="absolute bottom-full left-0 right-0 z-10 mb-1.5 max-h-56 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-ink-800 p-1.5 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)]"
        >
          <PositionOption
            active={sel === null}
            emoji="📊"
            label="Portfolio (Total)"
            usd={pnl.total.usd}
            pct={pnl.total.pct}
            onClick={() => {
              onSelect(null);
              setOpen(false);
            }}
          />
          {pnl.positions.map((p, i) => (
            <PositionOption
              key={p.ticker}
              active={sel === i}
              emoji={p.emoji}
              label={`$${p.ticker}`}
              usd={p.usd}
              pct={p.pct}
              onClick={() => {
                onSelect(i);
                setOpen(false);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Bubble-style position row — matches the Liquidity "View Positions" panel
 *  (bordered card + emoji avatar + amount/%). Selecting one re-prices the
 *  Token PnL card; the active row is highlighted green. */
function PositionOption({
  active,
  emoji,
  label,
  usd,
  pct,
  onClick,
}: {
  active: boolean;
  emoji: string;
  label: string;
  usd: number;
  pct: number;
  onClick: () => void;
}) {
  const up = pct >= 0;
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition",
        active
          ? "border-green-400/45 bg-green-500/10"
          : "border-white/[0.05] bg-white/[0.02] hover:border-white/12 hover:bg-white/[0.05]"
      )}
    >
      <EmojiAvatar emoji={emoji} size={7} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-extrabold text-white">{label}</div>
        <div className="text-[10px] tabular-nums text-ink-500">
          {up ? "+" : ""}${Math.abs(usd).toLocaleString()}
        </div>
      </div>
      <span
        className={cn(
          "shrink-0 text-[12.5px] font-bold tabular-nums",
          up ? "text-green-400" : "text-rose-400"
        )}
      >
        {up ? "+" : ""}
        {pct.toFixed(1)}%
      </span>
    </button>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-green-500 px-2 py-2 text-[12px] font-bold text-black transition hover:bg-green-400 active:scale-[0.98]"
    >
      {icon}
      {label}
    </button>
  );
}

/* ── Liquidity P&L ───────────────────────────────────────────────── */

/** Blue-themed sibling of the PnL drawer for the user's Liquidity positions.
 *  Hero share card (Total Value + Fees Earned + Avg APR), a "View all
 *  positions" CTA that opens the full My Positions view, and Save / Post-to-
 *  timeline. Presentational — Save/Post are safe stubs. */
function LiquidityPnlDrawer({
  viewer,
  onOpenPositions,
  onReact,
}: {
  viewer?: TerminalViewer | null;
  onOpenPositions: () => void;
  /** Hands the React subject UP to TerminalBottomBar's launcher — the
   *  drawer unmounts on close, so the studio can't live down here. */
  onReact: (source: ReactionSourceClip) => void;
}) {
  const [saved, setSaved] = useState(false);
  const [posted, setPosted] = useState<null | "repost" | "quote">(null);
  const [postMenu, setPostMenu] = useState(false);
  // Positions stay COLLAPSED by default (keeps the drawer compact). The "View
  // Positions" button slides up a panel listing them — mirrors the Token side.
  const [posOpen, setPosOpen] = useState(false);
  // Which position the card shows: null = portfolio total, else an index.
  const [lsel, setLsel] = useState<number | null>(null);
  const postRef = useRef<HTMLDivElement>(null);
  const posRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!postMenu) return;
    const onPointer = (e: PointerEvent) => {
      if (postRef.current && !postRef.current.contains(e.target as Node)) setPostMenu(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [postMenu]);

  useEffect(() => {
    if (!posOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (posRef.current && !posRef.current.contains(e.target as Node)) setPosOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [posOpen]);

  const demo = useDemoMode();
  const positions = useMemo(() => getSigmaPositions(demo), [demo]);
  const summary = useMemo(() => getPositionsSummary(positions), [positions]);

  const name = viewer?.displayName || viewer?.username || "You";
  const wallet = viewer?.walletAddress
    ? shortAddr(viewer.walletAddress)
    : viewer?.username
      ? `@${viewer.username}`
      : "@you";
  const avatarUrl = viewer?.avatarUrl ?? null;
  const initial = (name[0] ?? "?").toUpperCase();
  const following = viewer?.following ?? 0;
  const followers = viewer?.followers ?? 0;
  const badges = viewer?.badges ?? [];

  // No positions (the fixture positions exist only in demo): an empty state,
  // not a shareable "$0" card.
  if (positions.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 px-3 py-8 text-center">
        <Droplets className="mx-auto mb-2 text-green-400/70" size={20} />
        <div className="text-[12px] font-bold text-ink-300">No liquidity positions yet</div>
        <div className="mt-1 text-[11px] text-ink-500">
          Add liquidity to a pool and your position shows here.
        </div>
      </div>
    );
  }

  // Active context: portfolio total (lsel === null) or a specific position.
  const posSel = lsel === null ? null : positions[lsel] ?? null;
  const cardValue =
    posSel === null ? summary.valueUsd : posSel.myValueUsd;
  const footerLabel =
    posSel === null ? "Liquidity" : `${posSel.pool.ticker}-${posSel.pool.quote}`;

  return (
    <div className="flex h-full flex-col gap-3">
      {/* ── Liquidity PnL share card (blue) — portfolio OR one position ── */}
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-ink-950 p-3.5">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(120% 95% at 82% 8%, rgba(74,222,128,0.22), rgba(74,222,128,0.05) 45%, transparent 65%)",
          }}
        />
        <div className="relative">
          <div className="flex items-start gap-3">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt=""
                aria-hidden
                className="h-[57px] w-[57px] shrink-0 rounded-xl object-cover ring-1 ring-inset ring-white/15"
                style={{ imageRendering: "auto" }}
              />
            ) : (
              <span
                className="flex h-[57px] w-[57px] shrink-0 items-center justify-center rounded-xl text-[23px] font-black text-white ring-1 ring-inset ring-white/15"
                style={{ background: "linear-gradient(135deg, hsl(199 89% 52%), hsl(206 90% 35%))" }}
                aria-hidden
              >
                {initial}
              </span>
            )}
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-center gap-1">
                <span className="truncate text-[16px] font-black leading-tight text-white">{name}</span>
                {badges.map((b, i) => (
                  <BadgeIcon
                    key={`${b.kind ?? "ORG"}:${b.orgSlug}:${i}`}
                    badge={b}
                    size={b.goldCheck && !b.badgeUrl ? 20 : 18}
                  />
                ))}
              </div>
              <div className="truncate font-mono text-[11px] text-ink-400">{wallet}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
                {posSel === null ? "Total Value" : "Position Value"}
              </div>
              <div
                className="text-[26px] font-black leading-none tabular-nums text-green-300"
                style={{ textShadow: "0 0 24px rgba(74,222,128,0.5)" }}
              >
                {fmtCompactUsd(cardValue)}
              </div>
            </div>
          </div>

          {/* Same three-bubble layout in both modes — only the labels/values
              inside change (portfolio totals vs the selected position). */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            {posSel === null ? (
              <>
                <PnlStat accent="blue" label="Fees Earned" value={fmtCompactUsd(summary.feesEarnedUsd)} />
                <PnlStat accent="blue" label="Avg APR" value={`${summary.weightedApr.toFixed(1)}%`} />
                <PnlStat accent="blue" label="Positions" value={String(positions.length)} />
              </>
            ) : (
              <>
                <PnlStat accent="blue" label="Fees Earned" value={fmtCompactUsd(posSel.feesEarnedUsd)} />
                <PnlStat accent="blue" label="APR" value={`${posSel.apr.toFixed(1)}%`} />
                <PnlStat accent="blue" label="Pool Share" value={`${posSel.sharePct.toFixed(2)}%`} />
              </>
            )}
          </div>

          {/* Following / Followers — only meaningful for the portfolio view. */}
          {posSel === null && (
            <div className="mt-3 flex items-center gap-4 text-[12px] text-ink-400">
              <span>
                <span className="font-extrabold text-white">{following.toLocaleString()}</span> Following
              </span>
              <span>
                <span className="font-extrabold text-white">{followers.toLocaleString()}</span> Followers
              </span>
            </div>
          )}

          {/* Footer — blue Sigma mark + context label (Liquidity or the pair) */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SigmaMark size={22} stroke="#4ade80" glyphFill="#4ade80" title="Sigma" />
              <span className="text-[15px] font-black text-green-300">Sigma</span>
            </div>
            <span className="text-[15px] font-black tabular-nums text-white">{footerLabel}</span>
          </div>
        </div>
      </div>

      {/* View Positions — collapsed by default; slides up a panel. Selecting a
          row re-prices the card above (mirrors the Token side). */}
      <div ref={posRef} className="relative">
        <button
          type="button"
          onClick={() => setPosOpen((o) => !o)}
          aria-haspopup="listbox"
          aria-expanded={posOpen}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 transition hover:border-green-400/30 hover:bg-white/[0.06]"
        >
          <span className="flex items-center gap-2 text-[12px] font-extrabold text-white">
            <PieChart size={14} className="text-green-300" /> View Positions
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-ink-400">
              {posSel === null ? `${positions.length}` : `${posSel.pool.ticker}-${posSel.pool.quote}`}
            </span>
            <ChevronDown
              size={14}
              className={cn("text-ink-400 transition-transform", posOpen && "rotate-180")}
            />
          </span>
        </button>
        {posOpen && (
          <div
            role="listbox"
            className="absolute bottom-full left-0 right-0 z-10 mb-1.5 max-h-60 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-ink-800 p-1.5 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)]"
          >
            {positions.length === 0 ? (
              <div className="px-2 py-6 text-center text-[11px] text-ink-500">
                No liquidity positions yet.
              </div>
            ) : (
              <>
                {/* Portfolio total — back to the overview card. */}
                <button
                  type="button"
                  role="option"
                  aria-selected={lsel === null}
                  onClick={() => {
                    setLsel(null);
                    setPosOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition",
                    lsel === null
                      ? "border-green-400/45 bg-green-500/10"
                      : "border-white/[0.05] bg-white/[0.02] hover:border-white/12 hover:bg-white/[0.05]"
                  )}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-500/15 text-[15px] ring-1 ring-inset ring-green-400/25">
                    📊
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-extrabold text-white">Portfolio (Total)</div>
                    <div className="text-[10px] text-ink-500">{positions.length} positions</div>
                  </div>
                  <span className="shrink-0 text-[12.5px] font-bold tabular-nums text-green-300">
                    {fmtCompactUsd(summary.valueUsd)}
                  </span>
                </button>
                {positions.map((pos, i) => (
                  <button
                    key={pos.pool.id}
                    type="button"
                    role="option"
                    aria-selected={lsel === i}
                    onClick={() => {
                      setLsel(i);
                      setPosOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition",
                      lsel === i
                        ? "border-green-400/45 bg-green-500/10"
                        : "border-white/[0.05] bg-white/[0.02] hover:border-white/12 hover:bg-white/[0.05]"
                    )}
                  >
                    <PoolMiniAvatar pool={pos.pool} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-[12.5px] font-extrabold text-white">
                          {pos.pool.ticker}-{pos.pool.quote}
                        </span>
                        <span className="shrink-0 rounded border border-green-400/40 bg-green-500/10 px-1 py-px text-[8.5px] font-bold text-green-300">
                          {formatFeeTier(pos.pool.feeBps)}
                        </span>
                      </div>
                      <div className="text-[10px] text-ink-500">
                        Fees {fmtCompactUsd(pos.feesEarnedUsd)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[12.5px] font-bold tabular-nums text-white">
                        {fmtCompactUsd(pos.myValueUsd)}
                      </div>
                      <div className="text-[10px] font-bold tabular-nums text-green-300">
                        {pos.apr.toFixed(0)}% APR
                      </div>
                    </div>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPosOpen(false);
                    onOpenPositions();
                  }}
                  className="mt-0.5 flex w-full items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-bold text-green-300 transition hover:bg-white/[0.06]"
                >
                  Open in Liquidity
                  <ChevronDown size={12} className="-rotate-90" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Save + Post PnL (anchored to the drawer bottom) */}
      <div className="mt-auto grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setSaved(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-2 text-[12px] font-bold text-ink-100 transition hover:bg-white/[0.08]"
        >
          {saved ? <Check size={14} /> : <Download size={14} />}
          {saved ? "Saved" : "Save"}
        </button>
        <div ref={postRef} className="relative">
          <button
            type="button"
            onClick={() => setPostMenu((o) => !o)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-500 px-2 py-2 text-[12px] font-bold text-white transition hover:bg-green-400 active:scale-[0.98]"
          >
            {posted ? (
              <>
                <Check size={14} /> {posted === "quote" ? "Quoted" : "Posted"}
              </>
            ) : (
              <>
                <Repeat2 size={14} /> Post PnL
              </>
            )}
          </button>
          {postMenu && (
            <div className="absolute bottom-full left-0 right-0 z-10 mb-1.5 rounded-lg border border-white/10 bg-ink-800 p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)]">
              <MenuItem
                icon={<Quote size={13} />}
                label="Quote Post"
                onClick={() => {
                  setPosted("quote");
                  setPostMenu(false);
                }}
              />
              <MenuItem
                icon={<Repeat2 size={13} />}
                label="Repost"
                onClick={() => {
                  setPosted("repost");
                  setPostMenu(false);
                }}
              />
              {/* React publishes to other users: REAL positions only — the
                  fixture positions (switch on) never leave this card. */}
              {!demo && (
                <MenuItem
                  icon={<PictureInPicture2 size={13} />}
                  label="React"
                  onClick={() => {
                    setPostMenu(false);
                    onReact(
                      makeReactionSource({
                        id: posSel === null ? "terminal-liquidity-pnl-portfolio" : `terminal-liquidity-pnl-${footerLabel}`,
                        title: posSel === null ? "My Liquidity PnL" : `My ${footerLabel} PnL`,
                        postText:
                          posSel === null
                            ? `My Liquidity PnL on Sigma 💧 — ${fmtCompactUsd(cardValue)} across ${positions.length} pools (${summary.weightedApr.toFixed(1)}% avg APR)`
                            : `My ${footerLabel} liquidity on Sigma 💧 — ${fmtCompactUsd(cardValue)} (${posSel.apr.toFixed(1)}% APR)`,
                        author: {
                          username: viewer?.username ?? "you",
                          displayName: name,
                          avatarUrl,
                        },
                      })
                    );
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}

/** Mini summary stat used inside both P&L cards. `accent` tints the tile to
 *  match the active tab theme (green = Tokens, blue = Liquidity). */
function PnlStat({
  label,
  value,
  accent = "blue",
}: {
  label: string;
  value: string;
  accent?: "green" | "blue";
}) {
  return (
    <div
      className={cn(
        "rounded-lg border px-2 py-1.5",
        accent === "green"
          ? "border-green-400/15 bg-green-500/[0.06]"
          : "border-green-400/15 bg-green-500/[0.06]"
      )}
    >
      <div className="text-[8.5px] font-bold uppercase tracking-wide text-ink-500">{label}</div>
      <div className="mt-0.5 text-[13px] font-black tabular-nums text-white">{value}</div>
    </div>
  );
}

/* ── Alerts ──────────────────────────────────────────────────────── */

// THE APP'S ALERT ENGINE (D10, founder 2026-12-11: "wire everything now").
// This drawer kept its own localStorage list ("sigma:price-alerts") that
// nothing evaluated, and showed every row "Armed" (launchpad-board-11). It is
// now one more view of the ONE alert store (src/lib/alerts.ts): the list is
// the viewer's real alerts (useAlerts → GET /api/alerts), "+ New" arms through
// POST /api/alerts, Armed / Paused is PATCH, delete is DELETE, and "Recent"
// is the alerts that actually fired. Alerts armed here are swept every five
// minutes, write a PRICE_ALERT notification when they trip, and appear in
// every other alert bell and Alerts panel. The old localStorage rows were
// never evaluated, so there is nothing to migrate (alerts.ts says the same).
// The form keeps its two text fields; alertDrawerInput reads them into the
// engine's subject / metric / direction / threshold and refuses (in a toast)
// whatever it cannot read.

function fmtFiredAgo(iso: string | null): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function AlertsDrawer() {
  const { alerts, unauthorized } = useAlerts();
  const [creating, setCreating] = useState(false);
  const [ticker, setTicker] = useState("");
  const [cond, setCond] = useState("");
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);

  // The working list: what is watching (or paused). Tripped alerts live in
  // Recent below — a one-shot TRIGGERED alert is no longer watching.
  const watching = alerts.filter((a) => a.status !== "TRIGGERED");
  const fired = alerts
    .filter((a) => a.triggeredAt !== null)
    .sort((a, b) => (b.triggeredAt ?? "").localeCompare(a.triggeredAt ?? ""))
    .slice(0, 6);

  const submit = async () => {
    if (busy) return;
    if (unauthorized) {
      flashItemToast("Sign in to set alerts.");
      return;
    }
    const parsed = parseAlertCondition(cond);
    if (!parsed) {
      flashItemToast("Couldn't read that condition — try ≥ $3.50, mc ≤ 2M or ≥ 20%.");
      return;
    }
    if (parsed.metric !== "CHANGE_24H" && parsed.threshold <= 0) {
      flashItemToast("Enter a number greater than zero.");
      return;
    }
    setBusy(true);
    try {
      const resolved = await resolveAlertSubject(ticker);
      if (!resolved.ok) {
        flashItemToast(resolved.message);
        return;
      }
      const { subject } = resolved;
      // A condition with no ≥ / ≤ reads as "when it gets there": above the
      // current figure if it is higher, below if lower. With no current
      // figure to compare, ask for the direction rather than guess it.
      let direction = parsed.direction;
      if (!direction) {
        const now =
          parsed.metric === "PRICE"
            ? subject.priceUsd
            : parsed.metric === "MARKET_CAP"
              ? subject.marketCapUsd
              : subject.change24hPct;
        if (now == null) {
          flashItemToast("Add ≥ or ≤ to the condition.");
          return;
        }
        direction = parsed.threshold >= now ? "ABOVE" : "BELOW";
      }
      const id = await createAlert({
        subjectId: subject.subjectId,
        subjectLabel: subject.label,
        metric: parsed.metric,
        direction,
        threshold: parsed.threshold,
      });
      if (!id) {
        flashItemToast(`Couldn't save that alert on ${subject.label}.`);
        return;
      }
      setTicker("");
      setCond("");
      setCreating(false);
    } finally {
      setBusy(false);
    }
  };

  const toggleArmed = async (id: string, armed: boolean) => {
    setRowBusy(id);
    const ok = await updateAlert(id, { status: armed ? "DISABLED" : "ARMED" });
    setRowBusy(null);
    if (!ok) flashItemToast("Couldn't update that alert. Try again.");
  };

  const remove = async (id: string) => {
    setRowBusy(id);
    const ok = await deleteAlert(id);
    setRowBusy(null);
    if (!ok) flashItemToast("Couldn't delete that alert. Try again.");
  };

  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">Price alerts</span>
          <button
            type="button"
            onClick={() => setCreating((o) => !o)}
            aria-expanded={creating}
            className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] font-bold text-ink-200 transition hover:bg-white/10 hover:text-white"
          >
            {creating ? <X size={11} /> : <Plus size={11} />} {creating ? "Cancel" : "New"}
          </button>
        </div>
        {/* Inline create form — opened by "+ New". */}
        {creating && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            className="mb-1.5 space-y-1.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2"
          >
            <div className="flex items-center gap-1.5">
              <div className="flex h-8 min-w-0 flex-1 items-center rounded-lg bg-white/[0.06] px-2.5 transition-colors focus-within:bg-white/[0.09]">
                <input
                  value={ticker}
                  onChange={(e) => setTicker(e.target.value)}
                  placeholder="Ticker (e.g. WIF)"
                  aria-label="Alert ticker"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent text-[12px] font-bold text-white placeholder:text-ink-400 focus:outline-none"
                />
              </div>
              <div className="flex h-8 min-w-0 flex-1 items-center rounded-lg bg-white/[0.06] px-2.5 transition-colors focus-within:bg-white/[0.09]">
                <input
                  value={cond}
                  onChange={(e) => setCond(e.target.value)}
                  placeholder="Condition (e.g. ≥ $3.50)"
                  aria-label="Alert condition"
                  autoCorrect="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-400 focus:outline-none"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!ticker.trim() || !cond.trim() || busy}
              aria-busy={busy || undefined}
              className={cn(
                "flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11px] font-extrabold uppercase tracking-wider transition",
                ticker.trim() && cond.trim() && !busy
                  ? "bg-green-500 text-black hover:bg-green-400"
                  : "cursor-not-allowed bg-ink-800 text-ink-500"
              )}
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <BellRing size={12} />} Add alert
            </button>
          </form>
        )}
        {watching.length === 0 ? (
          !creating && (
            <div className="rounded-lg border border-dashed border-white/10 px-3 py-8 text-center">
              <BellRing className="mx-auto mb-2 text-green-400/70" size={20} />
              <div className="text-[12px] font-bold text-ink-300">No price alerts yet</div>
              <div className="mt-1 text-[11px] text-ink-500">
                Tap + New to set an alert on a ticker.
              </div>
            </div>
          )
        ) : (
          <div className="space-y-1">
            {watching.map((a) => {
              const armed = a.status === "ARMED";
              return (
                <div key={a.id} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25">
                    <BellRing size={13} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="text-[12px] font-extrabold text-white">{a.subjectLabel}</span>
                    <div className="text-[10px] text-ink-500">{formatAlertCondition(a)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleArmed(a.id, armed)}
                    disabled={rowBusy === a.id}
                    aria-pressed={armed}
                    title={armed ? "Pause alert" : "Arm alert"}
                    className={cn("shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold transition disabled:opacity-60", armed ? "bg-green-500/15 text-green-300" : "bg-white/[0.06] text-ink-400")}
                  >
                    {armed ? "Armed" : "Paused"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(a.id)}
                    disabled={rowBusy === a.id}
                    aria-label={`Delete alert for ${a.subjectLabel}`}
                    title="Delete alert"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-400 transition hover:bg-white/10 hover:text-white disabled:opacity-60"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div>
        <div className="mb-1.5 text-[9px] font-bold uppercase tracking-wide text-ink-500">Recent</div>
        {fired.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 px-3 py-6 text-center">
            <Bell className="mx-auto mb-2 text-ink-500" size={18} />
            <div className="text-[12px] font-bold text-ink-300">No alert activity yet</div>
          </div>
        ) : (
          <div className="space-y-1">
            {fired.map((a) => (
              <div key={`fired-${a.id}`} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white/[0.06] text-ink-300 ring-1 ring-inset ring-white/10">
                  <Bell size={13} />
                </span>
                <div className="min-w-0 flex-1">
                  <span className="text-[12px] font-extrabold text-white">{a.subjectLabel}</span>
                  <div className="text-[10px] text-ink-500">{formatAlertCondition(a)}</div>
                </div>
                <span className="shrink-0 text-[10px] tabular-nums text-ink-500">
                  {fmtFiredAgo(a.triggeredAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Social feeds ────────────────────────────────────────────────── */

const PLATFORMS = [
  { key: "x", name: "X (Twitter)", glyph: "𝕏", hue: 0, connected: true, handle: "@you" },
  { key: "tiktok", name: "TikTok", glyph: "♪", hue: 330, connected: false },
  { key: "instagram", name: "Instagram", glyph: "◎", hue: 320, connected: false },
  { key: "youtube", name: "YouTube", glyph: "▶", hue: 0, connected: false },
];

function FeedDrawer() {
  // Connecting is a presentational toggle — no real OAuth / account link, and
  // X reads "Connected @you" by default. Demo furniture: with the viewer's
  // demo switch off the drawer says the feature isn't live instead.
  const demo = useDemoMode();
  const [conn, setConn] = useState<Record<string, boolean>>(() => Object.fromEntries(PLATFORMS.map((p) => [p.key, p.connected])));
  if (!demo) {
    return (
      <div className="px-2 py-6 text-center text-[11px] text-ink-500">
        Social feeds aren&apos;t live yet.
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <p className="mb-1 text-[11px] leading-snug text-ink-400">Link socials to surface their feeds in the terminal.</p>
      {PLATFORMS.map((p) => {
        const on = conn[p.key];
        return (
          <div key={p.key} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[14px] font-black text-white ring-1 ring-inset ring-white/15"
              style={{ background: `linear-gradient(135deg, hsl(${p.hue} 65% 45%), hsl(${(p.hue + 30) % 360} 60% 28%))` }}
              aria-hidden
            >
              {p.glyph}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-extrabold text-white">{p.name}</div>
              <div className="text-[10px] text-ink-500">{on ? (p.handle ?? "Connected") : "Not connected"}</div>
            </div>
            <button
              type="button"
              onClick={() => setConn((s) => ({ ...s, [p.key]: !s[p.key] }))}
              className={cn(
                "shrink-0 rounded-md px-2.5 py-1 text-[10.5px] font-bold transition",
                on ? "bg-white/[0.06] text-ink-300 hover:bg-white/10 hover:text-white" : "bg-green-500 text-black hover:bg-green-400"
              )}
            >
              {on ? "Connected" : "Connect"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ── News ────────────────────────────────────────────────────────── */

const NEWS = [
  { src: "The Block", time: "12m", title: "Solana DEX volume tops $4B in 24h as memecoins rebound", tag: "Markets" },
  { src: "DL News", time: "38m", title: "Sigma Terminal adds lifecycle-aware trading fees", tag: "Product" },
  { src: "Cointelegraph", time: "1h", title: "SOL reclaims $170 on ETF speculation", tag: "Price" },
  { src: "Decrypt", time: "2h", title: "Sleuths flag coordinated bundling across new launches", tag: "Security" },
];

function NewsDrawer() {
  // NEWS is invented: fabricated headlines attributed to REAL outlets
  // (The Block, Cointelegraph, DL News, Decrypt) with invented timestamps.
  // Putting words in named publications' mouths is the worst shape this
  // could take, so it is strictly the viewer's demo switch.
  const demo = useDemoMode();
  if (!demo) {
    return (
      <div className="px-2 py-6 text-center text-[11px] text-ink-500">
        No news feed connected yet.
      </div>
    );
  }
  return (
    <div className="space-y-1">
      {NEWS.map((n) => (
        <div key={n.title} className="rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 transition hover:border-white/12 hover:bg-white/[0.05]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[9px]">
              <span className="rounded bg-green-500/15 px-1 py-px font-bold uppercase tracking-wide text-green-300">{n.tag}</span>
              <span className="truncate font-bold text-ink-300">{n.src}</span>
              <span className="text-ink-600">·</span>
              <span className="shrink-0 text-ink-500">{n.time}</span>
            </div>
          </div>
          <div className="mt-0.5 text-[12.5px] font-bold leading-snug text-white">{n.title}</div>
        </div>
      ))}
    </div>
  );
}
