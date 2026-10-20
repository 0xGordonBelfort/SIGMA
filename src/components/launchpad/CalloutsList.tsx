"use client";

// CalloutsList — scrollable list of "calls" (callouts) on a token:
// users who publicly called it, the market cap they called it at,
// and the multiplier it's done since. Used in two places:
//   • the non-live Trading View data dropdown ("Callouts")
//   • the right-column bubble's "Calls" tab
//
// Each row carries a repost icon so the user can repost / quote-post
// that specific caller. Rows come from the REAL Callout table via
// useTv2Callouts (GET /api/callouts/by-mint) — the same read path the
// expanded trade view's "Recent callouts" card uses — so both surfaces
// agree. The deterministic mock cohort only renders with the viewer's demo
// switch on (useDemoMode); with it off the real rows are read.

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { RepostEntryMenu } from "./RepostEntryMenu";
import { ItemActionsMenu } from "./ItemActionsMenu";
import {
  PictureInPicture2,
  Pin as PinIcon,
  Quote,
  Repeat2,
  Send,
} from "lucide-react";
import { usePinnedItems } from "./pinnedItems";
import { useTokenQuote } from "./useTokenQuote";
import { useShareDM } from "./useShareDM";
import { calculateCalloutReward } from "@/lib/launchpad/callouts";
import { formatPoints } from "@/lib/points";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useTv2Callouts } from "./tradeViewV2/useTv2Tables";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import dynamic from "next/dynamic";

/** The live room's thesis magnifier (ContentSlot.ThesisPeek) — MARKET rows
 *  show the caller's thesis behind it on hover. Dynamic, ssr:false (the
 *  room's module), exactly as the dock mounts it. */
const CalloutThesisPeek = dynamic(
  () =>
    import("@/components/liveroom/content/ContentSlot").then((m) => ({
      default: m.ThesisPeek,
    })),
  { ssr: false }
);

/** Exported (dock semi Predictions variant, 2026-08-22): a market mounts
 *  this list with its own rows — the SAME bubble, with `stakeUsd` (how much
 *  the caller bet) as the headline badge and `quote` (their thesis) on the
 *  sub-line, in place of the token's MC-at-call · multiple. */
export interface CalloutRow {
  id: string;
  /** @-less handle — rendered (and pravatar-seeded) as `@${username}`. */
  username: string;
  /** Real avatar when the caller has one; null → seeded fallback. */
  avatarUrl: string | null;
  /** MARKET rows: the caller's bet in USD (the headline badge), their side
   *  and their thesis. Token rows leave these undefined. */
  stakeUsd?: number | null;
  side?: "YES" | "NO" | null;
  quote?: string | null;
  /** MARKET rows: the side's price when they called (¢), the side's price
   *  now (¢), and the position's return since (%, + up / − down). The
   *  return is the headline chip — the binary market's "multiple". */
  calledAtCents?: number | null;
  nowCents?: number | null;
  returnPct?: number | null;
  /** PRE-SALE rows (founder 2026-08-23 — no multiples/PnL before a market
   *  exists; USD-only flow): pre-formatted labels — the raise level when
   *  they called, the amount raised SINCE (the green chip), and what their
   *  escrowed position is worth. */
  calledAtLabel?: string | null;
  sinceLabel?: string | null;
  positionUsd?: number | null;
  /** Market cap (USD) the caller called the token at. Null when the
   *  call predates a usable market cap (legacy rows). */
  calledAtMc: number | null;
  /** Multiplier since the call. Null when it can't be measured. */
  multiple: number | null;
  /** Pre-formatted "3m ago" style label. */
  ageLabel: string;
}

export function CalloutsList({
  launch,
  compact = false,
  repostInMenu = false,
  rows: rowsOverride,
  subjectName,
  marketActions,
  footer,
  renderHandleSuffix,
}: {
  launch: FakeSigmaLaunch;
  /** MARKET mode (additive): the rows to show instead of the launch's
   *  callouts — same bubbles, `stakeUsd` badge + `quote` sub-line. */
  rows?: CalloutRow[];
  /** What the subject is called in copy ("this market"); default $TICKER. */
  subjectName?: string;
  /** MARKET mode: the ⇄ trio's handlers (the launch ones don't apply). */
  marketActions?: { onRepost: () => void; onQuote: () => void; onReact: () => void };
  /** Rendered under the list (e.g. the market's 📣 Call it). */
  footer?: React.ReactNode;
  /** Rendered right after each row's @handle (the market rows' affiliate /
   *  Δ badges). Default none → shipped rows byte-identical. */
  renderHandleSuffix?: (username: string) => React.ReactNode;
  /** Denser rows (smaller art, tighter padding) for fixed-height hosts —
   *  the dock semi-modal's 151px bubble shows three full eyelines with
   *  this on. Default off: every shipped mount is byte-identical. */
  compact?: boolean;
  /** Fold the row's ⇄ (Repost / Quote Post / React) into the ⋮ menu and
   *  drop the separate repost icon — the dock semi-modal's bubble rows
   *  (founder round 34: "a better look"). Default off: shipped rows keep
   *  the ⇄ beside the ⋮, byte-identical. */
  repostInMenu?: boolean;
}) {
  // Real read path (skipped only while the viewer's demo switch is on —
  // empty mint = no fetch). Switch off, the real callers are read.
  const demo = useDemoMode();
  const { rows, loading, error } = useTv2Callouts(demo ? "" : launch.mint);

  const callouts = useMemo<CalloutRow[]>(() => {
    if (rowsOverride) return rowsOverride;
    if (demo) {
      return generateMockCallouts(launch.mint, 18, launch.marketCapUsd).map(
        (c) => ({
          id: c.id,
          username: c.username,
          avatarUrl: null,
          calledAtMc: c.calledAtMc,
          multiple: c.multiple,
          ageLabel: formatCalloutAge(c.ageSec),
        })
      );
    }
    return rows.map((r) => ({
      id: r.key,
      username: r.handle,
      avatarUrl: r.avatarUrl,
      calledAtMc: r.calledAtMcUsd,
      // Measured against the cap the surrounding modal displays — same
      // "genuine measurement or null" rule as /api/callouts/by-mint.
      multiple:
        r.calledAtMcUsd != null &&
        r.calledAtMcUsd > 0 &&
        launch.marketCapUsd > 0
          ? launch.marketCapUsd / r.calledAtMcUsd
          : null,
      ageLabel: r.time,
    }));
  }, [rows, rowsOverride, launch.mint, launch.marketCapUsd, demo]);
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const subject = subjectName ?? `$${launch.ticker}`;
  const act = {
    repost: () => (marketActions ? marketActions.onRepost() : void repost(launch)),
    quote: () => (marketActions ? marketActions.onQuote() : openQuote(launch)),
    react: () => (marketActions ? marketActions.onReact() : openReact(launch)),
  };
  const { pin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();

  // Honest states for the real path — copy matches the expanded trade
  // view's CalloutsCard, wrapper matches HoldersList's placeholder.
  if (callouts.length === 0) {
    return (
      <div className="h-full flex items-center justify-center px-6 py-10 text-center">
        <div className="text-xs text-ink-400 max-w-[16rem]">
          {loading && !rowsOverride
            ? "Loading callouts…"
            : error && !rowsOverride
              ? "Callouts unavailable."
              : `Nobody has called ${subject} yet.`}
        </div>
        {footer}
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          "flex flex-col",
          compact ? "gap-1.5 px-2.5 py-1.5" : "gap-2 px-3 py-3"
        )}
      >
        {callouts.map((c) => {
          const handle = `@${c.username}`;
          const isMarket = c.stakeUsd !== undefined || c.side != null || c.quote != null;
          const isPresale = c.calledAtLabel != null || c.sinceLabel != null || c.positionUsd !== undefined;
          const up = (c.multiple ?? 1) >= 1;
          const multLabel =
            c.multiple != null
              ? `${c.multiple.toFixed(c.multiple >= 10 ? 0 : 1)}×`
              : null;
          const stakeLabel =
            c.stakeUsd != null ? `$${formatCompact(c.stakeUsd)}` : null;
          const subline = isMarket
            ? [c.side ? `called ${c.side}` : null, stakeLabel ? `with ${stakeLabel}` : null]
                .filter(Boolean)
                .join(" · ")
            : [
                multLabel,
                c.calledAtMc != null
                  ? `called at $${formatCompact(c.calledAtMc)} MC`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");
          return (
            <div
              key={c.id}
              className={cn(
                "rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors",
                compact ? "px-2.5 py-1" : "px-3.5 py-3"
              )}
            >
              <div className="flex items-center gap-3">
                {/* A caller with no avatar gets a stock face only in demo;
                    otherwise their monogram. */}
                {c.avatarUrl || demo ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={c.avatarUrl || pravatarFor(c.username, 72)}
                    alt=""
                    aria-hidden
                    loading="lazy"
                    decoding="async"
                    className="shrink-0 rounded-md object-cover bg-ink-900"
                    style={
                      compact
                        ? { width: 26, height: 26 }
                        : { width: 36, height: 36 }
                    }
                  />
                ) : (
                  <span
                    aria-hidden
                    className="shrink-0 rounded-md bg-ink-900 grid place-items-center font-extrabold uppercase text-ink-300"
                    style={
                      compact
                        ? { width: 26, height: 26, fontSize: 11 }
                        : { width: 36, height: 36, fontSize: 14 }
                    }
                  >
                    {c.username.charAt(0)}
                  </span>
                )}
                <div className="min-w-0 flex-1 flex flex-col leading-tight">
                  <span className="flex min-w-0 items-center gap-1 text-[13px] font-extrabold text-white">
                    <span className="truncate">{handle}</span>
                    {renderHandleSuffix?.(c.username)}
                  </span>
                  <span
                    className={cn(
                      "text-[10px] text-ink-500 tabular-nums truncate",
                      compact ? "mt-0.5" : "mt-1"
                    )}
                    title={isMarket && c.quote ? c.quote : undefined}
                  >
                    {isPresale ? (
                      <>{c.calledAtLabel != null ? `${c.calledAtLabel} · ` : "Called "}</>
                    ) : isMarket ? (
                      <>
                        {"Called "}
                        {c.side ? (
                          <span
                            className={cn(
                              "font-extrabold",
                              c.side === "NO" ? "text-orange-300" : "text-sky-300"
                            )}
                          >
                            {c.side}
                          </span>
                        ) : null}
                        {c.calledAtCents != null ? ` @ ${c.calledAtCents}¢` : ""}
                        {c.nowCents != null ? ` · now ${c.nowCents}¢` : ""}
                        {" · "}
                      </>
                    ) : c.calledAtMc != null ? (
                      `Called at $${formatCompact(c.calledAtMc)} MC · `
                    ) : (
                      "Called "
                    )}
                    {c.ageLabel}
                  </span>
                </div>
                {/* PRE-SALE rows: the raise progress SINCE their call —
                    borderless green (the raise only climbs) — and their
                    escrowed position's worth as the headline badge (the
                    pre-sale's blue). */}
                {isPresale && c.sinceLabel != null && (
                  <span
                    className="shrink-0 px-1 text-[13px] font-extrabold tabular-nums text-green-300"
                    style={{ textShadow: "0 0 6px rgba(74,222,128,0.45)" }}
                    title="Raised since this call"
                  >
                    {c.sinceLabel}
                  </span>
                )}
                {isPresale && c.positionUsd != null && (
                  <span
                    className="shrink-0 rounded-md border border-blue-400/40 bg-blue-500/10 px-2 py-0.5 text-[13px] font-extrabold tabular-nums text-blue-200"
                    style={{ textShadow: "0 0 6px rgba(96,165,250,0.45)" }}
                    title="What their escrowed contribution is worth"
                  >
                    ${formatCompact(c.positionUsd)}
                  </span>
                )}
                {/* MARKET rows: the position's return since the call — the
                    token row's multiple chip, verbatim (green up / rose
                    down, same glow). Hidden when it can't be measured. */}
                {isMarket && c.returnPct != null && (
                  <span
                    // Borderless (founder): the % rides bare, tinted + glowing.
                    className={cn(
                      "shrink-0 text-[13px] font-extrabold tabular-nums px-1",
                      c.returnPct >= 0 ? "text-green-300" : "text-rose-300"
                    )}
                    style={{
                      textShadow:
                        c.returnPct >= 0
                          ? "0 0 6px rgba(74,222,128,0.45)"
                          : "0 0 6px rgba(251,113,133,0.45)",
                    }}
                    title={`${c.side ?? "Position"} return since the call`}
                  >
                    {c.returnPct >= 0 ? "+" : "−"}
                    {Math.abs(c.returnPct).toFixed(Math.abs(c.returnPct) >= 100 ? 0 : 1)}%
                  </span>
                )}
                {/* MARKET rows: the bet's USD amount — the same chip, toned by
                    side (YES sky · NO orange, the modal's pair colours). */}
                {isMarket && stakeLabel && (
                  <span
                    className={cn(
                      "shrink-0 text-[13px] font-extrabold tabular-nums px-2 py-0.5 rounded-md border",
                      c.side === "NO"
                        ? "text-orange-300 border-orange-500/40 bg-orange-500/10"
                        : "text-sky-300 border-sky-500/40 bg-sky-500/10"
                    )}
                    style={{
                      textShadow:
                        c.side === "NO"
                          ? "0 0 6px rgba(251,146,60,0.45)"
                          : "0 0 6px rgba(56,189,248,0.45)",
                    }}
                    title={`Bet $${formatCompact(c.stakeUsd!)} on ${c.side ?? "this market"}`}
                  >
                    {stakeLabel}
                  </span>
                )}
                {/* Multiplier badge — the headline number people scan.
                    Hidden when the multiple genuinely can't be measured. */}
                {c.multiple != null && (
                  <span
                    className={cn(
                      "shrink-0 text-[13px] font-extrabold tabular-nums px-2 py-0.5 rounded-md border",
                      up
                        ? "text-green-300 border-green-500/40 bg-green-500/10"
                        : "text-rose-300 border-rose-500/40 bg-rose-500/10"
                    )}
                    style={{
                      textShadow: up
                        ? "0 0 6px rgba(74,222,128,0.45)"
                        : "0 0 6px rgba(251,113,133,0.45)",
                    }}
                  >
                    {multLabel}
                  </span>
                )}
                {/* Diamond reward earned on this callout — same chip + spot as
                    the Trades tab (right side, before the repost/actions).
                    Only shown when the multiple is measurable (the reward is
                    a pure function of the multiple). */}
                {c.multiple != null && (
                  <span
                    title="Diamonds earned on this callout"
                    className="inline-flex shrink-0 items-center gap-1 text-[12px] font-bold tabular-nums text-green-300/90"
                  >
                    <DiamondGlyph size={13} />
                    {formatPoints(calculateCalloutReward(c.multiple))}
                  </span>
                )}
                {/* MARKET rows: the live room's green thesis magnifier —
                    hover reveals WHY they backed that side — sits right
                    before the ⋮ (founder). Only when a thesis exists. */}
                {isMarket && c.quote && (
                  <CalloutThesisPeek text={c.quote} align="left" />
                )}
                {!repostInMenu && (
                  <RepostEntryMenu
                    label={handle}
                    onRepost={act.repost}
                    onQuote={act.quote}
                    onReact={act.react}
                  />
                )}
                {(() => {
                  const onPin = () =>
                    pin({
                      id: `callout:${c.id}`,
                      kind: "callout",
                      label: handle,
                      sublabel: subline || `called ${c.ageLabel}`,
                      data: c,
                    });
                  const onSendDM = () =>
                    shareViaDM({
                      title: handle,
                      subtitle: subline || `called ${c.ageLabel}`,
                      avatarUrl:
                        c.avatarUrl ||
                        (demo ? pravatarFor(c.username, 80) : undefined),
                      message: isMarket
                        ? `${handle} called ${c.side ?? ""} on ${subject}${stakeLabel ? ` with ${stakeLabel}` : ""}${c.quote ? ` — “${c.quote}”` : ""}`
                        : c.calledAtMc != null
                          ? `${handle} called ${subject} at $${formatCompact(
                              c.calledAtMc
                            )} MC${multLabel ? ` — now ${multLabel}` : ""}`
                          : `${handle} called ${subject} ${c.ageLabel}`,
                    });
                  return repostInMenu ? (
                    <ItemActionsMenu
                      label={handle}
                      // The ⇄ trio (same handlers as RepostEntryMenu) ahead of
                      // the shipped Pin + Send-via-DM pair.
                      actions={[
                        { label: "Repost", icon: Repeat2, onClick: act.repost },
                        { label: "Quote Post", icon: Quote, onClick: act.quote },
                        { label: "React", icon: PictureInPicture2, onClick: act.react },
                        { label: "Pin", icon: PinIcon, onClick: onPin },
                        { label: "Send via DM", icon: Send, onClick: onSendDM },
                      ]}
                    />
                  ) : (
                    <ItemActionsMenu label={handle} onPin={onPin} onSendDM={onSendDM} />
                  );
                })()}
              </div>
            </div>
          );
        })}
      </div>
      <div className="px-3 py-2 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
        {callouts.length} calls · {subject}
      </div>
      {footer}
      {composer}
      {dmModal}
    </div>
  );
}

/* ── Mock data generator (the viewer's demo switch only) ─────────── */

interface MockCallout {
  id: string;
  username: string;
  /** Market cap (USD) the caller called the token at. */
  calledAtMc: number;
  /** Multiplier since the call (currentMc / calledAtMc). */
  multiple: number;
  ageSec: number;
}

const CALLER_NAMES = [
  "alphahunter",
  "degenmike",
  "moonfarmer",
  "satoshiska",
  "chartwizard",
  "gigabrain",
  "earlybird",
  "solsniper",
  "tapeworm",
  "frogfather",
  "vibesonly",
  "exitliquidity",
  "pumpdetector",
  "ngmi_andy",
  "wagmiqueen",
];

function generateMockCallouts(
  mint: string,
  count: number,
  marketCapUsd: number
): MockCallout[] {
  let seed = 0;
  for (let i = 0; i < mint.length; i++) {
    seed = (seed * 31 + mint.charCodeAt(i) + 7) | 0;
  }
  if (seed === 0) seed = 0xbeef;
  function next(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return ((seed >>> 0) % 1_000_000) / 1_000_000;
  }
  let age = 0;
  return Array.from({ length: count }, (_, i) => {
    age += 120 + Math.floor(next() * 5400);
    // Earlier calls (lower index here = more recent) tend to be at a
    // higher MC; deeper calls were made cheaper → bigger multiples.
    const depth = (i + 1) / count;
    const calledAtMc = Math.max(
      5_000,
      marketCapUsd * (0.05 + (1 - depth) * 0.85) * (0.6 + next() * 0.8)
    );
    const multiple = Math.max(0.4, marketCapUsd / calledAtMc);
    return {
      id: `${mint}-call-${i}`,
      username: CALLER_NAMES[Math.floor(next() * CALLER_NAMES.length)],
      calledAtMc,
      multiple,
      ageSec: age,
    };
  });
}

function formatCalloutAge(sec: number): string {
  if (sec < 60) return `${sec}s ago`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
