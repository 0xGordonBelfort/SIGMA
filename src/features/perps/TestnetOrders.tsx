"use client";
// The testnet account: the kill switch, then the account value, positions,
// resting orders (each with its Cancel) and recent fills for the shared test
// wallet. It is the BODY of the account menu in the tab's top strip
// (AccountMenu.tsx) — it used to be a card in the right-hand column and was
// moved up, not removed: without it a resting order could not be cancelled
// from the app at all. Rendered only when the execution flag is on.
// It draws no frame of its own and nothing in it collapses: the kill switch
// ("Cancel all and halt") and its Resume are the first thing in the menu, so
// stopping is one press once the menu is open. This file must never place an
// order — it only halts, resumes and cancels — and the wiring of those three
// (testnet.kill / testnet.resume / testnet.cancel) must not change here.
import { useState } from "react";
import { OctagonX } from "lucide-react";
import { cn, formatRelative } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import { COLUMN_WELL } from "./columnTheme";
import type { Testnet } from "./useTestnet";
import { COLUMN_BUTTON, FOCUS_RING, SECTION_TITLE } from "./SidebarSection";
import type { FundsMode } from "./FundsSheet";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
/** Fills shown before "Show all": enough to see the last order land. */
const FILLS_SHOWN = 3;
/** Server and venue messages can name the venue; user-facing copy must not.
 *  The words are otherwise shown exactly as they came back. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

const TRIGGER_LABEL = { tp: "TP", sl: "SL" } as const;

/** What the last halt, resume or cancel did, and whether one is in flight.
 *  `attention` is true when that result is one a user should not miss: the
 *  action failed, or a halt could not cancel the resting orders. */
export interface TestnetFeedback {
  note: string | null;
  busy: boolean;
  attention: boolean;
}
export const NO_TESTNET_FEEDBACK: TestnetFeedback = { note: null, busy: false, attention: false };

export function TestnetOrders({
  testnet,
  feedback,
  onFeedback,
  onFunds,
  className,
}: {
  testnet: Testnet;
  /** Opens the Deposit / Withdraw sheet (held by the account menu, which
   *  outlives this component). Left out, the row is not shown. */
  onFunds?: (mode: FundsMode) => void;
  /** The result note and busy flag, held by whoever mounts this. The account
   *  menu unmounts this component every time it closes; kept in here, the
   *  outcome of a halt still in flight would be lost and the buttons would
   *  re-enable mid-request on reopening. Left out, they are kept locally. */
  feedback?: TestnetFeedback;
  onFeedback?: (next: TestnetFeedback) => void;
  className?: string;
}) {
  const { state } = testnet;
  const [local, setLocal] = useState<TestnetFeedback>(NO_TESTNET_FEEDBACK);
  const held = feedback !== undefined && onFeedback !== undefined;
  const { note, busy } = held ? feedback : local;
  const setFeedback = held ? onFeedback : setLocal;
  const [allFills, setAllFills] = useState(false);
  const a = state.account;

  type Reply = { ok: boolean; error?: string; [k: string]: unknown };
  const run = async (fn: () => Promise<Reply>, done: string | ((r: Reply) => string)) => {
    // The previous note stays up while the next action is in flight.
    setFeedback({ note, busy: true, attention: false });
    let r: Reply;
    try {
      r = await fn();
    } catch {
      // No reply at all: the buttons must not stay disabled for good, and
      // the outcome is not known either way.
      r = { ok: false, error: "No reply from Sigma, so it is not known whether that went through." };
    }
    setFeedback({
      note: r.ok ? (typeof done === "string" ? done : done(r)) : (r.error ?? "That didn't go through."),
      busy: false,
      attention: !r.ok || Boolean(r.cancelError),
    });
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

  // A tester's own account: their address, to copy (it is what they send to
  // be funded). Null on the shared test wallet.
  const testerAddress = testnet.tester?.address ?? null;
  const canFund = Boolean(onFunds && testnet.tester?.funds && testerAddress);
  const fundsRow = (modes: FundsMode[]) =>
    canFund && (
      <div className="mt-2 flex gap-2">
        {modes.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onFunds?.(m)}
            className={cn("h-8 flex-1 rounded-lg px-3 text-[12px] font-bold", COLUMN_BUTTON, FOCUS_RING)}
          >
            {m === "deposit" ? "Deposit" : "Withdraw"}
          </button>
        ))}
      </div>
    );

  if (!state.enabled)
    return (
      <div className={cn("min-w-0", className)}>
        <h2 className={SECTION_TITLE}>Testnet account</h2>
        <p className="mt-1.5 text-[12px] text-[#8b938b]">
          {state.reason ? withoutVenueName(state.reason) : "Testnet execution is not available."}
        </p>
        {fundsRow(["deposit"])}
        {testerAddress && <TesterWallet address={testerAddress} />}
      </div>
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
        a.positions.length > 0 ? count(a.positions.length, "position") : "",
        a.orders.length > 0 ? count(a.orders.length, "order") : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const fills = a ? (allFills ? a.fills : a.fills.slice(0, FILLS_SHOWN)) : [];

  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className={cn(SECTION_TITLE, "shrink-0")}>Testnet account</h2>
        <span className="min-w-0 truncate text-right text-[11px] font-semibold tabular-nums text-[#8b938b]">
          {summary}
        </span>
      </div>
      {/* First in the menu, never behind a further toggle. */}
          {state.halted ? (
            <div className={cn(COLUMN_WELL, "mt-2.5 border-[#fb7185]/40 p-2.5")}>
              <p className="text-[12.5px] font-semibold text-[#fb7185]">
                {testnet.tester ? "Trading is halted here." : "Trading is halted."}
              </p>
              {/* The setup script is the shared test wallet's; a tester's
                  halt is this browser's own, and nothing is added for it. */}
              {!testnet.tester && (
                <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
                  New orders are off. To retire the agent as well, run the setup script&apos;s
                  revoke-agent command.
                </p>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => run(testnet.resume, "Trading resumed.")}
                className={cn(
                  "mt-2 h-8 rounded-lg px-3 text-[12px] font-bold",
                  COLUMN_BUTTON,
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
              {/* A tester's halt stops THIS browser (every tab); the cancel
                  covers their whole account. */}
              <OctagonX size={15} aria-hidden /> {testnet.tester ? "Cancel all and halt here" : "Cancel all and halt"}
            </button>
          )}
          {/* What the last halt, resume or cancel did, and any venue error,
              directly under the control that was pressed. */}
          {note && (
            <p role="status" className="mt-1.5 text-[11.5px] text-[#c9d1c9]">
              {withoutVenueName(note)}
            </p>
          )}
          {state.error && <p className="mt-1.5 text-[11.5px] text-[#fb7185]">{withoutVenueName(state.error)}</p>}
      <div className="mt-2.5 border-t border-[#232723] pt-2.5">
      {!a ? (
        <p className="text-[12px] text-[#8b938b]">
          {failed ? "The test wallet could not be read." : "Loading the test wallet…"}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2">
            {(
              [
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
          {/* The balance, once: it used to be in the header and in a cell of
              its own as well. */}
          {testerAddress ? (
            <>
              <p className="mt-1.5 text-[11px] tabular-nums text-[#8b938b]">Value {usd(a.accountValue)}</p>
              {fundsRow(["deposit", "withdraw"])}
              <TesterWallet address={testerAddress} />
            </>
          ) : (
            <p className="mt-1.5 text-[11px] tabular-nums text-[#8b938b]">
              Value {usd(a.accountValue)} · Test wallet {short(a.user)}
            </p>
          )}
          {a.accountValue === 0 && (
            <p className="mt-1.5 text-[11.5px] text-[#8b938b]">
              This wallet has no test funds yet, so its orders will be refused.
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
                {/* A Take Profit or Stop Loss is named, with the price it
                    fires at: this list is where one left behind after its
                    position closed is cancelled. A resting order names the
                    ones it carries; they go with it when it is cancelled. */}
                {o.trigger && (
                  <span data-order-trigger={o.trigger.kind} className="shrink-0 font-extrabold text-[#c9d1c9]">
                    {TRIGGER_LABEL[o.trigger.kind]}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate font-semibold text-white">
                  {o.size} {o.coin} at {fmtPrice(o.trigger ? o.trigger.price : o.price)}
                  {(o.attached ?? []).map((t) => ` · ${TRIGGER_LABEL[t.kind]} ${fmtPrice(t.price)}`).join("")}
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
      </div>
    </div>
  );
}

/** "Your test wallet": the tester's own address in full, with Copy. */
function TesterWallet({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 min-w-0">
      <p className={MICRO}>Your test wallet</p>
      <div className="mt-0.5 flex items-start gap-2">
        <span className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-white">{address}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(address)
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }}
          className={cn("shrink-0 rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}
