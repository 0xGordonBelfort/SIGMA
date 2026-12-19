"use client";

// AgentDashboardModal — the creator-only Tokenized Agent dashboard. Opened
// by clicking the Agent bubble in a launch modal's pinned area (only the
// token's creator ever sees that bubble). Styled to mirror the Super Chats
// modal (SuperChatComposer): a centered `fixed inset-0 z-…` overlay with a
// `max-w-md rounded-3xl border bg-black` card.
//
// Contents (per spec): agent status, a live activity feed, stats (total
// received, tokens burned, …), and controls (buyback %, pause/resume,
// withdraw funds).
//
// ⚠️ EXECUTION BOUNDARY: pause/resume + buyback% are real, persisted
// (PATCH /api/launchpad/agent/config). The fund-moving controls — manual
// Buyback and Withdraw — call /api/launchpad/agent/action, which is a
// NON-EXECUTING seam: it checks ownership and records intent but moves no
// funds (no spend key is custodied; the on-chain path doesn't exist yet).
// The UI surfaces that plainly rather than implying funds moved. The
// activity feed below is illustrative seed data (no live indexer yet), shown
// only with the viewer's demo switch on; otherwise it says nothing is
// recorded yet.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Flame,
  Loader2,
  Pause,
  Play,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/ui/toast";
import type { AgentDashboard } from "@/lib/launchpad/agent";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { useDemoMode } from "@/components/beta/DemoModeContext";

interface AgentDashboardModalProps {
  open: boolean;
  onClose: () => void;
  mint: string;
  ticker: string;
}

export function AgentDashboardModal({
  open,
  onClose,
  mint,
  ticker,
}: AgentDashboardModalProps) {
  // USD-first: the received total is stated in dollars at the live rate.
  const { price: agentSolUsd } = useSolUsd();
  const [data, setData] = useState<AgentDashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whether a control mutation is in flight (disables the buttons).
  const [saving, setSaving] = useState(false);
  // Result note from a fund-moving seam action — shown inline so the
  // creator sees exactly what did (not) happen.
  const [seamNote, setSeamNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Local draft of the buyback slider so dragging is smooth; committed to
  // the server on release.
  const [buybackDraft, setBuybackDraft] = useState(50);

  useEffect(() => {
    if (!open) {
      setData(null);
      setError(null);
      setSeamNote(null);
      setCopied(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/launchpad/agent/dashboard?mint=${encodeURIComponent(mint)}`, {
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          throw new Error(d.error ?? `HTTP ${r.status}`);
        }
        return r.json();
      })
      .then((d) => {
        if (cancelled) return;
        setData(d.agent);
        setBuybackDraft(d.agent.buybackPct);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mint]);

  const patchConfig = useCallback(
    async (body: { paused?: boolean; buybackPct?: number }) => {
      setSaving(true);
      setError(null);
      try {
        const r = await fetch("/api/launchpad/agent/config", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mint, ...body }),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          throw new Error(d.error ?? `HTTP ${r.status}`);
        }
        const d = await r.json();
        setData(d.agent);
        setBuybackDraft(d.agent.buybackPct);
      } catch (e: any) {
        setError(e?.message ?? "Update failed");
      } finally {
        setSaving(false);
      }
    },
    [mint]
  );

  const runAction = useCallback(
    async (action: "buyback" | "withdraw") => {
      setSaving(true);
      setSeamNote(null);
      setError(null);
      try {
        const r = await fetch("/api/launchpad/agent/action", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mint, action }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
        setSeamNote(d.result?.note ?? "No action taken.");
      } catch (e: any) {
        setError(e?.message ?? "Action failed");
      } finally {
        setSaving(false);
      }
    },
    [mint]
  );

  const demo = useDemoMode();
  const activity = useMemo(() => seedActivity(mint, demo), [mint, demo]);

  if (!open) return null;

  const paused = data?.status === "paused";

  return (
    <div
      className="fixed inset-0 z-[160] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[88vh] overflow-y-auto no-scrollbar rounded-3xl border border-ink-500 bg-ink-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight inline-flex items-center gap-2">
            <span
              className="grid place-items-center h-7 w-7 rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/40 text-fuchsia-200"
              aria-hidden
            >
              <Bot size={16} />
            </span>
            ${ticker} Agent
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="px-5 py-12 flex items-center justify-center text-ink-400">
            <Loader2 size={20} className="animate-spin" />
          </div>
        ) : error && !data ? (
          <div className="px-5 py-10 text-center text-[13px] text-rose-300">
            {error === "FORBIDDEN"
              ? "Only the token creator can view the agent."
              : error === "NO_AGENT"
                ? "This token has no Tokenized Agent."
                : `Couldn't load the agent (${error}).`}
          </div>
        ) : data ? (
          <div className="px-5 pb-5 space-y-4">
            {/* Status row */}
            <div className="flex items-center justify-between rounded-2xl border border-ink-700 bg-ink-900/50 px-4 py-3">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    paused ? "bg-amber-400" : "bg-green-400 animate-pulse"
                  )}
                />
                <span className="text-[13px] font-bold text-white">
                  {paused ? "Paused" : "Active"}
                </span>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => patchConfig({ paused: !paused })}
                className={cn(
                  "inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-bold transition disabled:opacity-50",
                  paused
                    ? "bg-green-500/15 border border-green-400/40 text-green-300 hover:bg-green-500/25"
                    : "bg-amber-500/15 border border-amber-400/40 text-amber-300 hover:bg-amber-500/25"
                )}
              >
                {paused ? <Play size={13} /> : <Pause size={13} />}
                {paused ? "Resume" : "Pause"}
              </button>
            </div>

            {/* Deposit address */}
            <div className="rounded-2xl border border-fuchsia-400/30 bg-fuchsia-500/5 px-4 py-3">
              <div className="text-[10px] uppercase tracking-wider font-bold text-fuchsia-200/80 mb-1.5 inline-flex items-center gap-1.5">
                <Wallet size={11} /> Agent deposit address
              </div>
              {data.depositAddress ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(data.depositAddress!)
                        .then(() => {
                          setCopied(true);
                          window.setTimeout(() => setCopied(false), 1500);
                        })
                        // M4: a copy that did not land is said. This is an
                        // address people paste into a send field.
                        .catch(() => toast("Couldn't copy — clipboard blocked."));
                    }}
                    className="w-full flex items-center justify-between gap-2 text-left group"
                  >
                    <code className="min-w-0 truncate text-[12px] text-white font-mono">
                      {data.depositAddress}
                    </code>
                    <span className="shrink-0 text-ink-400 group-hover:text-white transition">
                      {copied ? (
                        <Check size={14} className="text-green-400" />
                      ) : (
                        <Copy size={14} />
                      )}
                    </span>
                  </button>
                  {/* CUSTODY BOUNDARY (see lib/launchpad/agent.ts). The address
                      is a real, unique pubkey, but generateAgentDepositAddress
                      DISCARDS the secret key by design — nobody, us included,
                      can ever spend from it. A copyable "deposit address" with
                      no warning reads as an invitation to fund it, and anything
                      sent is destroyed. Keep this notice for as long as the
                      secret is discarded. */}
                  <p className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-snug text-amber-300/90">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                    <span>
                      <span className="font-bold text-amber-200">
                        Placeholder address — do not send funds.
                      </span>{" "}
                      No spend key is custodied for it, so any SOL or tokens
                      sent here are permanently unrecoverable.
                    </span>
                  </p>
                </>
              ) : (
                <span className="text-[12px] text-ink-500 italic">
                  Not assigned.
                </span>
              )}
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 gap-2">
              <Stat
                label="Total received"
                value={
                  agentSolUsd != null
                    ? `$${formatNum(data.stats.receivedSol * agentSolUsd)}`
                    : "—"
                }
              />
              <Stat
                label="Tokens burned"
                value={formatNum(data.stats.burnedTokens)}
                icon={<Flame size={12} className="text-orange-400" />}
              />
            </div>

            {/* Buyback % control */}
            <div className="rounded-2xl border border-ink-700 bg-ink-900/50 px-4 py-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12px] font-bold text-white">
                  Buyback allocation
                </span>
                <span className="text-[13px] font-extrabold tabular-nums text-fuchsia-300">
                  {buybackDraft}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={buybackDraft}
                disabled={saving}
                onChange={(e) => setBuybackDraft(Number(e.target.value))}
                onPointerUp={() => {
                  if (buybackDraft !== data.buybackPct)
                    patchConfig({ buybackPct: buybackDraft });
                }}
                className="w-full accent-fuchsia-500"
              />
              <p className="text-[10.5px] text-ink-500 mt-1.5 leading-snug">
                Share of received funds the agent routes to buybacks; the rest
                stays withdrawable.
              </p>
            </div>

            {/* Activity feed */}
            <div className="rounded-2xl border border-ink-700 bg-ink-900/50 overflow-hidden">
              <div className="px-4 py-2.5 text-[11px] uppercase tracking-wider font-bold text-ink-400 border-b border-ink-800">
                Activity
              </div>
              {activity.length === 0 && (
                <p className="px-4 py-3 text-[11.5px] text-ink-500">
                  No agent activity recorded yet.
                </p>
              )}
              <ul className="divide-y divide-ink-800">
                {activity.map((a) => (
                  <li
                    key={a.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full shrink-0",
                          a.kind === "buyback"
                            ? "bg-green-400"
                            : a.kind === "burn"
                              ? "bg-orange-400"
                              : "bg-sky-400"
                        )}
                      />
                      <span className="min-w-0 truncate text-[12px] text-ink-200">
                        {a.label}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-ink-500 tabular-nums">
                      {a.ago}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Fund-moving controls (seam) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => runAction("buyback")}
                className="h-10 rounded-xl bg-fuchsia-500/15 border border-fuchsia-400/40 text-fuchsia-200 text-[12px] font-bold hover:bg-fuchsia-500/25 transition disabled:opacity-50"
              >
                Trigger buyback
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => runAction("withdraw")}
                className="h-10 rounded-xl bg-ink-800 border border-ink-600 text-ink-200 text-[12px] font-bold hover:bg-ink-700 transition disabled:opacity-50"
              >
                Withdraw funds
              </button>
            </div>

            {seamNote && (
              <p className="text-[11px] text-amber-300/90 leading-snug bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
                {seamNote}
              </p>
            )}
            {error && data && (
              <p className="text-[11px] text-rose-300">{error}</p>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/50 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wider font-bold text-ink-500 mb-1 inline-flex items-center gap-1.5">
        {icon}
        {label}
      </div>
      <div className="text-[15px] font-extrabold tabular-nums text-white">
        {value}
      </div>
    </div>
  );
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  if (n === 0) return "0";
  return n.toFixed(n < 1 ? 4 : 2);
}

// Illustrative recent-activity rows, seeded deterministically off the mint
// so the feed is stable across renders. Clearly NOT a live indexer feed —
// a real agent run would replace this with persisted events. Empty unless
// the viewer's demo switch is on.
function seedActivity(
  mint: string,
  demo: boolean
): { id: string; kind: "buyback" | "burn" | "deposit"; label: string; ago: string }[] {
  if (!demo) return [];
  let h = 0;
  for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) | 0;
  const rng = () => {
    h = (h * 9301 + 49297) & 0x7fffffff;
    return h / 0x7fffffff;
  };
  const kinds: ("buyback" | "burn" | "deposit")[] = [
    "deposit",
    "buyback",
    "burn",
    "deposit",
    "buyback",
  ];
  return kinds.map((kind, i) => {
    // USD-first: fixture amounts are dollars (demo feed, no oracle).
    const amt = (rng() * 600 + 30).toFixed(0);
    const mins = Math.round(rng() * 50 + i * 12) + 1;
    const label =
      kind === "deposit"
        ? `Received $${amt}`
        : kind === "buyback"
          ? `Bought back $${amt}`
          : `Burned ${(rng() * 50_000).toFixed(0)} tokens`;
    return {
      id: `${mint}-act-${i}`,
      kind,
      label,
      ago: mins < 60 ? `${mins}m` : `${Math.round(mins / 60)}h`,
    };
  });
}
