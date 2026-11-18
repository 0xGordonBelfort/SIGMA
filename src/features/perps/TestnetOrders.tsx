"use client";
// Testnet account panel: the kill switch, account value, positions, resting
// orders and recent fills for the shared test wallet. Rendered only when the
// execution flag is on.
import { useState } from "react";
import { OctagonX } from "lucide-react";
import { cn, formatRelative } from "@/features/max-ai/host";
import { MICRO, WELL } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Testnet } from "./useTestnet";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function TestnetOrders({ testnet, className }: { testnet: Testnet; className?: string }) {
  const { state } = testnet;
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a = state.account;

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

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
          Testnet account
        </h2>
        {a && <span className="text-[10px] tabular-nums text-[#8b938b]">{short(a.user)}</span>}
      </div>

      {!state.enabled ? (
        <p className="mt-2 text-[12px] text-[#8b938b]">{state.reason}</p>
      ) : (
        <>
          {state.halted ? (
            <div className={cn(WELL, "mt-3 border-[#fb7185]/40 p-3")}>
              <p className="text-[12.5px] font-semibold text-[#fb7185]">Trading is halted.</p>
              <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
                No order can be sent. To retire the agent as well, run the setup script&apos;s
                revoke-agent command.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(testnet.resume, "Trading resumed.")}
                className="mt-2 h-8 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
              >
                Resume
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(testnet.kill, killNote)}
              className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#fb7185] text-[13px] font-extrabold uppercase tracking-wide text-[#450a12] transition hover:bg-[#fda4af]"
            >
              <OctagonX size={15} /> Cancel all and halt
            </button>
          )}
          {note && <p className="mt-1.5 text-[11.5px] text-[#c9d1c9]">{note}</p>}
          {state.error && <p className="mt-1.5 text-[11.5px] text-[#fb7185]">{state.error}</p>}

          {a && (
            <>
              <dl className="mt-3 grid grid-cols-3 gap-2">
                {(
                  [
                    ["Account value", `$${a.accountValue.toLocaleString("en-US", { maximumFractionDigits: 2 })}`],
                    ["Agent", a.agentApproved ? "Approved" : "Not approved"],
                    ["Builder fee", a.builderFeeApproved > 0 ? "Approved" : "Not approved"],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className={cn(MICRO, "text-[9px]")}>{k}</dt>
                    <dd className="text-[12px] font-bold tabular-nums text-white">{v}</dd>
                  </div>
                ))}
              </dl>
              {a.accountValue === 0 && (
                <p className="mt-2 text-[11.5px] text-[#8b938b]">
                  This wallet has no testnet USDC yet, so Hyperliquid will refuse its orders.
                </p>
              )}

              <p className={cn(MICRO, "mt-3")}>Positions</p>
              {a.positions.length === 0 ? (
                <p className="mt-1 text-[12px] text-[#8b938b]">No open positions.</p>
              ) : (
                a.positions.map((p) => (
                  <div key={p.coin} className="mt-1 flex justify-between text-[12px] tabular-nums">
                    <span className="font-semibold text-white">
                      {p.size > 0 ? "Long" : "Short"} {Math.abs(p.size)} {p.coin} at {fmtPrice(p.entryPx)}
                    </span>
                    <span className={p.unrealizedPnl >= 0 ? "text-[#4ade80]" : "text-[#fb7185]"}>
                      {p.unrealizedPnl >= 0 ? "+" : "-"}${Math.abs(p.unrealizedPnl).toFixed(2)}
                    </span>
                  </div>
                ))
              )}

              <p className={cn(MICRO, "mt-3")}>Open orders</p>
              {a.orders.length === 0 ? (
                <p className="mt-1 text-[12px] text-[#8b938b]">No open orders.</p>
              ) : (
                a.orders.map((o) => (
                  <div key={o.oid} className="mt-1 flex items-center gap-2 text-[12px] tabular-nums">
                    <span
                      className={cn(
                        "w-8 font-extrabold uppercase",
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
                      className="text-[11px] font-bold text-[#8b938b] hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ))
              )}

              <p className={cn(MICRO, "mt-3")}>Recent fills</p>
              {a.fills.length === 0 ? (
                <p className="mt-1 text-[12px] text-[#8b938b]">No fills yet.</p>
              ) : (
                a.fills.map((f, i) => (
                  <p key={`${f.at}:${i}`} className="mt-1 text-[11.5px] tabular-nums text-[#c9d1c9]">
                    <span className="text-[#8b938b]">{formatRelative(new Date(f.at))} · </span>
                    {f.side === "buy" ? "Bought" : "Sold"} {f.size} {f.coin} at {fmtPrice(f.price)}
                    {f.builderFee != null && ` · Sigma fee $${f.builderFee.toFixed(4)}`}
                  </p>
                ))
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
