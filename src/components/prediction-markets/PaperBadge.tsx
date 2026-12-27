// PaperBadge — the standard "this money is play money" chip for
// paper (AMM / DB-ledger) prediction markets.
//
// House chip styling (rounded-full pill + tinted border, same family
// as the cue cards' diamond-reward chip) but on an AMBER/ink tone so
// it can never be confused with the live-green chips that mark real
// on-chain activity. Render it wherever a $ figure from the paper
// ledger appears; gate with isPaperMarket() from
// "@/lib/predictions/marketMode" — never hardcode per market.
//
// The desktop's alone: the founder wants no such badge on a phone ("Also get
// rid of the 'paper trade badge'"; 2026-12-27: "No preview data badges").

import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/utils";
import { PAPER_EXPLAINER, PAPER_LABEL } from "@/lib/predictions/marketMode";

export function PaperBadge({
  className,
  label = PAPER_LABEL,
}: {
  className?: string;
  /** Override for surfaces that need a variant ("Paper P&L"). */
  label?: string;
}) {
  return (
    <span
      title={PAPER_EXPLAINER}
      aria-label={PAPER_EXPLAINER}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 px-1.5 h-[18px] rounded-full",
        "border border-amber-400/45 bg-amber-500/12 text-amber-300",
        "text-[9px] font-extrabold uppercase tracking-wider leading-none max-lg:hidden",
        className
      )}
    >
      <FlaskConical size={9} className="shrink-0" />
      {label}
    </span>
  );
}

/** One-line explainer to pair with the badge — one per surface (not
 *  per row) so paper reads at a glance without drowning the UI. */
export function PaperExplainerLine({
  className,
  text = PAPER_EXPLAINER,
}: {
  className?: string;
  text?: string;
}) {
  return (
    <p className={cn("text-[10px] leading-snug text-amber-300/80 max-lg:hidden", className)}>
      {text}
    </p>
  );
}
