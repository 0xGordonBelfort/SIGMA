"use client";
// THE ACCOUNT CARD: the one dropdown of the perps tab's right-hand column, on
// its baseline, directly under the order ticket (the perps mockup's Round 4,
// item 15, and Round 6, item 2; built 2026-12-06).
// WHAT IT REPLACES: the account menu, a small icon button in the order
// ticket's title row (founder, 2026-11-21) that opened a floating panel. The
// ticket has no title row any more, so the door moved here and became a card
// like Max AI Signals. What that menu held is all still reachable:
//   • here, in the card's body: the kill switch ("Cancel all and halt") and
//     its Resume with their result note, the agent and fee approvals,
//     Deposit / Withdraw and the test wallet's address;
//   • in the tab strip under the chart (ActivityTabs.tsx): the open orders,
//     EACH WITH ITS CANCEL (the Orders tab), the recent fills (History) and
//     the positions (Positions).
// HEADER: "Account" at the left — that is the show/hide button, stretched
// over the whole line — and the chevron. It carries no figure (the wallet
// balance is in the header strip's Available).
// BODY, top to bottom: the PERPS OVERVIEW — portfolio value, unrealised PnL,
// cross account ratio, maintenance margin, cross account leverage — every
// figure the venue's own or worked out from the venue's own, "—" where one
// is not known, never a made-up number; then Deposit and Withdraw; then the
// trading controls and the account's details.
// THE CARD IS TWO BOXES DRAWN AS ONE, exactly as the Signals card is
// (SignalsCard.tsx): the header box is the last card of the column's stack,
// on the baseline, and FROM THE GRID'S BREAKPOINT UP THE BODY EXTENDS
// DOWNWARD, PAST THAT BASELINE: its wrapper takes no height in the stack, so
// opening the card changes nothing above it — the market list keeps its
// rows, the ticket and this header stay where they are — and the column
// scrolls down to it. Closing a card the column was scrolled for is the one
// press that does move things (the column goes back to where it rests): the
// tab handles that (useHoldPressedStill in PerpsTab.tsx), which is why the
// header is marked `data-account-header` and the body `data-account-body`.
// It is CLOSED until the reader opens it, and the choice is remembered.
// WHILE IT IS SHUT THE CARD IS GREYED OUT (founder, 2026-12-07: "The bubbles
// in both columns stay rendered at all times, just grayed out when their
// column is collapsed"), at the Signals card's 45%; the arrow on the seam
// above it opens it (PerpsTab's SeamArrow). NOT WHILE IT CARRIES A HALT OR A
// FAILED ACTION: those marks are there to be read, so the header keeps its
// full strength until they are gone.
// A HALT IS SHOWN ON THE HEADER ITSELF, without opening the card: a rose dot
// beside the title, and the button's name (spoken, and its tooltip) says
// trading is halted — the dot is never the only carrier. A halt, resume or
// cancel that did not fully go through is marked there too until the card,
// where the note is, has been opened (a cancel is pressed in the Orders tab
// under the chart; its result is the same shared one).
// This file must never place an order, and never render a card when
// execution is not flagged — exactly when the old menu was not rendered.
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { COLUMN_CARD } from "./columnTheme";
import { FOCUS_RING, SECTION_TITLE, usePersistedOpen } from "./SidebarSection";
import { FundsSheet, type FundsMode } from "./FundsSheet";
import { known, signedUsd, tone, usd } from "./PositionCards";
import { AccountDetails, FundsButtons, TradingControls, useTestnetFeedback, type TestnetFeedback } from "./TestnetOrders";
import type { Testnet, TestnetAccount } from "./useTestnet";

/** Remembers whether the reader left the Account card open. */
export const ACCOUNT_OPEN_KEY = "sigma:perps:account-open";
/** The header box while the body box hangs under it (SignalsCard's
 *  HEADER_JOINED): square bottom corners and a transparent bottom line, so
 *  the two read as one card and the header keeps its height when it opens. */
const HEADER_JOINED = "rounded-b-none border-b-transparent";
/** The body box (SignalsCard's BODY_BOX): the card's frame without its top,
 *  pulled up over the header box's transparent line and 2px of its padding. */
const BODY_BOX = "relative -mt-[3px] min-w-0 rounded-b-2xl border border-t-0 border-[#232723] bg-[#151815] px-3 pb-3";

/** Server and venue messages can name the venue; user-facing copy must not. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

/** One row of the overview: its label at the left, its figure at the right. */
function Row({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="flex h-[22px] items-center justify-between gap-3">
      <dt className="text-[11px] font-medium leading-[17px] text-[#8b938b]">{label}</dt>
      <dd className={cn("text-[12px] font-bold leading-[18px] tabular-nums text-white", className)}>{children}</dd>
    </div>
  );
}

/** THE PERPS OVERVIEW: five figures of the cross account.
 *  – Portfolio value: the account's value, the venue's own.
 *  – Unrealized PnL: the open positions' unrealised PnL, added up; the sign
 *    is written out, so colour is never the only thing telling a gain.
 *  – Cross account ratio: the maintenance margin as a share of the account's
 *    value (the account is liquidated as it nears 100%). The figure alone:
 *    no word is put on it, because no bands have been decided for one.
 *  – Maintenance margin: the venue's own.
 *  – Cross account leverage: the positions' total notional over the
 *    account's value.
 *  The last three need figures the account read carries since 2026-12-06;
 *  a state without them reads "—". */
function PerpsOverview({ account }: { account: TestnetAccount }) {
  const pnl = account.positions.reduce((sum, p) => sum + (known(p.unrealizedPnl) ? p.unrealizedPnl : 0), 0);
  const value = account.accountValue;
  const mm = account.maintenanceMargin;
  const notional = account.totalNotional;
  const ratio = known(mm) && known(value) && value > 0 ? (mm / value) * 100 : null;
  const leverage = known(notional) && known(value) && value > 0 ? notional / value : null;
  return (
    <div>
      <p className={MICRO}>Perps overview</p>
      <dl className="mt-1.5">
        <Row label="Portfolio value">{usd(value)}</Row>
        <Row label="Unrealized PnL" className={tone(pnl)}>
          {signedUsd(pnl)}
        </Row>
        <Row label="Cross account ratio">{ratio != null ? `${ratio.toFixed(1)}%` : "—"}</Row>
        <Row label="Maintenance margin">{usd(mm)}</Row>
        <Row label="Cross account leverage">{leverage != null ? `${leverage.toFixed(2)}×` : "—"}</Row>
      </dl>
    </div>
  );
}

export function AccountCard({
  testnet,
  tail,
  className,
}: {
  testnet: Testnet;
  /** Rendered after the body box, outside the card's frame and at the very
   *  end of what the column scrolls: the tab's scroll-holding spacer. It is
   *  always mounted at the same place, open or closed, card or no card. */
  tail?: ReactNode;
  className?: string;
}) {
  const { state } = testnet;
  const [open, setOpen] = usePersistedOpen(ACCOUNT_OPEN_KEY, false);
  const bodyId = useId();
  // The result of the last halt, resume or cancel, and whether one is in
  // flight: the ONE shared feedback (TestnetOrders.tsx), which outlives this
  // card's body — the body is unmounted each time the card closes, and a
  // halt whose reply lands after that must still be reported when the card
  // is opened again.
  const feedback = useTestnetFeedback();
  // The Deposit / Withdraw sheet, held here so it outlives the body.
  const [funds, setFunds] = useState<FundsMode | null>(null);
  const closeFunds = useCallback(() => setFunds(null), []);
  // A result that needs attention (the action failed, or a halt could not
  // cancel resting orders) is marked on the header itself until the card,
  // where the note is, has been opened with that result in it. Each result
  // is a new object, so "seen" is the one that was on screen.
  const [seen, setSeen] = useState<TestnetFeedback | null>(null);
  useEffect(() => {
    if (open && !feedback.busy && feedback.attention) setSeen(feedback);
  }, [open, feedback]);
  const unseen = !open && !feedback.busy && feedback.attention && seen !== feedback;

  // What hangs under the header box. The negative margin cancels the stack's
  // gap, so closed (and empty) it adds nothing and the header box's bottom
  // edge is the column's. From `lg` it has NO HEIGHT in the stack whatever
  // it holds: the body overflows it downward, past the column's baseline,
  // where the column's scroll reaches it. Always mounted, so `tail` keeps
  // its element.
  const under = (body: ReactNode) => <div className="-mt-1.5 min-w-0 lg:h-0 lg:shrink-0">{body}{tail}</div>;

  // Not flagged: the old menu was not rendered either. The spacer still is.
  if (!state.flagged) return under(null);

  // The header's whole meaning for assistive technology: what it opens, and
  // the two states its glyphs stand for.
  const name = [
    "Account",
    state.halted ? (testnet.tester ? "Trading is halted here" : "Trading is halted") : "",
    unseen ? "The last halt, resume or cancel did not fully go through" : "",
  ]
    .filter(Boolean)
    .join(". ");
  const a = state.account;
  // No account AND an error is a failed read, not a pending one.
  const failed = !a && Boolean(state.error);

  return (
    <>
      {/* `relative`: the containing block of the header's stretched press
          area. `lg:shrink-0`: the stack never squeezes the header. */}
      <section
        data-account-card
        data-collapsed={!open || undefined}
        aria-label="Account"
        className={cn(
          COLUMN_CARD,
          "relative min-w-0 p-3 transition-opacity duration-150 lg:shrink-0",
          open && HEADER_JOINED,
          !open && !state.halted && !unseen && "opacity-45",
          className
        )}
      >
        <div data-account-header className="relative flex min-w-0 shrink-0 items-center gap-2">
          <h2 className="min-w-0 flex-1">
            <button
              type="button"
              aria-label={name}
              title={name === "Account" ? undefined : name}
              aria-expanded={open}
              // Only while the body exists (see SignalsCard).
              aria-controls={open ? bodyId : undefined}
              data-halted={state.halted || undefined}
              onClick={() => setOpen(!open)}
              className={cn(
                // The `after` box stretches the press over the whole header
                // line, the chevron included.
                "flex w-full min-w-0 items-center gap-2 rounded-md text-left leading-[18px] after:absolute after:inset-0",
                FOCUS_RING
              )}
            >
              <span className={SECTION_TITLE}>Account</span>
              {/* Trading is halted: the dot, with the words in the button's name. */}
              {state.halted && <span aria-hidden data-halted-dot className="h-2 w-2 shrink-0 rounded-full bg-[#fb7185]" />}
              {/* A failed halt, resume or cancel: a glyph, with the words in the name. */}
              {unseen && <AlertTriangle size={12} aria-hidden data-account-attention className="shrink-0 text-[#eab308]" />}
            </button>
          </h2>
          <ChevronDown
            size={15}
            aria-hidden
            className={cn("pointer-events-none shrink-0 text-[#c9d1c9] transition-transform duration-150", open && "rotate-180")}
          />
        </div>
      </section>
      {under(
        open && (
          <div id={bodyId} data-account-body className={BODY_BOX}>
            <div className="min-w-0 animate-sigma-overlay-in">
              {!state.enabled ? (
                // Trading is not on for this viewer: the reason, and the way
                // to fund the account where there is one.
                <>
                  <p className="text-[12px] text-[#8b938b]">
                    {state.reason ? withoutVenueName(state.reason) : "Testnet execution is not available."}
                  </p>
                  <FundsButtons testnet={testnet} modes={["deposit"]} onFunds={setFunds} className="mt-2.5" />
                  <AccountDetails testnet={testnet} className="mt-2.5" />
                </>
              ) : (
                <>
                  {a ? (
                    <PerpsOverview account={a} />
                  ) : (
                    <p className="text-[12px] text-[#8b938b]">
                      {failed ? "The test wallet could not be read." : "Loading the test wallet…"}
                    </p>
                  )}
                  <FundsButtons testnet={testnet} modes={["deposit", "withdraw"]} onFunds={setFunds} className="mt-2.5" />
                  {/* The halt, in one press once the card is open; then the
                      approvals and the wallet. */}
                  <TradingControls testnet={testnet} className="mt-3" />
                  <AccountDetails testnet={testnet} className="mt-3 border-t border-[#232723] pt-2.5" />
                </>
              )}
            </div>
          </div>
        )
      )}
      {funds && <FundsSheet testnet={testnet} mode={funds} onClose={closeFunds} />}
    </>
  );
}
