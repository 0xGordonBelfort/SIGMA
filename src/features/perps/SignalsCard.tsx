"use client";
// The Max AI Signals card on the perps tab: the ONE dropdown in the page's
// LEFT column, on its baseline, 6px under the Confidence card (the perps
// mockup's Rounds 4 to 6, built 2026-12-06; from 2026-11-21 it was the
// right-hand column's, directly under the order ticket).
// HEADER: the wordmark and "Signals" at the left — that is the show/hide
// button — then the Max AI switch, then the chevron. There is no status
// label: the switch sits where it was. The switch is a SIBLING of the
// show/hide button, never inside it, so pressing it cannot collapse the card.
// BODY: whatever the tab hands in through `area`, which is given this card's
// pattern readout to place (the tab's order, founder 2026-11-21: the
// analysis chart, the liquidation levels, the prediction markets, then
// one-line dropdown rows closed by default — signal metrics, patterns,
// scheduled catalysts — then the checks line and the market analysis). The readout is
// handed over BARE: the tab puts it in its own "Patterns" row. Without an
// `area` (no market selected) the body is the pattern block alone, titled
// here.
// THE CARD IS TWO BOXES DRAWN AS ONE: the header box, and under it the body
// box, which exists only while the card is open. The header box is the last
// card of the column's stack, on the column's bottom edge (the shared
// baseline). FROM THE GRID'S BREAKPOINT UP THE BODY EXTENDS DOWNWARD, PAST
// THAT BASELINE (founder, 2026-11-21): the body's wrapper takes no height in
// the stack, so opening the card changes nothing above it — the order book
// keeps its rows, the ticket and this header stay where they are — and the
// body is drawn below the header at its own natural height, which the column
// scrolls to. There is no inner scroller and no height worked out here. The
// header does not move when the card opens or closes, so a second press
// lands on the same header. Closing a card the column was scrolled for is the
// one press that does move things (the column goes back to where it rests): the tab
// handles that (useHoldPressedStill in PerpsTab.tsx), which is why the header
// is marked `data-signals-header` and the body `data-signals-body`.
// It is CLOSED until the reader opens it, and WHILE IT IS SHUT THE CARD IS
// GREYED OUT (founder, 2026-12-07: "The bubbles in both columns stay
// rendered at all times, just grayed out when their column is collapsed"):
// the header box at the non-subscriber's 45%, its switch and its title still
// working. The arrow on the seam above it opens it (PerpsTab's SeamArrow).
// Under the breakpoint the two boxes are in the flow, one under the other,
// at natural height.
// MAX AI OFF: the header only — the switch reads off, the chevron is hidden and
// the title is not a control, because there is no body to show.
// It is also the seam for the subscription gate — perps trading stays free,
// Max AI signals need the subscription. It must never decide `locked` itself
// (no billing or subscription import here), and while locked it must never
// put pattern data or the area in the DOM, not even hidden. It proposes no
// trade.
// NOT SUBSCRIBED (`locked`; the mockup's Round 13): the card is greyed out,
// with no switch and no chevron, and it cannot open — the title is not a
// control. The sentence that says why is under the Confidence wheel, in the
// card above this one. (Before, a locked card opened onto that sentence and
// drew a locked switch.)
import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { Disclaimer, MaxAiMark } from "@/features/max-ai/core/MaxAiToggle";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { SignalsRail } from "@/features/max-ai/core/SignalsRail";
import { COLUMN_CARD } from "./columnTheme";
import { AreaSection, MaxAiSwitch } from "./MaxAiAdvanced";
import { FOCUS_RING, SECTION_TITLE, usePersistedOpen } from "./SidebarSection";

/** The header box while the body box hangs under it: square bottom corners
 *  and no bottom line, so the two read as one card. The border is kept and
 *  made transparent, not removed: removing it would make the box 1px shorter
 *  and move the header when the card opens. */
const HEADER_JOINED = "rounded-b-none border-b-transparent";
/** The body box: the card's frame without its top. It is pulled up over the
 *  header box's transparent bottom line (1px) and 2px of its padding, which
 *  leaves the 10px between header and body the card always had. */
const BODY_BOX = "relative -mt-[3px] min-w-0 rounded-b-2xl border border-t-0 border-[#232723] bg-[#151815] px-3 pb-3";
/** ONE CHARCOAL THROUGHOUT THE BODY (founder, 2026-11-21: "a single charcoal
 *  background throughout — no two-tone bubbles"). The blocks this tab builds
 *  are flat by their own props; the market-analysis block is handed in from
 *  the tab and draws its levels in the column's well (a `dl`), so that one
 *  well is undone here, for this body only: no fill, no frame, flush rows. */
const BODY_FLAT = "[&_dl]:rounded-none [&_dl]:border-0 [&_dl]:bg-transparent [&_dl>*]:px-0";
/** The same for the pattern rail: its selected row is a filled, bordered
 *  box. Here it keeps its place and loses the box (the explainer that opens
 *  under it is what shows which one is selected). */
const RAIL_FLAT =
  "[&_div.rounded-lg.border]:border-transparent [&_div.rounded-lg.border]:bg-transparent " +
  // The row's hover fill and the loading skeleton are the tile colour too:
  // a second tone the moment a row is pointed at or the rail loads. (The
  // rows are still buttons: the focus ring and the pointer say so.)
  "[&_button[aria-expanded]:hover]:bg-transparent [&_.animate-pulse]:bg-transparent";

/** Remembers whether the reader left the Signals card open. */
export const SIGNALS_OPEN_KEY = "sigma:perps:signals-open";

export function SignalsCard({
  patternsChecked,
  locked = false,
  area,
  tail,
  className,
}: {
  /** False when there were too few closed candles for the detector to run,
   *  so "No pattern" is never shown for a chart that was not analysed. */
  patternsChecked: boolean;
  /** The subscription gate. True: greyed out, no switch, cannot open. */
  locked?: boolean;
  /** The card's body for a subscriber with Max AI switched on, and for nobody
   *  else. It is called with the pattern readout (no heading, no frame: the
   *  caller titles it), to put it where it belongs
   *  among the tab's own blocks. It is mounted only while the card is open
   *  (the body is not kept mounted): it owns chart instances and live
   *  subscriptions, and there must never be a second copy of it. */
  area?: (patterns: ReactNode) => ReactNode;
  /** Rendered after the body box, outside the card's frame and at the very
   *  end of what the column scrolls: the tab's scroll-holding spacer. It is
   *  always mounted at the same place, open or closed. */
  tail?: ReactNode;
  className?: string;
}) {
  const [stored, setOpen] = usePersistedOpen(SIGNALS_OPEN_KEY, false);
  const { enabled } = useMaxAi();
  const bodyId = useId();
  // With Max AI off a subscriber's card has no body at all, and a locked
  // card never has one.
  const hasBody = !locked && enabled;
  const open = stored && hasBody;
  return (
    <>
      {/* `relative`: the containing block of the header's stretched press
          area. `lg:shrink-0`: the stack never squeezes the header. */}
      <section
        data-signals-card
        data-locked={locked || undefined}
        data-collapsed={!open || undefined}
        className={cn(COLUMN_CARD, "relative min-w-0 p-3 transition-opacity duration-150 lg:shrink-0", open && HEADER_JOINED, !open && "opacity-45", className)}
      >
        <div data-signals-header className="relative flex min-w-0 shrink-0 items-center gap-2">
          <h2 className="min-w-0 flex-1">
            <button
              type="button"
              disabled={!hasBody}
              aria-expanded={open}
              // Only while the body exists: with an unmounted body the id would
              // point at nothing, which assistive technology reads as broken.
              aria-controls={open ? bodyId : undefined}
              onClick={() => setOpen(!stored)}
              className={cn(
                // The `after` box stretches the press over the whole header
                // line — the chevron and the space before the switch included —
                // while the switch, a sibling drawn above it, keeps its own.
                "flex w-full min-w-0 items-center gap-2 rounded-md text-left after:absolute after:inset-0 disabled:after:hidden",
                FOCUS_RING
              )}
            >
              <MaxAiMark className="shrink-0 text-[11px]" />
              {/* The two sit apart by flex gap only, which is not text: without
                  this separator the button's name reads as one run-on word. */}
              <span className="sr-only">, </span>
              <span className={cn(SECTION_TITLE, "min-w-0 truncate")}>Signals</span>
            </button>
          </h2>
          {!locked && (
            <>
              <MaxAiSwitch
                subscribed
                // Turning Max AI on opens the card; turning it off needs no write,
                // the body is gone while it is off and the stored choice is kept.
                onEnabledChange={(on) => {
                  if (on) setOpen(true);
                }}
                className="relative z-10"
              />
              {/* Hidden, not removed, with Max AI off: it keeps its place, so the
                  switch beside it does not slide from under the pointer that just
                  pressed it. */}
              <ChevronDown
                size={14}
                aria-hidden
                className={cn(
                  "pointer-events-none shrink-0 text-[#8b938b] transition-transform duration-150",
                  open && "rotate-180",
                  !hasBody && "invisible"
                )}
              />
            </>
          )}
        </div>
      </section>
      {/* What hangs under the header box. The negative margin cancels the
          stack's gap, so closed (and empty) it adds nothing and the header
          box's bottom edge is the column's. From `lg` it has NO HEIGHT in the
          stack whatever it holds: the body overflows it downward, past the
          column's baseline, where the column's scroll reaches it — so nothing
          above is resized or moved by the card opening. Always mounted, so
          `tail` keeps its element. */}
      <div className="-mt-1.5 min-w-0 lg:h-0 lg:shrink-0">
        {open && (
          // `relative` (in BODY_BOX): the containing block of the `sr-only`
          // spans in the body's blocks, so none is positioned against the
          // column.
          <div id={bodyId} data-signals-body data-maxai-area="" className={cn(BODY_BOX, BODY_FLAT)}>
            <div className="min-w-0 animate-sigma-overlay-in">
              <Body patternsChecked={patternsChecked} area={area} />
            </div>
          </div>
        )}
        {tail}
      </div>
    </>
  );
}

// Split from the card so the detections are only READ when the card is not
// locked: a locked card never renders this.
function Body({
  patternsChecked,
  area,
}: {
  patternsChecked: boolean;
  area?: (patterns: ReactNode) => ReactNode;
}) {
  const readout = <Readout patternsChecked={patternsChecked} />;
  return <>{area ? area(readout) : <AreaSection title="Patterns">{readout}</AreaSection>}</>;
}

function Readout({ patternsChecked }: { patternsChecked: boolean }) {
  const { status, detections, demo } = useMaxAi();
  // Loading and error are the rail's own states (with its retry). Its empty
  // state is NOT used on live candles: the copy below says what was looked for.
  if (detections.length === 0 && status !== "loading" && status !== "error")
    return (
      <>
        <p className="text-[12px] font-semibold text-white">
          {patternsChecked
            ? "No pattern on this chart right now."
            : "Not enough closed candles to check for patterns."}
        </p>
        <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
          The detector looks for head and shoulders, double tops and bottoms, and cup and handle
          on closed candles. It reports one only when every rule is met.
        </p>
        <Disclaimer className="mt-1.5 text-[#8b938b]" />
      </>
    );
  // With detections on screen the provider always has one selected, and the
  // rail's open "why" explainer for it ends with the compliance line. Drawing
  // ours as well would show the same sentence twice in one card.
  const explainerOpen = status === "ready" && detections.length > 0;
  return (
    <>
      {/* The rail's header row is hidden below, and the "Demo" tag lived in
          it. The provider still decides whether detections are demo, so the
          tag is drawn here rather than lost as a side effect of that class. */}
      {demo && explainerOpen && (
        <p className="mb-1.5 flex min-w-0 items-center gap-1.5 text-[11px] text-[#8b938b]">
          <span className="shrink-0 rounded border border-[#232723] px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#c9d1c9]">
            Demo
          </span>
          <span className="min-w-0">Marked as demo detections.</span>
        </p>
      )}
      {/* NO "Prefill ticket" ON LIVE MARKETS: the rail gets no onPrefill, so a
          detection can never write a side, price or target into the ticket.
          The rail's own header row (a second "Signals" label and count) is
          hidden because this block's heading already names it. */}
      <SignalsRail className={cn("[&>*:nth-child(2)]:mt-0 [&>div:first-child]:hidden", RAIL_FLAT)} />
      {!explainerOpen && <Disclaimer className="mt-1.5 text-[#8b938b]" />}
    </>
  );
}
