"use client";

// PreLaunchTab — /communities → Pre-launch. Tokens that are NOT LIVE YET but
// are running the marketing allocation, so you can grind for them before they
// launch. (Named Grinding for a day; founder renamed it 2026-10-15 — the tab
// is about the token's STATE, which is what a browser scans for, not about
// the activity.)
//
// ⚠️ THE CARDS ARE THE COMMUNITY CARDS. NOT LOOKALIKES (founder 2026-10-15).
// This file owns NO card markup. The host passes `renderCard`, and
// CommunitiesView satisfies it with the same CommunityGridCard the
// Communities grid uses, fed a real CommunityCardVM. Same creator graphic,
// same metrics, same layout — because it is literally the same component.
// The ONLY addition is <GrindPeek/>, the green magnifier below.
//
// An earlier pass here reimplemented the card "on the same eyelines". That is
// exactly the drift this arrangement prevents: a copy tracks the original
// until someone changes the original.
//
// ⚠️ LITERAL HEX, MATCHED TO TwoToneTheme. This renders on BOTH an (app)
// route (where TwoToneTheme repaints the ink scale with !important) and the
// -preview route (where it is never mounted). The hexes are what the theme
// paints — #0e100e, #151815, #232723 — so it sits flush with its ink-*
// neighbours on the real page and looks the same where it gets reviewed.

import { useState, type ReactNode } from "react";
import { Hash, Search } from "lucide-react";
import { GrindLeaderboard } from "./GrindLeaderboard";
import { windowLabel } from "@/lib/grind/marketing";
import type { GrindProjectVM } from "@/lib/grind/types";
import { cn } from "@/lib/utils";

export function PreLaunchTab({
  projects,
  preview = false,
  renderCard,
}: {
  projects: GrindProjectVM[];
  preview?: boolean;
  /** Supplied by the host so the card stays the host's own component.
   *  `onSelect` rides CommunityGridCard's existing `onNavigate` hook — the
   *  same seam the gated "peek chart in dock" path uses to preventDefault()
   *  instead of navigating — so selecting a project needs no change to the
   *  card and no second click target. */
  renderCard: (
    project: GrindProjectVM,
    selected: boolean,
    onSelect: () => void
  ) => ReactNode;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    projects[0]?.id ?? null
  );
  const selected = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;

  if (projects.length === 0) {
    // The honest empty state this file's own grammar calls for: name what is
    // missing rather than implying nobody is grinding.
    return (
      <div className="mt-5 flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#232723] bg-[#0e100e]/40 py-16 text-center">
        <Hash size={30} className="text-[#6f776f]" />
        <p className="max-w-sm text-sm text-[#8d968d]">
          No pre-launch grinds running yet. Tokens that switch on the marketing
          allocation appear here before they go live, with their leaderboard.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-5 grid grid-cols-1 items-start gap-4 min-[1080px]:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]">
      <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 min-[1240px]:grid-cols-3">
        {projects.map((p) =>
          renderCard(p, selected?.id === p.id, () => setSelectedId(p.id))
        )}
      </div>

      <aside aria-label="Grind leaderboard" className="min-w-0">
        {selected ? (
          <GrindLeaderboard
            tag={selected.hashtag}
            rows={selected.board}
            preview={preview}
          />
        ) : null}
      </aside>
    </div>
  );
}

/* ── GrindPeek — the one addition to an otherwise untouched community card.
      A small GREEN magnifier; on hover it opens a bubble carrying everything
      the card has no room for: threshold bar, allocation in full, the window,
      and the burn condition.

      Hover OR focus OR tap, never CSS group-hover: a control whose only job
      is revealing information must not strand keyboard and touch users. ── */
export function GrindPeek({ p }: { p: GrindProjectVM }) {
  const [open, setOpen] = useState(false);

  const met = p.walletsQualified >= p.walletsRequired;
  const pct = Math.min(100, (p.walletsQualified / p.walletsRequired) * 100);

  // "At risk" is deliberately not just "behind": it is behind AND nearly out
  // of time. The burn is the consequence that needs to be legible BEFORE it
  // happens, not reported afterwards.
  const atRisk = !met && p.hoursLeft <= p.windowHours * 0.2;

  const tone = met
    ? { bar: "#4ade80", text: "text-[#4ade80]" }
    : atRisk
      ? { bar: "#f87171", text: "text-[#f87171]" }
      : { bar: "#fbbf24", text: "text-[#fbbf24]" };

  return (
    // AN OVERLAY, not something handed to the card. Absolutely placed over
    // the art's top-right — the seat the gate lock takes on a gated
    // community, free here because a pre-launch token is never gated or live.
    // The card beneath is untouched, which is the whole point: the two grids
    // render the same component with the same markup.
    <span className="absolute right-2 top-2 z-10 inline-flex">
      <button
        type="button"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          // Touch has no hover: a tap must latch it, and must not reach the
          // card underneath and navigate away from the thing being read.
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-label={`${p.name} — pre-launch grind details`}
        /* The gate lock's chip grammar verbatim — 28px, dark translucent,
           inset ring, backdrop blur — so it reads as one of the card's own
           art seals rather than a control bolted on top. Green because that
           is the colour the founder asked for and the one this app uses for
           "you can act on this". */
        className={cn(
          "grid h-7 w-7 place-items-center rounded-lg bg-black/65 ring-1 ring-inset backdrop-blur-md transition-colors",
          open
            ? "text-green-300 ring-green-300/40 shadow-[0_0_10px_-2px_rgba(74,222,128,0.5)]"
            : "text-green-400 ring-green-400/25 hover:text-green-300 hover:ring-green-300/40"
        )}
      >
        <Search size={14} strokeWidth={2.5} />
      </button>

      {/* The bubble. Right-anchored so it cannot push the card's own layout
          around, and z-30 to clear the neighbouring cards' hover lift. */}
      <span
        role="tooltip"
        aria-hidden={!open}
        className={cn(
          "absolute right-0 top-9 z-30 w-[260px] rounded-xl border border-[#232723] bg-[#151815] p-3 text-left shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] transition-opacity duration-150",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
            Threshold
          </span>
          <span className={cn("text-[12px] font-extrabold tabular-nums", tone.text)}>
            {p.walletsQualified}/{p.walletsRequired} wallets
          </span>
        </span>

        <span className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-[#0e100e]">
          <span
            className="block h-full rounded-full transition-[width] duration-300"
            style={{ width: `${pct}%`, background: tone.bar }}
          />
        </span>

        <span className="mt-2 block text-[11px] leading-snug text-[#c7cec7]">
          <span className="font-bold text-white">
            {p.allocationPct}% · {p.tokens.toLocaleString()} {p.ticker}
          </span>{" "}
          minted as extra supply on top of the billion if {p.walletsRequired}{" "}
          wallets qualify inside the {windowLabel(p.windowHours)} window.
        </span>

        <span className={cn("mt-1.5 block text-[11px] font-semibold leading-snug", tone.text)}>
          {met
            ? `Threshold met — ${p.hoursLeft}h left to add more.`
            : `${p.hoursLeft}h left; miss it and the whole allocation is burned.`}
        </span>

        <span className="mt-2 block border-t border-[#232723] pt-2 text-[10.5px] leading-snug text-[#6f776f]">
          Tag <span className="font-bold text-[#8d968d]">#{p.hashtag}</span> on X
          to qualify — not the ticker. Counted every 24 hours; a post tagging
          more than one project splits its points evenly.
        </span>
      </span>
    </span>
  );
}
