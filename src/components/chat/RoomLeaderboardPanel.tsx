"use client";

// RoomLeaderboardPanel — the Docking Station's "Leaderboard" tab for a
// chat room. Founder 2026-08-18 v2: styled like the Sigma Syndicates
// board — ranks 1–3 wear the hollow tilted gold/silver/bronze crowns
// with the italic 1ST/2ND/3RD marks (the SyndicatesBoard rank-cell
// grammar verbatim), values in the board's green-300/rose-300 mono
// glow — plus an ✕ in the top-right to clear the panel from the dock.

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Copy,
  Crown,
  ExternalLink,
  Megaphone,
  MoreVertical,
  Plus,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { formatCompact } from "@/lib/communities/format";
import { useShareDM } from "@/components/launchpad/useShareDM";

// The SyndicatesBoard tones (local redeclaration per the house pattern).
const MEDAL_TONES = [
  {
    rank: "text-yellow-400",
    label: "1ST",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(250,204,21,0.6))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(250,204,21,0.6)",
  },
  {
    rank: "text-zinc-200",
    label: "2ND",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(228,228,231,0.5))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(228,228,231,0.5)",
  },
  {
    rank: "text-amber-500",
    label: "3RD",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(217,119,6,0.55))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(217,119,6,0.55)",
  },
] as const;

export interface RoomActivityRow {
  id: string;
  kind: "buy" | "sell" | "call";
  handle: string;
  /** e.g. "12.4K $GRIND · ◎2.1" or "called $GRIND @ $12.8M MC". */
  headline: string;
  /** e.g. "2m ago". */
  time: string;
}

const MENU_PANEL_CLASS =
  "z-30 w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]";
const MENU_ITEM_CLASS =
  "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]";

export interface RoomLeaderRow {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** Right-aligned value, pre-formatted (e.g. "12.4%" / "+$402,061.07"). */
  value: string;
  /** Sub-label under the value (e.g. "held" / "7d PnL"). A node is
   *  accepted (dock semi round 32b) so a host can tint part of it — the
   *  holders drawer prints "64.0M · +$32.9M" with the PnL in green/rose. */
  valueSub?: ReactNode;
  /** Additive (dock semi round 32): replaces the "@handle" sub-line for
   *  the rare holder with no Sigma identity (prints the wallet). */
  sub?: string;
  /** Additive (dock semi Predictions): rendered right after the display
   *  name — the trader's affiliate / Δ badges. */
  nameSuffix?: ReactNode;
  /** The row's own link — the ⋮ "Copy link" target (the holder's Sigma
   *  profile). Set on the panel's REAL holder rows; a row without one
   *  offers no Copy link. */
  href?: string;
  /** The holder's full owner wallet — the ⋮ "Copy wallet" target for a real
   *  holder with no Sigma identity (the row prints it truncated). */
  wallet?: string;
}

export interface DevWalletFooter {
  /** Truncated for display; the full value rides in title/href. */
  address: string;
  /** Solscan destination (account page for a real dev wallet, the token
   *  page for demo mints). */
  href: string;
  holds: string;
  /** Creator-viewing-own-room extra (founder 2026-08-18): fees paid. */
  feesPaid?: string;
  /** Full contract address — the footer's copy button target. */
  contractAddress: string;
}

export function RoomLeaderboardPanel({
  title,
  subtitle,
  rows,
  holdersMint,
  onClose,
  devWallet,
  activity,
  composeCall,
  hideHeader = false,
}: {
  title: string;
  subtitle: string;
  rows: RoomLeaderRow[];
  /** Founder vision 2026-08-27: when set, the panel fetches the REAL top
   *  holders (/api/launchpad/[mint]/holders — chain-read, Sigma-identity
   *  resolved) and swaps them in over the passed rows. Demo-cohort mints
   *  and failed chain reads keep the passed rows — the honest split. */
  holdersMint?: string | null;
  /** Additive (dock semi round 32): the host draws its own header (the
   *  dock's bottom drawers carry their own title + ✕); the list and
   *  footer render unchanged. Default off = the shipped panel. */
  hideHeader?: boolean;
  /** ✕ top-right — hands the Docking Station back to its module stack. */
  onClose?: () => void;
  /** Persistent ~40px footer band: the token's dev-wallet metrics +
   *  Solscan. The list scrolls independently above it. */
  devWallet?: DevWalletFooter;
  /** Token activity for the bottom section — Buys & Sells ⇄ Calls
   *  toggle (founder 2026-08-18). Omitted (syndicates) → no section. */
  activity?: { buysSells: RoomActivityRow[]; calls: RoomActivityRow[] };
  /** Founder direction change 2026-08-18: an INLINE pre-filled call
   *  composer as the bottom window's DEFAULT tab — no blacked-out modal.
   *  Posting drops the call into the Calls tab optimistically. */
  composeCall?: {
    ticker: string;
    name: string;
    imageUrl: string | null;
    viewerHandle: string | null;
  };
}) {
  // Real top holders override (holdersMint prop): one fetch per mint;
  // null = keep the passed rows. Amounts print compact under the pct,
  // wallet-only holders print their wallet via the `sub` slot.
  const [realRows, setRealRows] = useState<RoomLeaderRow[] | null>(null);
  // Where the holder read stands, so an empty list never reads as "no
  // holders" while it is still loading or after it failed.
  const [holdersState, setHoldersState] = useState<
    "idle" | "pending" | "failed" | "done"
  >("idle");
  useEffect(() => {
    setRealRows(null);
    if (!holdersMint) {
      setHoldersState("idle");
      return;
    }
    setHoldersState("pending");
    let stop = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/launchpad/${encodeURIComponent(holdersMint)}/holders`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          if (!stop) setHoldersState("failed");
          return;
        }
        const data = (await res.json()) as {
          holders?: {
            owner: string | null;
            tokenAccount: string;
            amount: number;
            pct: number;
            handle: string | null;
            displayName: string | null;
            avatarUrl: string | null;
          }[];
          error?: string;
        };
        if (stop) return;
        setHoldersState(data.error || !data.holders ? "failed" : "done");
        if (data.error || !data.holders || data.holders.length === 0) return;
        const short = (s: string) =>
          s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
        const origin = window.location.origin;
        setRealRows(
          data.holders.map((h) => ({
            handle: h.handle ?? "",
            displayName:
              h.displayName ??
              (h.handle ? `@${h.handle}` : short(h.owner ?? h.tokenAccount)),
            avatarUrl: h.avatarUrl,
            value: `${h.pct.toFixed(1)}%`,
            valueSub: formatCompact(h.amount),
            sub: h.handle ? undefined : short(h.owner ?? h.tokenAccount),
            href: h.handle
              ? `${origin}/profile/${encodeURIComponent(h.handle)}`
              : undefined,
            wallet: h.handle ? undefined : (h.owner ?? undefined),
          }))
        );
      } catch {
        /* chain read failed — passed rows stay. */
        if (!stop) setHoldersState("failed");
      }
    })();
    return () => {
      stop = true;
    };
  }, [holdersMint]);
  const listRows = realRows ?? rows;
  /** Real rows are the chain read's (realRows): Sigma identities resolved
   *  server-side from real owner wallets. Host-passed rows may be the demo
   *  cohort or fabricated filler, so they never get a real action — a DM to
   *  a seeded persona would 404, and a fixture must never reach a real
   *  person's inbox. */
  const rowsAreReal = realRows !== null;
  /** The viewer's own handle (the call composer's), so their own row never
   *  offers to DM themselves. */
  const viewerHandle = composeCall?.viewerHandle?.toLowerCase() ?? null;

  const [shareFor, setShareFor] = useState<string | null>(null);
  // Rows near the BOTTOM of the list scroller clip a downward menu
  // (overflow clips both axes) — measure at open time and flip UP there.
  const [shareUp, setShareUp] = useState(false);
  const [activityMode, setActivityMode] = useState<
    "call" | "calls" | "buysSells"
  >(composeCall ? "call" : "buysSells");
  const [thesis, setThesis] = useState("");
  const [postedCalls, setPostedCalls] = useState<RoomActivityRow[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  };

  // ── EVERY ROW ACTION IS REAL, OR IT IS NOT OFFERED ──
  // The ⋮ used to offer Repost / Quote post / Send via DM / Copy link, and
  // all four only toasted a success — nothing was posted, sent or copied.
  // What is left is what can be done:
  //   • Send via DM → the holder themselves (a real Sigma account on a real
  //     row), through the real DM composer; success shows only after the
  //     conversation + message POSTs both succeed.
  //   • Copy link   → the holder's profile URL (Copy wallet → the full owner
  //     wallet, for a holder with no Sigma account), through
  //     navigator.clipboard with an honest failure toast.
  // Repost / Quote have no post shape for a holder row yet, so they are gone
  // rather than faked.
  const { shareViaDM, dmModal } = useShareDM();
  const [dmBusy, setDmBusy] = useState(false);
  async function dmHolder(r: RoomLeaderRow, rank: number) {
    if (dmBusy || !r.handle) return;
    setDmBusy(true);
    try {
      // The holders read carries the handle, not the user id the DM API
      // needs: resolve it exactly (the profile lookup is an exact match).
      const res = await fetch(
        `/api/users/${encodeURIComponent(r.handle)}/profile`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        showToast(
          res.status === 404
            ? `Couldn't find @${r.handle} on Sigma.`
            : "Couldn't open the DM — try again."
        );
        return;
      }
      const data = (await res.json()) as {
        profile?: {
          id?: string;
          username?: string;
          displayName?: string | null;
          avatarUrl?: string | null;
        };
      };
      const p = data.profile;
      if (!p?.id || !p.username) {
        showToast("Couldn't open the DM — try again.");
        return;
      }
      shareViaDM({
        title: r.displayName,
        subtitle: `#${rank} · ${r.value} · ${subtitle}`,
        avatarUrl: r.avatarUrl ?? undefined,
        emoji: "🏆",
        recipient: {
          id: p.id,
          username: p.username,
          displayName: p.displayName ?? null,
          avatarUrl: p.avatarUrl ?? null,
        },
        message: `You're #${rank} on the ${title} (${r.value}) 🏆${
          typeof window !== "undefined" ? `\n${window.location.href}` : ""
        }`,
      });
    } catch {
      showToast("Couldn't open the DM — try again.");
    } finally {
      setDmBusy(false);
    }
  }
  async function copyToClipboard(value: string, done: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast(done);
    } catch {
      showToast("Couldn't copy — clipboard blocked.");
    }
  }
  return (
    <section className="flex h-full flex-col overflow-hidden">
      {!hideHeader && (
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2.5 pt-3">
        {/* The station's + seat stays visible over this panel (founder
            2026-08-18): it returns to the module stack, where the full
            add-module flow lives. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to dock modules"
          title="Dock modules"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>
        <span className="ml-1 text-[13px] font-extrabold tracking-tight text-white">
          {title}
        </span>
        <span className="ml-auto text-[10.5px] font-semibold text-ink-500">
          {subtitle}
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Clear leaderboard from the Docking Station"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        )}
      </div>
      )}
      {/* Contained list — side borders + padding so rows never drift to
          the panel edges; scrolls independently above the footer. */}
      {/* No container bubble either: rows sit on the panel's own ground, so
          there is ONE surface here instead of three (panel → box → row). */}
      <div className="mx-2.5 my-2 max-h-[524px] min-h-0 flex-1 overflow-hidden rounded-xl">
      <ol className="h-full space-y-1.5 overflow-y-auto p-2">
        {/* Empty list with a holder read (the switch off leaves no demo
            cohort under it): say where the read stands, rather than an
            empty box that reads as a broken panel. "No holders" only once
            the read came back empty; a host that passes no holdersMint
            owns its own loading/empty states. */}
        {listRows.length === 0 && holdersMint && (
          <li className="px-2 py-3 text-[12px] text-ink-500">
            {holdersState === "failed"
              ? "Holders couldn't be read right now."
              : holdersState === "done"
                ? "No holders to show yet."
                : "Loading holders…"}
          </li>
        )}
        {listRows.map((r, i) => {
          const medal = i < 3 ? MEDAL_TONES[i] : null;
          const down = r.value.startsWith("−") || r.value.startsWith("-");
          // Wallet-only real holders have handle "" — fall back to the
          // wallet sub, then the rank slot, so keys stay unique. The open ⋮
          // is keyed on this too: keyed on the bare handle, every wallet-only
          // row shared "" and one tap opened all of their menus at once.
          const rowKey = r.handle || r.sub || `row-${i}`;
          const canDm =
            rowsAreReal &&
            r.handle !== "" &&
            r.handle.toLowerCase() !== viewerHandle;
          const copy = !rowsAreReal
            ? null
            : r.href
              ? { label: "Copy link", value: r.href, done: "Link copied" }
              : r.wallet
                ? { label: "Copy wallet", value: r.wallet, done: "Wallet copied" }
                : null;
          const rowName = r.handle ? `@${r.handle}` : r.displayName;
          return (
            <li
              key={rowKey}
              // The DEX drawer's callout-bubble charcoal (founder pick).
              /* FLAT ROWS (founder 2026-10-16) — the airdrop board's
                 grammar: no per-row border, no row tint, a hover ground and
                 nothing else. The border + bg-white/[0.02] made every row a
                 bubble stacked inside another bubble. */
              className="flex items-center gap-3 rounded-xl py-2.5 pl-2.5 pr-3.5 transition-colors hover:bg-white/[0.05]"
            >
              {medal ? (
                // The Syndicates board's crown rank cell, verbatim.
                <span
                  className={cn(
                    "flex w-10 shrink-0 flex-col items-center",
                    medal.rank
                  )}
                >
                  <Crown
                    size={16}
                    strokeWidth={2.25}
                    aria-hidden
                    style={{ transform: "rotate(-14deg)", filter: medal.crownGlow }}
                  />
                  <span
                    className="mt-0.5 text-[9.5px] font-black italic leading-none tracking-[0.14em]"
                    style={{ textShadow: medal.textGlow }}
                  >
                    {medal.label}
                  </span>
                </span>
              ) : (
                <span className="w-10 shrink-0 text-center text-[12.5px] font-bold tabular-nums text-ink-500">
                  {i + 1}.
                </span>
              )}
              <Avatar
                src={r.avatarUrl}
                alt={r.displayName}
                size={34}
                className="!rounded-lg shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1 text-[13px] font-bold text-white">
                  <span className="truncate">{r.displayName}</span>
                  {r.nameSuffix}
                </span>
                <span className="block truncate text-[11px] font-semibold text-ink-500">
                  {r.sub ?? `@${r.handle}`}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span
                  className={cn(
                    "block font-mono text-[13px] font-extrabold tabular-nums",
                    down ? "text-rose-300" : "text-green-300"
                  )}
                  style={{
                    textShadow: down
                      ? "0 0 8px rgba(251,113,133,0.25)"
                      : "0 0 8px rgba(74,222,128,0.35)",
                  }}
                >
                  {r.value}
                </span>
                {r.valueSub && (
                  <span className="block text-[10px] font-semibold text-ink-500">
                    {r.valueSub}
                  </span>
                )}
              </span>
              {/* Borderless vertical ⋮ — only when the row has a real
                  action (see "EVERY ROW ACTION IS REAL" above); a row with
                  none gets no ⋮ at all, never a menu that does nothing. */}
              {(canDm || copy) && (
              <span className="relative shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    const scroller = e.currentTarget.closest("ol");
                    if (scroller) {
                      const room =
                        scroller.getBoundingClientRect().bottom -
                        e.currentTarget.getBoundingClientRect().bottom;
                      setShareUp(room < 100);
                    }
                    setShareFor(shareFor === rowKey ? null : rowKey);
                  }}
                  aria-label={`Actions for ${rowName}'s row`}
                  className="grid h-6 w-6 place-items-center rounded-[5px] text-ink-500 transition hover:bg-white/10 hover:text-white"
                >
                  <MoreVertical size={13} />
                </button>
                {shareFor === rowKey && (
                  <>
                    <button
                      type="button"
                      aria-label="Close menu"
                      onClick={() => setShareFor(null)}
                      className="fixed inset-0 z-20 cursor-default"
                      tabIndex={-1}
                    />
                    <div
                      role="menu"
                      className={cn(
                        "absolute right-0",
                        shareUp ? "bottom-7" : "top-7",
                        MENU_PANEL_CLASS
                      )}
                    >
                      {canDm && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={dmBusy}
                          onClick={() => {
                            setShareFor(null);
                            void dmHolder(r, i + 1);
                          }}
                          className={cn(MENU_ITEM_CLASS, "disabled:opacity-60")}
                        >
                          Send via DM
                        </button>
                      )}
                      {copy && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShareFor(null);
                            void copyToClipboard(copy.value, copy.done);
                          }}
                          className={MENU_ITEM_CLASS}
                        >
                          {copy.label}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </span>
              )}
              {/* Keeps the value column aligned in a real list where one row
                  (an unresolvable wallet) has nothing to offer. */}
              {rowsAreReal && !canDm && !copy && (
                <span className="w-6 shrink-0" aria-hidden />
              )}
            </li>
          );
        })}
      </ol>
      </div>

      {/* Bottom window — Call (default, inline composer) / Calls /
          Buys & Sells (founder direction change 2026-08-18). */}
      {activity && (
        <div className="mx-2.5 mb-2 shrink-0 overflow-hidden rounded-xl">
          <div className="flex items-center gap-1 border-b border-white/[0.06] p-1.5">
            {(
              [
                ...(composeCall ? ([["call", "__icon__"]] as const) : []),
                ["calls", "Recent Calls"],
                ["buysSells", "Buys & Sells"],
              ] as ReadonlyArray<readonly [typeof activityMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setActivityMode(mode)}
                aria-pressed={activityMode === mode}
                className={cn(
                  "h-7 rounded-lg px-2.5 text-[10.5px] font-extrabold transition",
                  activityMode === mode
                    ? "bg-green-500 text-black"
                    : "text-ink-400 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                {label === "__icon__" ? (
                  <Megaphone size={13} aria-label="Call" />
                ) : (
                  label
                )}
              </button>
            ))}
          </div>

          {activityMode === "call" && composeCall ? (
            /* Inline pre-filled composer — token locked in, one thesis
               line, post. */
            <div className="space-y-2 p-2.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-900 ring-1 ring-ink-700">
                  {composeCall.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={composeCall.imageUrl}
                      alt=""
                      aria-hidden
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Megaphone size={13} className="text-green-300" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">
                  Calling{" "}
                  <span className="text-green-300">${composeCall.ticker}</span>
                </span>
              </div>
              <textarea
                value={thesis}
                onChange={(e) => setThesis(e.target.value.slice(0, 180))}
                rows={3}
                placeholder={`Your thesis on $${composeCall.ticker}…`}
                aria-label="Call thesis"
                className="w-full resize-none rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-2 text-[12.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
              />
              <button
                type="button"
                disabled={thesis.trim() === ""}
                onClick={() => {
                  const row: RoomActivityRow = {
                    id: `posted-${Date.now().toString(36)}`,
                    kind: "call",
                    handle: composeCall.viewerHandle ?? "you",
                    headline: `called $${composeCall.ticker} — “${thesis.trim()}”`,
                    time: "now",
                  };
                  setPostedCalls((prev) => [row, ...prev]);
                  setThesis("");
                  setActivityMode("calls");
                  showToast(`Call posted on $${composeCall.ticker}`);
                }}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-green-500 text-[12px] font-bold text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
              >
                <Megaphone size={13} /> Post Call
              </button>
            </div>
          ) : (
            <ul className="max-h-[150px] space-y-1 overflow-y-auto p-1.5 min-[1680px]:max-h-[190px]">
              {(activityMode === "calls"
                ? [...postedCalls, ...activity.calls]
                : activity.buysSells
              ).map((a) => (
                <li
                  key={a.id}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-white/[0.05]"
                >
                  {a.kind === "call" ? (
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-green-500/10 text-green-300">
                      <Megaphone size={11} />
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "shrink-0 rounded px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider",
                        a.kind === "buy"
                          ? "bg-green-500/15 text-green-300"
                          : "bg-rose-500/15 text-rose-300"
                      )}
                    >
                      {a.kind}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-ink-200">
                    <span className="font-bold text-white">@{a.handle}</span>{" "}
                    {a.headline}
                  </span>
                  <span className="shrink-0 text-[10px] font-semibold tabular-nums text-ink-500">
                    {a.time}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {toast && (
        <div className="pointer-events-none flex justify-center pb-1">
          <span className="animate-sigma-pop-in rounded-xl border border-ink-600 bg-ink-800 px-4 py-2 text-[12px] font-semibold text-white shadow-2xl">
            {toast}
          </span>
        </div>
      )}

      {/* Dev-wallet footer — a proper bordered bubble (founder v3:
          bigger + bolder), pinned under the independently-scrolling
          list, with a copy-CA button. */}
      {devWallet && (
        <DevWalletBubble
          devWallet={devWallet}
          // M4: a copy that did not land is said in the panel's own toast,
          // with the sentence the row actions already use.
          onCopyFailed={() => showToast("Couldn't copy — clipboard blocked.")}
        />
      )}
      {dmModal}
    </section>
  );
}

function DevWalletBubble({
  devWallet,
  onCopyFailed,
}: {
  devWallet: DevWalletFooter;
  onCopyFailed: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mx-2.5 mb-3 mt-0.5 flex h-12 shrink-0 items-center gap-2.5 rounded-xl border border-ink-600 bg-ink-850 px-3.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
        <Wallet size={14} />
      </span>
      <span className="min-w-0">
        <span className="block font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
          Dev wallet
        </span>
        <span className="flex items-center gap-2">
          <span
            className="truncate font-mono text-[12px] font-bold text-white"
            title={devWallet.address}
          >
            {devWallet.address}
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard
                .writeText(devWallet.contractAddress)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                })
                .catch(onCopyFailed);
            }}
            aria-label="Copy contract address"
            title="Copy contract address"
            className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            {copied ? (
              <Check size={11} className="text-green-300" />
            ) : (
              <Copy size={11} />
            )}
          </button>
        </span>
      </span>
      <span className="shrink-0 text-[12px] font-extrabold tabular-nums text-green-300">
        {devWallet.holds}
      </span>
      {devWallet.feesPaid && (
        <span className="shrink-0 text-[12px] font-bold tabular-nums text-ink-200">
          · fees {devWallet.feesPaid}
        </span>
      )}
      <a
        href={devWallet.href}
        target="_blank"
        rel="noreferrer"
        className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-ink-600 bg-ink-800 px-2.5 text-[12px] font-bold text-white transition hover:border-green-400/50 hover:text-green-300"
      >
        Solscan <ExternalLink size={12} />
      </a>
    </div>
  );
}
