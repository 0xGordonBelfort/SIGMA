"use client";
// The Max AI Signals card on the perps tab: the ONE dropdown in the
// right-hand column, directly under the order ticket (founder, 2026-11-21).
// HEADER: the wordmark and "Signals" at the left — that is the show/hide
// button — then the Max AI switch, then the chevron. There is no status
// label: the switch sits where it was. The switch is a SIBLING of the
// show/hide button, never inside it, so pressing it cannot collapse the card.
// BODY, flat, nothing in it opens or closes on its own: whatever the tab
// hands in through `area`, which is given this card's pattern block to place
// (the tab's order: the indicator chart, liquidation levels, patterns,
// prediction markets, scheduled catalysts, the checks line, the market
// analysis). Without an `area` (no market selected) the body is the pattern
// block alone.
// MAX AI OFF: the header only — the switch reads off, the chevron is hidden and
// the title is not a control, because there is no body to show.
// It is also the seam for the subscription gate — perps trading stays free,
// Max AI signals need the subscription. It must never decide `locked` itself
// (no billing or subscription import here), and while locked it must never
// put pattern data or the area in the DOM, not even hidden. It proposes no
// trade.
import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { Disclaimer, MaxAiMark } from "@/features/max-ai/core/MaxAiToggle";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { SignalsRail } from "@/features/max-ai/core/SignalsRail";
import { COLUMN_CARD } from "./columnTheme";
import { AreaSection, MaxAiSwitch } from "./MaxAiAdvanced";
import { FOCUS_RING, SECTION_TITLE, usePersistedOpen } from "./SidebarSection";

/** Remembers whether the reader left the Signals card open. */
const SIGNALS_OPEN_KEY = "sigma:perps:signals-open";

export function SignalsCard({
  patternsChecked,
  locked = false,
  area,
  noteId,
  className,
}: {
  /** False when there were too few closed candles for the detector to run,
   *  so "No pattern" is never shown for a chart that was not analysed. */
  patternsChecked: boolean;
  /** The subscription gate. True swaps the body for one plain block. */
  locked?: boolean;
  /** The card's body for a subscriber with Max AI switched on, and for nobody
   *  else. It is called with the pattern block, to put it where it belongs
   *  among the tab's own blocks. It is mounted only while the card is open
   *  (the body is not kept mounted): it owns chart instances and live
   *  subscriptions, and there must never be a second copy of it. */
  area?: (patterns: ReactNode) => ReactNode;
  /** The id of the subscription sentence under the ticket's wheel, when a
   *  ticket is on screen: the locked switch names it as its description. */
  noteId?: string;
  className?: string;
}) {
  const [stored, setOpen] = usePersistedOpen(SIGNALS_OPEN_KEY, true);
  const { enabled } = useMaxAi();
  const bodyId = useId();
  // With Max AI off a subscriber's card has no body at all. A locked card
  // keeps its one block whatever the switch's stored state is.
  const hasBody = locked || enabled;
  const open = stored && hasBody;
  return (
    // `relative`: the containing block of the `sr-only` spans inside the
    // body's blocks, so none of them is positioned against the column.
    <section className={cn(COLUMN_CARD, "relative min-w-0 p-3", className)}>
      <div className="relative flex min-w-0 items-center gap-2">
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
        <MaxAiSwitch
          subscribed={!locked}
          describedBy={locked ? noteId : undefined}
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
      </div>
      {open && (
        <div id={bodyId} data-maxai-area={locked ? undefined : ""} className="mt-2.5 min-w-0 animate-sigma-overlay-in">
          {locked ? (
            <p className="text-[12px] text-[#c9d1c9]">
              Max AI signals are part of the Sigma subscription. Perps trading stays free.
            </p>
          ) : (
            <Body patternsChecked={patternsChecked} area={area} />
          )}
        </div>
      )}
    </section>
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
  const patterns = (
    <AreaSection title="Patterns">
      <Readout patternsChecked={patternsChecked} />
    </AreaSection>
  );
  return <>{area ? area(patterns) : patterns}</>;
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
      <SignalsRail className="[&>*:nth-child(2)]:mt-0 [&>div:first-child]:hidden" />
      {!explainerOpen && <Disclaimer className="mt-1.5 text-[#8b938b]" />}
    </>
  );
}
