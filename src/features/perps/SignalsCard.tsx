"use client";
// The Max AI Signals card on the perps tab: the ONE collapsible Max AI card
// in the right-hand column, directly under the order ticket. It holds the
// pattern readout and, under it, the Max AI area the tab hands in (`area`:
// the four sections, the checks line, the market analysis) — founder,
// 2026-11-21: all of it belongs under the one Signals heading, so this card's
// header and stored open state are the single show/hide for everything.
// It is also the seam for the subscription gate — perps trading stays free,
// Max AI signals need the subscription. It must never decide `locked` itself
// (no billing or subscription import here), and while locked it must never
// put pattern data or the area in the DOM, not even hidden. It proposes no
// trade.
import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COPY } from "@/features/max-ai/copy";
import { Disclaimer, MaxAiMark } from "@/features/max-ai/core/MaxAiToggle";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { SignalsRail } from "@/features/max-ai/core/SignalsRail";
import { SIGNALS_OPEN_KEY } from "./MaxAiAdvanced";
import { SidebarSection, usePersistedOpen } from "./SidebarSection";

export function SignalsCard({
  patternsChecked,
  locked = false,
  area,
  className,
}: {
  /** False when there were too few closed candles for the detector to run,
   *  so "No pattern" is never shown for a chart that was not analysed. */
  patternsChecked: boolean;
  /** The subscription gate. True swaps the readout for one plain block. */
  locked?: boolean;
  /** The Max AI area, drawn under the readout for a subscriber with Max AI
   *  switched on and for nobody else. It is mounted only while the card is
   *  open (the body is not kept mounted): it owns chart instances and live
   *  subscriptions, and there must never be a second copy of it. */
  area?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = usePersistedOpen(SIGNALS_OPEN_KEY, true);
  return (
    <SidebarSection
      title="Signals"
      lead={<MaxAiMark className="shrink-0 text-[11px]" />}
      summary={locked ? <LockedSummary /> : <Summary patternsChecked={patternsChecked} />}
      open={open}
      onToggle={() => setOpen(!open)}
      // `relative`: the containing block of the `sr-only` spans inside the
      // area's sections, so none of them is positioned against the column.
      className={cn("relative", className)}
    >
      {locked ? (
        <p className="text-[12px] text-[#c9d1c9]">
          Max AI signals are part of the Sigma subscription. Perps trading stays free.
        </p>
      ) : (
        <>
          <Readout patternsChecked={patternsChecked} />
          {area != null && <MaxAiArea>{area}</MaxAiArea>}
        </>
      )}
    </SidebarSection>
  );
}

// Split from the card so the Max AI switch is only READ when the card is not
// locked. Off renders nothing at all: with Max AI off the card is exactly the
// readout's own "off" line. The rule separates the readout from the sections;
// the first section draws none of its own.
function MaxAiArea({ children }: { children: ReactNode }) {
  const { enabled } = useMaxAi();
  if (!enabled) return null;
  return (
    <div data-maxai-area className="mt-2.5 min-w-0 border-t border-[#232723]">
      {children}
    </div>
  );
}

// The lock is an icon AND a word, so the state is not carried by a glyph alone.
function LockedSummary() {
  return (
    <span className="inline-flex items-center justify-end gap-1 align-middle text-[#c9d1c9]">
      <Lock size={12} aria-hidden />
      Subscription
    </span>
  );
}

// Split from the card so the detections are only READ when the card is not
// locked: a locked card renders neither this nor <Readout>.
function Summary({ patternsChecked }: { patternsChecked: boolean }) {
  const { enabled, status, detections } = useMaxAi();
  if (!enabled) return <>Max AI is off</>;
  if (status === "loading") return <>Reading the chart…</>;
  if (status === "error") return <>Couldn&apos;t load</>;
  if (detections.length > 0)
    return <>{detections.length === 1 ? "1 pattern" : `${detections.length} patterns`}</>;
  return <>{patternsChecked ? "No pattern" : "Not enough candles"}</>;
}

function Readout({ patternsChecked }: { patternsChecked: boolean }) {
  const { enabled, status, detections, demo } = useMaxAi();
  if (!enabled)
    return (
      <p className="text-[12px] text-[#8b938b]">
        <span className="font-semibold text-white">{COPY.off}</span> {COPY.offHint}
      </p>
    );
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
          hidden because this card's header already carries both. */}
      <SignalsRail className="[&>*:nth-child(2)]:mt-0 [&>div:first-child]:hidden" />
      {!explainerOpen && <Disclaimer className="mt-1.5 text-[#8b938b]" />}
    </>
  );
}
