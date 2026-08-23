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
// agree. The deterministic mock cohort only renders in DEMO_MODE.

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
import { DEMO_MODE } from "@/lib/demoMode";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface CalloutRow {
  id: string;
  /** @-less handle — rendered (and pravatar-seeded) as `@${username}`. */
  username: string;
  /** Real avatar when the caller has one; null → seeded fallback. */
  avatarUrl: string | null;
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
}: {
  launch: FakeSigmaLaunch;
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
  // Real read path (skipped entirely in DEMO_MODE — empty mint = no fetch).
  const { rows, loading, error } = useTv2Callouts(DEMO_MODE ? "" : launch.mint);

  const callouts = useMemo<CalloutRow[]>(() => {
    if (DEMO_MODE) {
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
  }, [rows, launch.mint, launch.marketCapUsd]);
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const { pin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();

  // Honest states for the real path — copy matches the expanded trade
  // view's CalloutsCard, wrapper matches HoldersList's placeholder.
  if (callouts.length === 0) {
    return (
      <div className="h-full flex items-center justify-center px-6 py-10 text-center">
        <div className="text-xs text-ink-400 max-w-[16rem]">
          {loading
            ? "Loading callouts…"
            : error
              ? "Callouts unavailable."
              : `Nobody has called $${launch.ticker} yet.`}
        </div>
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
          const up = (c.multiple ?? 1) >= 1;
          const multLabel =
            c.multiple != null
              ? `${c.multiple.toFixed(c.multiple >= 10 ? 0 : 1)}×`
              : null;
          const subline = [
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
                {/* eslint-disable-next-line @next/next/no-img-element */}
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
                <div className="min-w-0 flex-1 flex flex-col leading-tight">
                  <span className="text-[13px] font-extrabold text-white truncate">
                    {handle}
                  </span>
                  <span
                    className={cn(
                      "text-[10px] text-ink-500 tabular-nums truncate",
                      compact ? "mt-0.5" : "mt-1"
                    )}
                  >
                    {c.calledAtMc != null
                      ? `Called at $${formatCompact(c.calledAtMc)} MC · `
                      : "Called "}
                    {c.ageLabel}
                  </span>
                </div>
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
                {!repostInMenu && (
                  <RepostEntryMenu
                    label={handle}
                    onRepost={() => repost(launch)}
                    onQuote={() => openQuote(launch)}
                    onReact={() => openReact(launch)}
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
                      avatarUrl: c.avatarUrl || pravatarFor(c.username, 80),
                      message:
                        c.calledAtMc != null
                          ? `${handle} called $${launch.ticker} at $${formatCompact(
                              c.calledAtMc
                            )} MC${multLabel ? ` — now ${multLabel}` : ""}`
                          : `${handle} called $${launch.ticker} ${c.ageLabel}`,
                    });
                  return repostInMenu ? (
                    <ItemActionsMenu
                      label={handle}
                      // The ⇄ trio (same handlers as RepostEntryMenu) ahead of
                      // the shipped Pin + Send-via-DM pair.
                      actions={[
                        { label: "Repost", icon: Repeat2, onClick: () => void repost(launch) },
                        { label: "Quote Post", icon: Quote, onClick: () => openQuote(launch) },
                        { label: "React", icon: PictureInPicture2, onClick: () => openReact(launch) },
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
        {callouts.length} calls · ${launch.ticker}
      </div>
      {composer}
      {dmModal}
    </div>
  );
}

/* ── Mock data generator (DEMO_MODE only) ───────────────────────── */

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
