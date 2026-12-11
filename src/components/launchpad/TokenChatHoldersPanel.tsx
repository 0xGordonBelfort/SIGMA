"use client";

// TokenChatHoldersPanel — Sigma-tokens right-column panel. Two tabs:
//   • Live Chat — per-mint seeded comment thread (LiveChatBody)
//   • Calls     — the token's callouts (who called it + the
//                 multiplier since), each with a repost affordance
//
// The engagement footer (with the 📣 Call button) is pinned across
// both tabs. The Holders directory now lives in the Trading View's
// data dropdown (TradingDataPanel) rather than here.
//
// Used in the expanded LaunchDetailModal companion panel + the
// shared launch right rail.

import { useMemo, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { Mic, Pin as PinIcon, Send, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  LiveChatBody,
  pravatarFor,
} from "@/components/prediction-markets/MarketChatNewsPanel";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { tokenChatRoomKey } from "@/lib/chat/useRoomThread";
import { CalloutsList } from "./CalloutsList";
import { RepostEntryMenu } from "./RepostEntryMenu";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { usePinnedItems } from "./pinnedItems";
import { useTokenQuote } from "./useTokenQuote";
import { useShareDM } from "./useShareDM";
import { FAKE_SIGMA_LAUNCHES, type FakeSigmaLaunch } from "./fakeLaunches";
import type { StageInvitee } from "./ModalRightColumn";
import type { StageRole } from "@/components/stream/MobileLiveLayout";

interface TokenChatHoldersPanelProps {
  launch: FakeSigmaLaunch;
  /** The tab shown next to "Live Chat". "calls" (default) → the token's
   *  Callouts; "trending" → platform-wide trending tokens. The live
   *  Trading View uses "trending" (Callouts moved into its main-area
   *  data dropdown), while every other surface keeps "calls". */
  secondTab?: "calls" | "trending";
  /** Host action — when set, each Live Chat author's ⋯ menu gains
   *  "Invite to speak" / "Invite to co-host" (skipped on the current
   *  user's own messages). This is the ONLY place audience members are
   *  invited up — stage-chat members are already on stage. */
  onInviteToStage?: (invitee: StageInvitee, role: StageRole) => void;
  /** Where the social engagement strip (heart / repost / call / more)
   *  lives:
   *   • "footer" (default) — pinned full-width below the chat, the
   *     original treatment the expanded LaunchDetailModal uses.
   *   • "header" — folded into the tab header as a tight right-aligned
   *     cluster, so the panel reads header → messages → composer with
   *     no trailing band. Used by the Sigma-tokens right rail where the
   *     swap panel sits directly beneath this one. */
  engagementPlacement?: "footer" | "header";
}

export function TokenChatHoldersPanel({
  launch,
  secondTab = "calls",
  onInviteToStage,
  engagementPlacement = "footer",
}: TokenChatHoldersPanelProps) {
  const [mode, setMode] = useState<"chat" | "second">("chat");
  // Reuse the launch → prediction shape adapter so the chat body +
  // engagement footer light up with the same deterministic, per-mint
  // seeded data the rest of the app uses.
  const market = useMemo(() => launchToPredictionShape(launch), [launch]);
  const secondLabel = secondTab === "trending" ? "Trending" : "Calls";
  const { pin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();
  // The viewer's demo switch: a stock face stands in for an author with no
  // avatar only in demo; otherwise the slot falls back to its monogram. With
  // it off nothing streams into this chat (LiveChatBody's seed and simulator
  // are demo-only), so the pulsing "Live" marker shows only in demo.
  const demo = useDemoMode();

  return (
    <>
      {/* Header — green-CTA-style tab toggle on the left, live-pulse
          indicator on the right when in chat mode. */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-ink-700/60">
        <div
          role="tablist"
          aria-label="Chat tabs"
          className="inline-flex p-0.5 rounded-full bg-ink-950 border border-ink-700"
        >
          {(["chat", "second"] as const).map((m) => {
            const selected = mode === m;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setMode(m)}
                className={cn(
                  // Fixed equal width + centered label so the active
                  // tab never changes the tablist geometry — switching
                  // "Live Chat" ↔ "Calls"/"Trending" must not nudge the
                  // panel width (no jarring 2–4% resize on toggle).
                  "w-[84px] h-7 rounded-full text-[10px] uppercase font-extrabold tracking-wider transition-all duration-150 inline-flex items-center justify-center gap-1.5",
                  selected
                    ? "bg-green-500 text-black"
                    : "text-ink-300 hover:text-white"
                )}
                style={
                  selected
                    ? { boxShadow: "0 8px 22px -10px rgba(74,222,128,0.65)" }
                    : undefined
                }
              >
                {m === "chat" ? "Live Chat" : secondLabel}
              </button>
            );
          })}
        </div>
        {engagementPlacement === "header" ? (
          // Engagement actions folded into the header as a tight,
          // right-aligned cluster — heart / repost / call / more. A
          // small live pulse sits just before it so the "live" signal
          // survives the relocation. Replaces the old bottom footer.
          <div className="flex items-center gap-3">
            {mode === "chat" && demo && (
              <span className="relative flex h-1.5 w-1.5 shrink-0" aria-label="Live">
                <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-rose-400" />
              </span>
            )}
            <MarketEngagementRow
              market={market}
              variant="compact"
              hideReply
              layout="cluster"
            />
          </div>
        ) : (
          mode === "chat" && demo && (
            <span className="inline-flex items-center gap-1 text-[9px] uppercase font-extrabold tracking-wider text-ink-300">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-rose-400" />
              </span>
              Live
            </span>
          )
        )}
      </div>

      {mode === "chat" ? (
        <LiveChatBody
          // The token's REAL chat room (D10) — the dock ticket's and
          // /c/[mint]'s thread, not a local-only composer.
          roomKey={tokenChatRoomKey(launch.mint, launch.kind === "max")}
          market={market}
          hideEngagement
          renderItemMenu={(msg) => {
            // Host-only invite actions — appended to the row's existing
            // Pin / Send-via-DM pair. Skipped on the current user's own
            // ("you") messages. This Live Chat row menu is the only place
            // audience members get invited up to the stage.
            const canInvite = !!onInviteToStage && msg.kind !== "you";
            const invitee: StageInvitee = {
              userId: `livechat:${msg.username}`,
              username: msg.username,
              displayName: msg.username,
              avatarUrl:
                msg.avatarUrl ?? (demo ? pravatarFor(msg.username, 80) : null),
            };
            return (
              <ItemActionsMenu
                label={`@${msg.username}`}
                actions={[
                  {
                    label: "Pin",
                    icon: PinIcon,
                    onClick: () =>
                      pin({
                        id: `comment:${msg.id}`,
                        kind: "comment",
                        label: `@${msg.username}`,
                        sublabel: msg.text,
                        data: msg,
                      }),
                  },
                  {
                    label: "Send via DM",
                    icon: Send,
                    onClick: () =>
                      shareViaDM({
                        title: `@${msg.username}`,
                        subtitle: "Live chat message",
                        avatarUrl:
                          msg.avatarUrl ??
                          (demo ? pravatarFor(msg.username, 80) : undefined),
                        message: `From $${launch.ticker} live chat — @${msg.username}: “${msg.text}”`,
                      }),
                  },
                  ...(canInvite
                    ? [
                        {
                          label: "Invite to speak",
                          icon: Mic,
                          onClick: () => onInviteToStage!(invitee, "speaker"),
                        },
                        {
                          label: "Invite to co-host",
                          icon: UserPlus,
                          onClick: () => onInviteToStage!(invitee, "cohost"),
                        },
                      ]
                    : []),
                ]}
              />
            );
          }}
        />
      ) : (
        <div className="flex-1 min-h-0">
          {secondTab === "trending" ? (
            <TrendingTokensList />
          ) : (
            <CalloutsList launch={launch} />
          )}
        </div>
      )}

      {/* Engagement footer — pinned across both tabs. The internal
          LiveChatBody engagement row is suppressed via hideEngagement
          so the strip doesn't render twice on the chat tab. Skipped
          entirely when the strip has been folded into the header
          (engagementPlacement === "header"). */}
      {engagementPlacement === "footer" && (
        <div className="shrink-0 border-t border-ink-800 bg-ink-950/80 px-4 py-3">
          <MarketEngagementRow market={market} hideReply />
        </div>
      )}
      {dmModal}
    </>
  );
}

/* ── Trending tokens (platform-wide) ─────────────────────────── */

// Compact leaderboard of the platform's tokens, ranked by 24h volume.
// Reads the same FAKE_SIGMA_LAUNCHES dataset the rest of the launchpad
// uses, so it stays in sync with whatever's live/listed. Exported so the
// live Trading View can render it in its main-area "Trending" data view
// (the dropdown), not just inside this chat panel's second tab.
export function TrendingTokensList() {
  const demo = useDemoMode();
  const trending = useMemo(
    () =>
      // Fixture universe — the viewer's demo switch only (see DexTokenList).
      !demo
        ? []
        : [...FAKE_SIGMA_LAUNCHES]
        .sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)
        .slice(0, 12),
    [demo]
  );
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const { pin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex flex-col gap-1.5 px-3 py-3">
        {trending.length === 0 && (
          <p className="px-1 py-8 text-center text-[12px] text-ink-500">
            No trending tokens yet.
          </p>
        )}
        {trending.map((t, i) => {
          const up = t.change24h >= 0;
          return (
            <div
              key={t.mint}
              className="flex items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors px-3.5 py-2.5"
              title={`${t.name} ($${t.ticker})`}
            >
              <span className="text-[10px] font-extrabold tabular-nums text-ink-500 w-5 text-right shrink-0">
                {i + 1}
              </span>
              {t.imageUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={t.imageUrl}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  decoding="async"
                  className="shrink-0 rounded-md object-cover bg-ink-900"
                  style={{ width: 40, height: 40 }}
                />
              ) : (
                <div
                  className="shrink-0 grid place-items-center rounded-md bg-ink-900 text-[20px]"
                  style={{ width: 40, height: 40 }}
                  aria-hidden
                >
                  {t.emoji}
                </div>
              )}
              <div className="min-w-0 flex-1 flex flex-col leading-tight">
                <span className="text-[13px] font-extrabold text-white truncate">
                  ${t.ticker}
                </span>
                <span className="text-[11px] text-ink-400 truncate mt-0.5">
                  {t.name}
                </span>
              </div>
              <div className="shrink-0 text-right leading-tight">
                <div className="text-[13px] font-extrabold tabular-nums text-white">
                  ${formatTrendingMcap(t.marketCapUsd)}
                </div>
                <div
                  className={cn(
                    "text-[11px] font-extrabold tabular-nums mt-0.5",
                    up ? "text-green-300" : "text-rose-300"
                  )}
                  style={{
                    textShadow: up
                      ? "0 0 5px rgba(74,222,128,0.45)"
                      : "0 0 5px rgba(251,113,133,0.45)",
                  }}
                >
                  {up ? "+" : ""}
                  {t.change24h.toFixed(1)}%
                </div>
              </div>
              {/* Repost / Quote-post this token — same affordance as the
                  Recent Trades / Holders / Callouts rows. Quote-posting
                  surfaces the token as a Q-card on the timeline. */}
              <RepostEntryMenu
                label={`$${t.ticker}`}
                onRepost={() => repost(t)}
                onQuote={() => openQuote(t)}
                onReact={() => openReact(t)}
              />
              <ItemActionsMenu
                label={`$${t.ticker}`}
                onPin={() =>
                  pin({
                    id: `token:${t.mint}`,
                    kind: "token",
                    label: `$${t.ticker}`,
                    sublabel: t.name,
                    // Carry the trending rank so the pinned bubble can
                    // show "#N Trending" fine print.
                    data: { ...t, trendingRank: i + 1 },
                  })
                }
                onSendDM={() =>
                  shareViaDM({
                    title: `$${t.ticker}`,
                    subtitle: `${t.name} · MC $${formatTrendingMcap(t.marketCapUsd)}`,
                    avatarUrl: t.imageUrl ?? undefined,
                    emoji: t.emoji,
                    message: `Check out $${t.ticker} (${t.name}) — MC $${formatTrendingMcap(
                      t.marketCapUsd
                    )}, ${t.change24h >= 0 ? "+" : ""}${t.change24h.toFixed(1)}% 24h`,
                  })
                }
              />
            </div>
          );
        })}
      </div>
      <div className="px-3 py-2 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
        Trending · top {trending.length} by 24h volume
      </div>
      {composer}
      {dmModal}
    </div>
  );
}

function formatTrendingMcap(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
