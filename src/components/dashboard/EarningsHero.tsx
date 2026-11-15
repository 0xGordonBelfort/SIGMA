"use client";

// EarningsHero — what you've made, as the loudest thing on the page.
//
// Founder, 2026-10-09: "The profit surfaces — subscriber earnings, creator
// fees, anything showing what you've made — should be more cue-card style and
// more prominent. They're the numbers people care about most, so give them the
// strongest visual weight on the page, not the weakest."
//
// They were the weakest: the total sat in a small row at the BOTTOM of the
// Earnings tab, the KPI tile was one of four identical tiles, and the revenue
// band was the last thing on the page. This is the one surface that earns an
// exception to the flat one-tone rule — a green edge and a 34px figure, where
// everything around it is a hairline and 13px.
//
// ⚠️ PROMINENCE AND HONESTY HAVE TO SCALE TOGETHER, and that is the whole
// design problem here. The total is NOT a measured figure:
//
//   superChatsUsd    REAL   — SuperChat creator share, 75%
//   predictionFeesUsd REAL  — prediction-market creator fee, 1% on resolve
//   dexFeesUsdEst    ESTIMATE — volume x bps. Credited to the creator's
//                    ["fee_vault", wallet] PDA (claimable below, through
//                    FeeVaultClaimCard) and ledgered NOWHERE, so it is
//                    arithmetic, not a read.
//   total            all three summed — so the headline MIXES two real legs
//                    with an estimate and cannot be labelled simply "real".
//
// And there is no earnings read layer at all yet: the only figure loadCreatorHub
// can hand this card is getDashboardDemo()'s fixture, and only under the
// viewer's demo switch. Otherwise `earnings` is null and the card says "Not
// tracked yet" over an em dash — never a sample dollar, never a confident $0.
//
// Making a fixture the biggest number on the page is exactly how a dashboard
// lies. The rule followed here: the louder the figure, the louder its
// provenance. The Preview marker sits ON the headline rather than in a corner,
// each leg states its own standing, and the estimated leg is visibly separated
// from the tracked ones. Do not quieten any of that to make the card prettier
// — if the marker ever feels too loud, the fix is a read layer, not a smaller
// chip.
import { cn } from "@/lib/utils";
import { formatUsd, formatUsd2 } from "@/lib/portfolio/format";
import type { CreatorEarningsVM } from "@/lib/dashboard/types";
import { FeeVaultClaimCard } from "./FeeVaultClaimCard";

/** Cents matter under $1,000 — the recurring streams print to the cent
 *  elsewhere ($595.20), and a rounded "$595" here reads as a different
 *  number on the next page. */
function money(n: number): string {
  return n < 1000 ? formatUsd2(n) : formatUsd(n);
}

function Leg({
  label,
  value,
  tracked,
  note,
}: {
  label: string;
  /** null = not tracked (no earnings figure at all) — renders "—". */
  value: number | null;
  /** False = arithmetic from volume, not a ledger read. Shown, not hidden. */
  tracked: boolean;
  note: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[10.5px] text-ink-500">{label}</span>
        {/* No figure, no provenance: a "Tracked" chip over "—" would contradict
            the headline's "Not tracked yet". */}
        {value != null ? (
          <span
            className={cn(
              "shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider",
              tracked
                ? "border-green-400/30 text-green-400"
                : "border-amber-400/30 text-amber-400"
            )}
          >
            {tracked ? "Tracked" : "Estimated"}
          </span>
        ) : null}
      </div>
      <div className="mt-1 text-[17px] font-extrabold tabular-nums text-white">
        {value == null ? "\u2014" : money(value)}
      </div>
      <div className="mt-0.5 text-[10.5px] leading-snug text-ink-500">{note}</div>
    </div>
  );
}

export function EarningsHero({
  earnings,
  dexFeeLabel,
  /** Rendered beneath the legs — the recurring-subscription figure when the
   *  caller has one to show. Optional: the Earnings tab passes its own. */
  footer,
}: {
  /** null = not tracked: no read layer, and the viewer's demo switch is off. */
  earnings: CreatorEarningsVM | null;
  dexFeeLabel: string;
  footer?: React.ReactNode;
}) {
  return (
    // The ONE place the flat charcoal takes an accent. A green hairline and a
    // faint green wash is enough to make this the first thing the eye lands
    // on without reintroducing the card-on-a-darker-page two-tone — the wash
    // is 3% of an accent, not a second surface colour.
    <section className="rounded-2xl border border-green-400/25 bg-[#151815] p-3.5">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
              What you've made
            </h3>
            {/* ⚠️ ON the headline, not tucked in a corner. There is no earnings
                read layer — a figure here is the demo fixture, and without
                the viewer's demo switch there is no figure at all. */}
            <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
              {earnings ? "Preview · no read layer yet" : "Not tracked yet"}
            </span>
          </div>
          <div
            className={cn(
              "mt-1 text-[34px] font-extrabold leading-none tabular-nums",
              earnings ? "text-green-400" : "text-ink-500"
            )}
          >
            {earnings ? money(earnings.total) : "\u2014"}
          </div>
          <div className="mt-1 text-[11px] text-ink-500">
            Super Chats + prediction fees + estimated DEX creator fees
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Leg
          label="Super Chats"
          value={earnings?.superChatsUsd ?? null}
          tracked
          note="75% creator share, paid on stream"
        />
        <Leg
          label="Prediction fees"
          value={earnings?.predictionFeesUsd ?? null}
          tracked
          note="1% of resolved market pots"
        />
        <Leg
          label="DEX swap fees"
          value={earnings?.dexFeesUsdEst ?? null}
          tracked={false}
          note={`${dexFeeLabel} credited to your fee vault, not ledgered`}
        />
      </div>

      {/* The withdrawable half of the creator legs: what the chain holds for
          this wallet in its two ["fee_vault", wallet] PDAs, and the Claim. */}
      <FeeVaultClaimCard />

      {footer}
    </section>
  );
}
