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
import { CommunityArt } from "@/components/communities/CommunityArt";
import {
  MC_GLOW,
  RAIL_HEADER_CLASS,
  RAIL_LIST_CLASS,
  RAIL_PANEL_CLASS,
  RAIL_ROW_CLASS,
} from "@/components/communities/railChrome";
import { formatCount } from "@/lib/streams/format";
import { windowLabel } from "@/lib/grind/marketing";
import {
  CARD_GRID_CLASS,
  CARD_GRID_HOST_CLASS,
} from "@/components/communities/cardGrid";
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
    /* ⚠️ THE OUTER TRACKS MATCH THE COMMUNITIES BAND EXACTLY, and the grid
       itself is the SHARED constant — not a copy of it (founder 2026-10-16:
       the two tabs showed different card sizes, four smaller on Communities
       and three larger here). Three things differed and all three moved the
       card width: the rail was minmax(320px,380px) against Communities'
       fixed 320px, the gap was 4 against 5/8, and the grid stopped at 3
       columns. Copying the strings would have fixed it until the next time
       one side was retuned; importing the constant is what actually keeps
       them in tandem. */
    <div className="mt-5 grid items-start gap-5 min-[1080px]:grid-cols-[minmax(0,1fr)_320px] min-[1080px]:gap-8">
      <div className={CARD_GRID_HOST_CLASS}>
      <div className={CARD_GRID_CLASS}>
        {projects.map((p) =>
          renderCard(p, selected?.id === p.id, () => setSelectedId(p.id))
        )}
      </div>
      </div>

      <aside aria-label="Pre-launch rail" className="flex min-w-0 flex-col gap-4">
        {/* "Best Pre-launches" takes the seat Top Communities holds on the
            other tab, and uses the SAME chrome constants rather than a copy
            (founder 2026-10-16: "same layout as the communities one"). The
            selected project's grind board sits under it, so picking a card
            still answers "who is grinding THIS one" without displacing the
            tab-wide ranking. */}
        <BestPreLaunchesPanel
          projects={projects}
          selectedId={selected?.id ?? null}
          onSelect={setSelectedId}
        />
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
    // Seated in the card's TITLE ROW, immediately left of the ⋮ (founder
    // 2026-10-15). It takes the ⋮'s own geometry — h-6 w-6, rounded-[5px],
    // shrink-0 — so the two read as a matched pair of trailing affordances
    // rather than one control wearing a different hat.
    <span className="relative inline-flex shrink-0">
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
        /* The ⋮'s geometry verbatim, in green. Green is the app's "you can
           act on this" colour, and with the selection border gone this icon
           is the card's ONLY affordance signal. */
        className={cn(
          "grid h-6 w-6 shrink-0 place-items-center rounded-[5px] transition",
          open
            ? "bg-green-400/15 text-green-300"
            : "text-green-400 hover:-translate-y-px hover:bg-green-400/10 hover:text-green-300 active:scale-90"
        )}
      >
        <Search size={13} strokeWidth={2.5} />
      </button>

      {/* The bubble. Right-anchored so it cannot push the card's own layout
          around, and z-30 to clear the neighbouring cards' hover lift. */}
      <span
        role="tooltip"
        aria-hidden={!open}
        className={cn(
          "absolute right-0 top-7 z-30 w-[260px] rounded-xl border border-[#232723] bg-[#151815] p-3 text-left shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] transition-opacity duration-150",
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


/* ── Best Pre-launches — the Pre-launch tab's right rail.
      Ranked by ATTENTION, which for a token that does not trade yet is the
      only honest signal available: there is no market cap to sort on (the
      cards show an em dash for exactly that reason), so the ranking is the
      size of the grind cohort. ── */
function BestPreLaunchesPanel({
  projects,
  selectedId,
  onSelect,
}: {
  projects: GrindProjectVM[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const ranked = [...projects].sort((a, b) => b.grinders - a.grinders);

  return (
    <section className={RAIL_PANEL_CLASS}>
      <div className={RAIL_HEADER_CLASS}>
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          Best Pre-launches
        </span>
        <span className="ml-auto text-[10.5px] font-semibold text-[#6f776f]">
          by attention
        </span>
      </div>
      <ol className={RAIL_LIST_CLASS}>
        {ranked.map((p, i) => (
          <li
            key={p.id}
            className={cn(
              RAIL_ROW_CLASS,
              selectedId === p.id && "min-[1080px]:bg-white/[0.06]"
            )}
          >
            <span
              className={cn(
                "w-[18px] shrink-0 text-center text-[11.5px] font-bold tabular-nums",
                i < 3 ? "text-green-300" : "text-[#6f776f]"
              )}
              style={i < 3 ? MC_GLOW : undefined}
            >
              {i + 1}
            </span>
            <button
              type="button"
              onClick={() => onSelect(p.id)}
              aria-label={`Show the #${p.hashtag} grind leaderboard`}
              className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-[5px] bg-black ring-1 ring-[#232723] transition hover:ring-green-400/60"
            >
              <CommunityArt
                ticker={p.ticker}
                motif={p.card.motif}
                hue={p.card.hue}
                imageUrl={p.card.imageUrl}
                tag="lb"
              />
            </button>
            <span className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onSelect(p.id)}
                className="block max-w-full truncate text-left text-[12.5px] font-bold text-white transition hover:text-green-300"
              >
                {p.name}
              </button>
              <span className="mt-px block truncate text-[10.5px] font-semibold tabular-nums text-[#6f776f]">
                @{p.card.creator.handle} · #{p.hashtag}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span
                className="block text-[12px] font-extrabold text-green-300"
                style={MC_GLOW}
              >
                {formatCount(p.grinders)}
              </span>
              <span className="mt-px block text-[10px] font-extrabold text-[#6f776f]">
                grinding
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
