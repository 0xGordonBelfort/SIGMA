"use client";
// Testnet account card: the kill switch, then the account value, positions,
// resting orders and recent fills for the shared test wallet. Rendered only
// when the execution flag is on. The kill switch ("Cancel all and halt") and
// its Resume are PINNED: they must never sit inside the collapsible part, so
// stopping takes one press with nothing to expand first. This file must never
// place an order — it only halts, resumes and cancels.
import { useState } from "react";
import { OctagonX } from "lucide-react";
import { cn, formatRelative } from "@/features/max-ai/host";
import { CARD, MICRO, WELL } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Testnet } from "./useTestnet";
import { FOCUS_RING, SECTION_TITLE, SidebarSection } from "./SidebarSection";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
/** Fills shown before "Show all": enough to see the last order land. */
const FILLS_SHOWN = 3;
/** Server and venue messages can name the venue; user-facing copy must not.
 *  The words are otherwise shown exactly as they came back. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

export function TestnetOrders({ testnet, className }: { testnet: Testnet; className?: string }) {
  const { state } = testnet;
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [allFills, setAllFills] = useState(false);
  const a = state.account;

  // Open when there is something live to watch (a position or a resting
  // order), closed when there is not. A reader's own toggle holds only while
  // that stays the same: a first fill re-opens a card they closed when empty.
  const active = a != null && (a.positions.length > 0 || a.orders.length > 0);
  const [choice, setChoice] = useState<{ open: boolean; whileActive: boolean } | null>(null);
  const open = choice && choice.whileActive === active ? choice.open : active;

  type Reply = { ok: boolean; error?: string; [k: string]: unknown };
  const run = async (fn: () => Promise<Reply>, done: string | ((r: Reply) => string)) => {
    setBusy(true);
    const r = await fn();
    setNote(r.ok ? (typeof done === "string" ? done : done(r)) : (r.error ?? "That didn't go through."));
    setBusy(false);
  };
  // Says exactly what the venue did — never "cancelled" for a cancel that failed.
  const killNote = (r: Reply) =>
    [
      "Halted.",
      r.cancelError
        ? `Couldn't cancel resting orders — ${r.cancelError}`
        : `${r.cancelled ?? 0} resting order${r.cancelled === 1 ? "" : "s"} cancelled.`,
      r.scheduled
        ? "A scheduled cancel is set."
        : r.scheduleError
          ? `Scheduled cancel was refused — ${r.scheduleError}`
          : "",
      r.note ? String(r.note) : "",
    ]
      .filter(Boolean)
      .join(" ");

  if (!state.enabled)
    return (
      <section className={cn(CARD, "min-w-0 p-3", className)}>
        <h2 className={SECTION_TITLE}>Testnet account</h2>
        <p className="mt-1.5 text-[12px] text-[#8b938b]">{state.reason && withoutVenueName(state.reason)}</p>
      </section>
    );

  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  // No account AND an error is a failed read, not a pending one: say so
  // rather than leaving "Loading…" beside the red error for good.
  const failed = !a && Boolean(state.error);
  const summary = !a
    ? failed
      ? "Not available"
      : "Loading…"
    : [
        usd(a.accountValue),
        a.positions.length > 0 ? count(a.positions.length, "position") : "",
        a.orders.length > 0 ? count(a.orders.length, "order") : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const fills = a ? (allFills ? a.fills : a.fills.slice(0, FILLS_SHOWN)) : [];

  return (
    <SidebarSection
      title="Testnet account"
      summary={<span className="tabular-nums">{summary}</span>}
      open={open}
      onToggle={() => setChoice({ open: !open, whileActive: active })}
      className={className}
      pinned={
        <>
          {state.halted ? (
            <div className={cn(WELL, "mt-2.5 border-[#fb7185]/40 p-2.5")}>
              <p className="text-[12.5px] font-semibold text-[#fb7185]">Trading is halted.</p>
              <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
                No order can be sent. To retire the agent as well, run the setup script&apos;s
                revoke-agent command.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(testnet.resume, "Trading resumed.")}
                className={cn(
                  "mt-2 h-8 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white",
                  FOCUS_RING
                )}
              >
                Resume
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(testnet.kill, killNote)}
              className={cn(
                "mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[#fb7185] text-[12.5px] font-extrabold uppercase tracking-wide text-[#450a12] transition hover:bg-[#fda4af]",
                FOCUS_RING
              )}
            >
              <OctagonX size={15} aria-hidden /> Cancel all and halt
            </button>
          )}
          {/* What the last halt, resume or cancel did, and any venue error:
              pinned too, so the answer to a press is never behind a toggle. */}
          {note && <p className="mt-1.5 text-[11.5px] text-[#c9d1c9]">{withoutVenueName(note)}</p>}
          {state.error && <p className="mt-1.5 text-[11.5px] text-[#fb7185]">{withoutVenueName(state.error)}</p>}
        </>
      }
    >
      {!a ? (
        <p className="text-[12px] text-[#8b938b]">
          {failed ? "The test wallet could not be read." : "Loading the test wallet…"}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2">
            {(
              [
                ["Value", usd(a.accountValue)],
                ["Agent", a.agentApproved ? "Approved" : "Not approved"],
                ["Builder fee", a.builderFeeApproved > 0 ? "Approved" : "Not approved"],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className={cn(MICRO, "truncate")}>{k}</dt>
                <dd className="text-[12px] font-bold tabular-nums text-white">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-1.5 text-[11px] tabular-nums text-[#8b938b]">Test wallet {short(a.user)}</p>
          {a.accountValue === 0 && (
            <p className="mt-1.5 text-[11.5px] text-[#8b938b]">
              This wallet has no testnet USDC yet, so its orders will be refused.
            </p>
          )}

          <p className={cn(MICRO, "mt-2.5")}>Positions</p>
          {a.positions.length === 0 ? (
            <p className="mt-0.5 text-[12px] text-[#8b938b]">No open positions.</p>
          ) : (
            a.positions.map((p) => (
              <div key={p.coin} className="mt-0.5 flex justify-between gap-2 text-[12px] tabular-nums">
                <span className="min-w-0 font-semibold text-white">
                  {p.size > 0 ? "Long" : "Short"} {Math.abs(p.size)} {p.coin} at {fmtPrice(p.entryPx)}
                </span>
                <span className={cn("shrink-0", p.unrealizedPnl >= 0 ? "text-[#4ade80]" : "text-[#fb7185]")}>
                  {p.unrealizedPnl >= 0 ? "+" : "-"}${Math.abs(p.unrealizedPnl).toFixed(2)}
                </span>
              </div>
            ))
          )}

          <p className={cn(MICRO, "mt-2.5")}>Open orders</p>
          {a.orders.length === 0 ? (
            <p className="mt-0.5 text-[12px] text-[#8b938b]">No open orders.</p>
          ) : (
            a.orders.map((o) => (
              <div key={o.oid} className="mt-0.5 flex items-center gap-2 text-[12px] tabular-nums">
                <span
                  className={cn(
                    "w-8 shrink-0 font-extrabold uppercase",
                    o.side === "buy" ? "text-[#4ade80]" : "text-[#fb7185]"
                  )}
                >
                  {o.side}
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold text-white">
                  {o.size} {o.coin} at {fmtPrice(o.price)}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => testnet.cancel(o.coin, o.oid), "Order cancelled.")}
                  className={cn("shrink-0 rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
                >
                  Cancel
                </button>
              </div>
            ))
          )}

          <p className={cn(MICRO, "mt-2.5")}>Recent fills</p>
          {a.fills.length === 0 ? (
            <p className="mt-0.5 text-[12px] text-[#8b938b]">No fills yet.</p>
          ) : (
            <>
              {fills.map((f, i) => {
                const what = `${f.side === "buy" ? "Bought" : "Sold"} ${f.size} ${f.coin} at ${fmtPrice(f.price)}`;
                return (
                  // One line each while the list is short; the full line, with
                  // the Sigma fee, once the reader asks for all of them. The
                  // title carries what a narrow column cuts off (the price);
                  // it holds no relative time, so it cannot go stale.
                  <p
                    key={`${f.at}:${i}`}
                    title={allFills ? undefined : what}
                    className={cn("mt-0.5 text-[11.5px] tabular-nums text-[#c9d1c9]", !allFills && "truncate")}
                  >
                    <span className="text-[#8b938b]">{formatRelative(new Date(f.at))} · </span>
                    {what}
                    {allFills && f.builderFee != null && ` · Sigma fee $${f.builderFee.toFixed(4)}`}
                  </p>
                );
              })}
              {(a.fills.length > FILLS_SHOWN || a.fills.some((f) => f.builderFee != null)) && (
                <button
                  type="button"
                  aria-expanded={allFills}
                  onClick={() => setAllFills((v) => !v)}
                  className={cn("mt-1 rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
                >
                  {/* With nothing beyond the short list, the toggle only adds
                      the fee, so it must not promise "all 1". */}
                  {a.fills.length > FILLS_SHOWN
                    ? allFills
                      ? "Show fewer"
                      : `Show all ${a.fills.length} with fees`
                    : allFills
                      ? "Hide fees"
                      : "Show fees"}
                </button>
              )}
            </>
          )}
        </>
      )}
    </SidebarSection>
  );
}
