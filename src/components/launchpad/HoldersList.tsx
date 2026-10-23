"use client";

import Link from "next/link";

// HoldersList — scrollable holder directory for a token. Extracted
// from TokenChatHoldersPanel so it can be reused in the non-live
// Trading View's data dropdown (Recent Trades / Holders / Callouts).
//
// Each row: rank · real-looking PFP · @handle / wallet · % held ·
// USD value · recent delta, plus a repost icon that lets the user
// repost / quote-post that specific holder.
//
// Mock data is generated deterministically from the mint so the same
// token always renders the same cohort across reloads.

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
import type { FakeSigmaLaunch } from "./fakeLaunches";
import { useDemoMode } from "@/components/beta/DemoModeContext";

interface MockHolder {
  rank: number;
  wallet: string;
  username: string | null;
  pct: number;
  usdValue: number;
  recentDeltaUsd: number | null;
  recentDeltaPct: number | null;
}

export function HoldersList({
  launch,
  compact = false,
  repostInMenu = false,
  hideWallets = false,
  renderHandleSuffix,
  contributionUsdTotal,
}: {
  launch: FakeSigmaLaunch;
  /** Denser rows (smaller art, tighter padding) for fixed-height hosts —
   *  the dock semi-modal's 151px bubble shows three full eyelines with
   *  this on. Default off: every shipped mount is byte-identical. */
  compact?: boolean;
  /** Fold the row's ⇄ (Repost / Quote Post / React) into the ⋮ menu and
   *  drop the separate repost icon — the dock semi-modal's bubble rows
   *  (founder 2026-08-23, the Trades/Callouts r34 rule). Default off:
   *  every shipped mount is byte-identical. */
  repostInMenu?: boolean;
  /** Founder 2026-08-23 (pre-sale Backers): no wallet addresses in the
   *  bubbles — rows are SOCIAL. Handle rows drop the wallet beside the
   *  @handle; a walletless demo row borrows a cast handle (deterministic)
   *  instead of printing an address. Default off. */
  hideWallets?: boolean;
  /** Rendered immediately RIGHT of a row's @handle (founder 2026-08-23:
   *  affiliate/Δ badges beside every handle — the CalloutsList seam,
   *  verbatim). Wallet-only rows have no handle to key, so they render
   *  nothing. Default absent: every shipped mount is byte-identical. */
  renderHandleSuffix?: (username: string) => React.ReactNode;
  /** PRE-SALE BACKERS MODE (founder 2026-08-24): pass the raise total in
   *  USD and every row's figure becomes the ACTUAL DOLLARS CONTRIBUTED —
   *  the backer's share of the real raise — replacing the price-derived
   *  position value (pre-market price is 0, so that printed a false
   *  \$0.00) and the seeded PnL line (meaningless before a market
   *  exists; it also left some rows with no metric at all). null = the
   *  oracle hasn't priced the raise → figures are WITHHELD ("—"), never
   *  fabricated. Undefined (every shipped mount): byte-identical rows. */
  contributionUsdTotal?: number | null;
}) {
  // The holder cohort is fabricated (fake @handles / wallets). Generate it
  // only with the viewer's demo switch on; otherwise an honest placeholder
  // (below) until on-chain holder indexing lands rather than impersonating
  // holders.
  const demo = useDemoMode();
  const holders = useMemo(
    () =>
      demo ? generateMockHolders(launch.mint, 24, launch.marketCapUsd) : [],
    [launch.mint, launch.marketCapUsd, demo]
  );
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const { pin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();

  if (holders.length === 0) {
    return (
      <div className="h-full flex items-center justify-center px-6 py-10 text-center">
        <div className="text-xs text-ink-400 max-w-[16rem]">
          Holder data comes online once on-chain indexing is live for this
          token.
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          "flex flex-col gap-1.5",
          compact ? "px-2.5 py-1.5" : "px-3 py-3"
        )}
      >
        {holders.map((h) => {
          // hideWallets: every row is social — a nameless cohort row borrows
          // a cast handle seeded off its wallet (deterministic, demo-only).
          const username =
            h.username ??
            (hideWallets
              ? HOLDER_NAMES[
                  h.wallet.split("").reduce((a, ch) => a + ch.charCodeAt(0), 0) %
                    HOLDER_NAMES.length
                ]
              : null);
          const handle = username ? `@${username}` : null;
          const shortWallet = `${h.wallet.slice(0, 4)}…${h.wallet.slice(-4)}`;
          const up = (h.recentDeltaUsd ?? 0) >= 0;
          return (
            <div
              key={h.wallet}
              className={cn(
                "flex items-center rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors",
                compact ? "gap-2 px-2.5 py-1" : "gap-3 px-3.5 py-2.5"
              )}
              title={hideWallets ? `#${h.rank}` : `#${h.rank} · ${h.wallet}`}
            >
              <span className="text-[10px] font-extrabold tabular-nums text-ink-500 w-5 text-right shrink-0">
                {h.rank}
              </span>
              {/* The graphic links to the holder's profile when the handle
                  is a REAL Sigma account (beta item 7); a cast handle
                  borrowed off the wallet in hideWallets mode has no profile
                  behind it and stays a plain image. */}
              {h.username ? (
                <Link
                  href={`/profile/${h.username}`}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`@${h.username}'s profile`}
                  className="shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400"
                  data-testid="avatar-profile-link"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={pravatarFor(username ?? h.wallet, 80)}
                    alt=""
                    aria-hidden
                    loading="lazy"
                    decoding="async"
                    className="block rounded-md object-cover bg-ink-900"
                    style={
                      compact
                        ? { width: 28, height: 28 }
                        : { width: 40, height: 40 }
                    }
                  />
                </Link>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={pravatarFor(username ?? h.wallet, 80)}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  decoding="async"
                  className="shrink-0 rounded-md object-cover bg-ink-900"
                  style={
                    compact
                      ? { width: 28, height: 28 }
                      : { width: 40, height: 40 }
                  }
                />
              )}
              {/* Identity — @handle to the LEFT of the abbreviated
                  wallet (when known), with % held on the subline. */}
              <div className="min-w-0 flex-1 flex flex-col leading-tight">
                <div className="flex items-baseline gap-2 min-w-0">
                  {handle ? (
                    <>
                      <span className="text-[13px] font-extrabold text-white truncate">
                        {handle}
                      </span>
                      {renderHandleSuffix?.(handle.replace(/^@/, ""))}
                      {!hideWallets && (
                        <span className="text-[11px] font-mono text-ink-500 shrink-0">
                          {shortWallet}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-[13px] font-extrabold font-mono text-white truncate">
                      {shortWallet}
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-ink-400 tabular-nums mt-0.5">
                  {h.pct.toFixed(2)}%{" "}
                  {contributionUsdTotal !== undefined ? "of raise" : "held"}
                </span>
              </div>
              {/* Right column: position value + recent move — or, in
                  pre-sale backers mode, the ACTUAL dollars contributed
                  (share of the real raise; no PnL — nothing trades yet). */}
              <div className="shrink-0 text-right leading-tight">
                <div className="text-[13px] font-extrabold tabular-nums text-white">
                  {contributionUsdTotal !== undefined
                    ? contributionUsdTotal != null
                      ? `$${formatCompact((h.pct / 100) * contributionUsdTotal)}`
                      : "—"
                    : `$${formatCompact(h.usdValue)}`}
                </div>
                {contributionUsdTotal !== undefined ? (
                  <div className="text-[10px] font-semibold text-ink-500 mt-0.5">
                    contributed
                  </div>
                ) : h.recentDeltaUsd !== null ? (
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
                    {up ? "+" : "-"}${formatCompact(Math.abs(h.recentDeltaUsd))}
                    <span className="ml-1 opacity-85">
                      {h.recentDeltaPct! >= 0 ? "+" : ""}
                      {h.recentDeltaPct!.toFixed(1)}%
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-ink-600 mt-0.5">—</div>
                )}
              </div>
              {!repostInMenu && (
                <RepostEntryMenu
                  label={handle ?? shortWallet}
                  onRepost={() => repost(launch)}
                  onQuote={() => openQuote(launch)}
                  onReact={() => openReact(launch)}
                />
              )}
              {(() => {
                const contribLabel =
                  contributionUsdTotal != null
                    ? `$${formatCompact((h.pct / 100) * contributionUsdTotal)}`
                    : "—";
                const onPin = () =>
                  pin({
                    id: `holder:${h.wallet}`,
                    kind: "holder",
                    label: handle ?? shortWallet,
                    sublabel:
                      contributionUsdTotal !== undefined
                        ? `${h.pct.toFixed(2)}% of raise`
                        : `${h.pct.toFixed(2)}% held`,
                    data: h,
                  });
                const onSendDM = () =>
                  shareViaDM({
                    title: handle ?? shortWallet,
                    subtitle:
                      contributionUsdTotal !== undefined
                        ? `${contribLabel} contributed · ${h.pct.toFixed(2)}% of raise`
                        : `${h.pct.toFixed(2)}% held · $${formatCompact(h.usdValue)}`,
                    avatarUrl: pravatarFor(h.username ?? h.wallet, 80),
                    message:
                      contributionUsdTotal !== undefined
                        ? `${handle ?? shortWallet} contributed ${contribLabel} to the $${launch.ticker} pre-sale (${h.pct.toFixed(2)}% of the raise)`
                        : `${handle ?? shortWallet} holds ${h.pct.toFixed(2)}% of $${launch.ticker} ($${formatCompact(h.usdValue)})`,
                  });
                return repostInMenu ? (
                  <ItemActionsMenu
                    label={handle ?? shortWallet}
                    actions={[
                      { label: "Repost", icon: Repeat2, onClick: () => repost(launch) },
                      { label: "Quote Post", icon: Quote, onClick: () => openQuote(launch) },
                      { label: "React", icon: PictureInPicture2, onClick: () => openReact(launch) },
                      { label: "Pin", icon: PinIcon, onClick: onPin },
                      { label: "Send via DM", icon: Send, onClick: onSendDM },
                    ]}
                  />
                ) : (
                  <ItemActionsMenu label={handle ?? shortWallet} onPin={onPin} onSendDM={onSendDM} />
                );
              })()}
            </div>
          );
        })}
      </div>
      <div className="px-3 py-2 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
        Top {holders.length} holders · ${launch.ticker}
      </div>
      {composer}
      {dmModal}
    </div>
  );
}

/* ── Mock data generator ────────────────────────────────────── */

export const HOLDER_NAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
  "ToastGato",
  "Reflecting-Gravity",
  "shadowx",
  "delta_one",
  "kyber_blue",
  "ramen_eth",
  "papa_solana",
  "mufasathegreat",
  "diorwgmi",
  "inyourwalls",
];

function generateMockHolders(
  mint: string,
  count: number,
  marketCapUsd: number
): MockHolder[] {
  let seed = 0;
  for (let i = 0; i < mint.length; i++) {
    seed = (seed * 31 + mint.charCodeAt(i)) | 0;
  }
  if (seed === 0) seed = 0xc0ffee;
  function next(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return ((seed >>> 0) % 1_000_000) / 1_000_000;
  }
  const walletAlphabet =
    "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  function genWallet(): string {
    let out = "";
    for (let i = 0; i < 44; i++) {
      out += walletAlphabet[Math.floor(next() * walletAlphabet.length)];
    }
    return out;
  }
  const raw: number[] = [];
  for (let i = 0; i < count; i++) {
    raw.push(Math.pow(1 - i / count, 1.6) * (0.5 + next() * 0.8));
  }
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const topShare = 0.55 + next() * 0.1;
  const out: MockHolder[] = [];
  for (let i = 0; i < count; i++) {
    const pct = (raw[i] / rawSum) * topShare * 100;
    const hasUsername = next() > 0.35;
    const username = hasUsername
      ? HOLDER_NAMES[Math.floor(next() * HOLDER_NAMES.length)]
      : null;
    const wallet = genWallet();
    const usdValue = (pct / 100) * marketCapUsd;
    const hasDelta = next() > 0.45;
    let recentDeltaUsd: number | null = null;
    let recentDeltaPct: number | null = null;
    if (hasDelta) {
      const direction = next() > 0.4 ? 1 : -1;
      const moveFraction = 0.05 + next() * 0.5;
      recentDeltaUsd = direction * usdValue * moveFraction;
      recentDeltaPct = direction * moveFraction * 100;
    }
    out.push({
      rank: i + 1,
      wallet,
      username,
      pct,
      usdValue,
      recentDeltaUsd,
      recentDeltaPct,
    });
  }
  return out;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(2);
}
