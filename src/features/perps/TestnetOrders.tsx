"use client";
// The parts of the test wallet's account that act on it or list what it
// holds, as pieces their callers place:
//   • TradingControls — the kill switch ("Cancel all and halt") and its
//     Resume, with the result note and any venue error under them. In the
//     Account card's body (AccountMenu.tsx).
//   • AccountDetails — the agent and fee approvals, Deposit / Withdraw and
//     the test wallet's address. In the Account card's body.
//   • OpenOrdersList — the resting orders, EACH WITH ITS CANCEL. The Orders
//     tab under the chart (ActivityTabs.tsx).
//   • FillsList — the recent fills. The History tab.
// They were one block, the body of the account menu that opened from the
// order ticket's title row (2026-11-21); the perps mockup's layout (Round 4,
// item 15, and Round 10; built 2026-12-06) has no title row, an Account card
// on the right-hand column's baseline and a tab strip under the chart, so
// the block was divided between the two. Nothing was dropped: without
// OpenOrdersList a resting order could not be cancelled from the app at all,
// and TradingControls is the only halt and resume.
// ONE RESULT AND ONE "IN FLIGHT" FOR ALL THREE ACTIONS, as the menu had: the
// halt, the resume and every Cancel share a single feedback (the store
// below), so while one of them is out the others' buttons are disabled, and
// the last one's result is what is reported. They are drawn in two places
// now, so the feedback cannot live in either; it is a small module-level
// store, like the positions' send lock (sendGuard.ts): one Perps tab per
// page.
// Each draws no frame of its own. This file must never place an order — it
// only halts, resumes and cancels — and the wiring of those three
// (testnet.kill / testnet.resume / testnet.cancel) must not change here.
import { useState, useSyncExternalStore } from "react";
import { OctagonX } from "lucide-react";
import { cn, formatRelative } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import { COLUMN_WELL } from "./columnTheme";
import type { Testnet } from "./useTestnet";
import { COLUMN_BUTTON, FOCUS_RING } from "./SidebarSection";
import type { FundsMode } from "./FundsSheet";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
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

type Reply = { ok: boolean; error?: string; [k: string]: unknown };

// ── The one feedback (see the file's head) ──────────────────────────────────
let shared: TestnetFeedback = NO_TESTNET_FEEDBACK;
const feedbackListeners = new Set<() => void>();
function setShared(next: TestnetFeedback) {
  shared = next;
  feedbackListeners.forEach((l) => l());
}
function subscribeFeedback(cb: () => void) {
  feedbackListeners.add(cb);
  return () => {
    feedbackListeners.delete(cb);
  };
}
/** What the last halt, resume or cancel did, and whether one is in flight.
 *  A new object for every change, so a reader can tell a new result from
 *  the one it has already shown. */
export function useTestnetFeedback(): TestnetFeedback {
  return useSyncExternalStore(
    subscribeFeedback,
    () => shared,
    () => NO_TESTNET_FEEDBACK
  );
}

/** Runs one halt, resume or cancel and reports it. One at a time: a press
 *  while another is out is dropped (its button is disabled as well). The
 *  previous note stays up while the next action is in flight. */
async function run(fn: () => Promise<Reply>, done: string | ((r: Reply) => string)) {
  if (shared.busy) return;
  setShared({ note: shared.note, busy: true, attention: false });
  let r: Reply;
  try {
    r = await fn();
  } catch {
    // No reply at all: the buttons must not stay disabled for good, and
    // the outcome is not known either way.
    r = { ok: false, error: "No reply from Sigma, so it is not known whether that went through." };
  }
  setShared({
    note: r.ok ? (typeof done === "string" ? done : done(r)) : (r.error ?? "That didn't go through."),
    busy: false,
    attention: !r.ok || Boolean(r.cancelError),
  });
}

/** Says exactly what the venue did — never "cancelled" for a cancel that failed. */
const killNote = (r: Reply) =>
  [
    "Halted.",
    r.cancelError
      ? `Couldn't cancel resting orders — ${r.cancelError}`
      : `${r.cancelled ?? 0} resting order${r.cancelled === 1 ? "" : "s"} cancelled.`,
    r.scheduled ? "A scheduled cancel is set." : r.scheduleError ? `Scheduled cancel was refused — ${r.scheduleError}` : "",
    r.note ? String(r.note) : "",
  ]
    .filter(Boolean)
    .join(" ");

/** The kill switch and its Resume, then what the last halt, resume or
 *  cancel did and any venue error, directly under the control that was
 *  pressed. The feedback is the shared one, which outlives this component:
 *  the Account card unmounts its body each time it closes, and a halt whose
 *  reply lands after that is still reported when it is opened again (and
 *  its buttons are still disabled while the request is out). Rendered only
 *  while trading is enabled. */
export function TradingControls({ testnet, className }: { testnet: Testnet; className?: string }) {
  const { state } = testnet;
  const { note, busy } = useTestnetFeedback();
  return (
    <div className={cn("min-w-0", className)}>
      {state.halted ? (
        <div className={cn(COLUMN_WELL, "border-[#fb7185]/40 p-2.5")}>
          <p className="text-[12.5px] font-semibold text-[#fb7185]">
            {testnet.tester ? "Trading is halted here." : "Trading is halted."}
          </p>
          {/* The setup script is the shared test wallet's; a tester's
              halt is this browser's own, and nothing is added for it. */}
          {!testnet.tester && (
            <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
              New orders are off. To retire the agent as well, run the setup script&apos;s revoke-agent command.
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => run(testnet.resume, "Trading resumed.")}
            className={cn("mt-2 h-8 rounded-lg px-3 text-[12px] font-bold", COLUMN_BUTTON, FOCUS_RING)}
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
            "flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[#fb7185] text-[12.5px] font-extrabold uppercase tracking-wide text-[#450a12] transition hover:bg-[#fda4af]",
            FOCUS_RING
          )}
        >
          {/* A tester's halt stops THIS browser (every tab); the cancel
              covers their whole account. */}
          <OctagonX size={15} aria-hidden /> {testnet.tester ? "Cancel all and halt here" : "Cancel all and halt"}
        </button>
      )}
      {note && (
        <p role="status" className="mt-1.5 text-[11.5px] text-[#c9d1c9]">
          {withoutVenueName(note)}
        </p>
      )}
      {state.error && <p className="mt-1.5 text-[11.5px] text-[#fb7185]">{withoutVenueName(state.error)}</p>}
    </div>
  );
}

/** Whether Deposit and Withdraw can be offered: a tester's own account with
 *  the funds path, and somewhere to open the sheet. */
export const canFund = (testnet: Testnet) => Boolean(testnet.tester?.funds && testnet.tester?.address);

/** The approvals and the wallet: whether the agent and the builder fee are
 *  approved, then the test wallet (a tester's own address in full, with
 *  Copy: it is what they send to be funded). Account facts only. */
export function AccountDetails({ testnet, className }: { testnet: Testnet; className?: string }) {
  const a = testnet.state.account;
  const testerAddress = testnet.tester?.address ?? null;
  return (
    <div className={cn("min-w-0", className)}>
      {a && (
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
      )}
      {testerAddress ? (
        <TesterWallet address={testerAddress} />
      ) : (
        a && <p className="mt-1.5 text-[11px] tabular-nums text-[#8b938b]">Test wallet {short(a.user)}</p>
      )}
      {a && a.accountValue === 0 && (
        <p className="mt-1.5 text-[11.5px] text-[#8b938b]">
          This wallet has no test funds yet, so its orders will be refused.
        </p>
      )}
    </div>
  );
}

/** Deposit and Withdraw, as the Account card's two buttons (the mockup's
 *  "Add Margin" and "Withdraw"; Deposit is the app's word for the first,
 *  and what the sheet it opens is called). Nothing where neither can be
 *  offered. */
export function FundsButtons({
  testnet,
  modes,
  onFunds,
  className,
}: {
  testnet: Testnet;
  modes: FundsMode[];
  onFunds: (mode: FundsMode) => void;
  className?: string;
}) {
  if (!canFund(testnet)) return null;
  return (
    <div className={cn("grid gap-2", className)} style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onFunds(m)}
          className={cn("h-8 rounded-xl px-3 text-[12px] font-bold", COLUMN_BUTTON, FOCUS_RING)}
        >
          {m === "deposit" ? "Deposit" : "Withdraw"}
        </button>
      ))}
    </div>
  );
}

/** The resting orders, each with its Cancel. A Take Profit or Stop Loss is
 *  named, with the price it fires at: this list is where one left behind
 *  after its position closed is cancelled. A resting order names the ones it
 *  carries; they go with it when it is cancelled. What the last halt, resume
 *  or cancel did is said under the list (and in the Account card): it is
 *  the one shared result, and Cancel is disabled while any of the three is
 *  in flight, as it was in the menu. */
export function OpenOrdersList({ testnet, className }: { testnet: Testnet; className?: string }) {
  const feedback = useTestnetFeedback();
  const a = testnet.state.account;
  if (!a) return null;
  return (
    <div className={cn("min-w-0", className)}>
      {a.orders.length === 0 ? (
        <p className="text-[12px] text-[#8b938b]">No open orders.</p>
      ) : (
        a.orders.map((o) => (
          <div key={o.oid} data-open-order className="flex h-9 items-center gap-2 border-t border-[#232723] text-[12px] tabular-nums first:border-t-0">
            <span className={cn("w-8 shrink-0 font-extrabold uppercase", o.side === "buy" ? "text-[#4ade80]" : "text-[#fb7185]")}>
              {o.side}
            </span>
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
              disabled={feedback.busy}
              onClick={() => run(() => testnet.cancel(o.coin, o.oid), "Order cancelled.")}
              className={cn("shrink-0 rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
            >
              Cancel
            </button>
          </div>
        ))
      )}
      {feedback.note && (
        <p role="status" className="mt-1.5 text-[11.5px] text-[#c9d1c9]">
          {withoutVenueName(feedback.note)}
        </p>
      )}
    </div>
  );
}

/** The recent fills: one line each while the list is short; the full line,
 *  with the Sigma fee, once the reader asks for all of them. */
export function FillsList({ testnet, className }: { testnet: Testnet; className?: string }) {
  const [allFills, setAllFills] = useState(false);
  const a = testnet.state.account;
  if (!a) return null;
  const fills = allFills ? a.fills : a.fills.slice(0, FILLS_SHOWN);
  return (
    <div className={cn("min-w-0", className)}>
      {a.fills.length === 0 ? (
        // A tester's own account says when its fills could not be read
        // (`listsUnread`): its empty list is then "not known", never "no
        // fills". The development build's shared wallet does not say.
        <p data-fills-empty={testnet.state.listsUnread ? "unread" : "none"} className="text-[12px] text-[#8b938b]">
          {testnet.state.listsUnread ? "The fills could not be read." : "No fills yet."}
        </p>
      ) : (
        <>
          {fills.map((f, i) => {
            const what = `${f.side === "buy" ? "Bought" : "Sold"} ${f.size} ${f.coin} at ${fmtPrice(f.price)}`;
            return (
              // The title carries what a narrow column cuts off (the price);
              // it holds no relative time, so it cannot go stale.
              <p
                key={`${f.at}:${i}`}
                title={allFills ? undefined : what}
                className={cn("mt-0.5 text-[12px] tabular-nums text-[#c9d1c9] first:mt-0", !allFills && "truncate")}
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
              className={cn("mt-1.5 rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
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
