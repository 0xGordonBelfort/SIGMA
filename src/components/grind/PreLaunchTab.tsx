"use client";

// PreLaunchTab — /communities → Pre-launch. Tokens that are NOT LIVE YET but
// are running the marketing allocation, so you can grind for them before they
// launch. (Named Grinding for a day; founder renamed it 2026-10-15 — the tab
// is about the token's STATE, which is what a browser is scanning for, not
// about the activity.)
//
// This is the surface CommunitiesView's own header has described as "coming"
// since 2026-10-13: "launches that are NOT live yet but are being actively
// grinded for. Same card graphics, same breakdown, same layout — the
// difference is the thing being ranked, not the furniture."
//
// ⚠️ THE CARD STATES THE DEAL; THE BOARD RANKS PEOPLE (founder 2026-10-15).
// Threshold, window, allocation and the burn condition live on the left cue
// card and NEVER on the leaderboard beside it. A board cluttered with fine
// print stops being a ranking, and fine print buried in a board stops being
// readable before it matters.
//
// ⚠️ LITERAL HEX, MATCHED TO TwoToneTheme. This component renders on BOTH an
// (app) route (where TwoToneTheme repaints the ink scale with !important) and
// the -preview route (where it is never mounted). The hexes below are exactly
// what the theme paints — #0e100e for ink-850/900/950, #151815 for ink-800,
// #232723 for the borders — so the cards sit flush with their ink-* neighbours
// on the real page and look the same on the page where they get reviewed.

import { useState } from "react";
import { Flame, Hash, Search, Users } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { GrindLeaderboard } from "./GrindLeaderboard";
import { formatCount } from "@/lib/streams/format";
import { windowLabel } from "@/lib/grind/marketing";
import type { GrindProjectVM } from "@/lib/grind/types";
import { cn } from "@/lib/utils";

export function PreLaunchTab({
  projects,
  preview = false,
}: {
  projects: GrindProjectVM[];
  preview?: boolean;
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
        {projects.map((p) => (
          <ProjectCueCard
            key={p.id}
            p={p}
            selected={selected?.id === p.id}
            onSelect={() => setSelectedId(p.id)}
          />
        ))}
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

/* ── The cue card — the STANDARD TOKEN-METRIC LAYOUT (founder 2026-10-15),
      not a bespoke one. CommunityGridCard is itself "CreatorTokenCueCard's
      grid layout verbatim", so this card reuses the same four eyelines and
      only substitutes what a pre-launch token actually has:

        ticker line   $TICKER          →  time left   (the age-stamp slot)
        figure line   80.0M ALLOC      →  31/40       (the 24h-delta slot)
        identity line #hashtag         →  grinders    (the member-count slot)

      WHAT IS NOT ON THE FACE: the threshold bar and the fine print. They did
      not fit without breaking those eyelines, which is the whole reason the
      magnifier exists — see PeekPanel. ── */
function ProjectCueCard({
  p,
  selected,
  onSelect,
}: {
  p: GrindProjectVM;
  selected: boolean;
  onSelect: () => void;
}) {
  // Hover OR focus OR tap. Pure CSS group-hover would strand both keyboard
  // and touch users on a control whose only job is revealing information.
  const [peek, setPeek] = useState(false);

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

  const alloc =
    p.tokens >= 1_000_000
      ? `${(p.tokens / 1_000_000).toFixed(p.tokens % 1_000_000 === 0 ? 0 : 1)}M`
      : formatCount(p.tokens);

  return (
    <article className="group relative min-w-0 text-left transition-transform duration-200 ease-out will-change-transform hover:-translate-y-[3px]">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        /* The art is the whole control, so without this the button reaches a
           screen reader as an unnamed toggle — confirmed in the accessibility
           tree, where all four read as bare `button` with no name. */
        aria-label={`${p.name} — show the #${p.hashtag} grind leaderboard`}
        className={cn(
          "relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl bg-black transition-shadow duration-200 group-hover:shadow-[0_14px_34px_-18px_rgba(0,0,0,0.7)]",
          selected && "ring-2 ring-green-400/70 ring-offset-2 ring-offset-[#0e100e]"
        )}
      >
        <span className="absolute inset-0 block transition-transform duration-300 ease-out group-hover:scale-[1.03]">
          <CommunityArt
            ticker={p.ticker}
            motif={p.motif}
            hue={p.hue}
            imageUrl={p.imageUrl}
            tag="thumb"
          />
        </span>
        {/* Not a LivePill — the whole point of this tab is that it ISN'T
            live. Pre-launch reads as a neutral seal, not a status light. */}
        <span className="absolute left-2 top-2 rounded-lg bg-black/65 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#c7cec7] ring-1 ring-inset ring-white/15 backdrop-blur-md">
          Pre-launch
        </span>
        {atRisk ? (
          <span
            className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-lg bg-black/65 text-[#f87171] ring-1 ring-inset ring-[#f87171]/30 backdrop-blur-md"
            title="Behind the threshold with little time left"
          >
            <Flame size={14} strokeWidth={2.25} />
          </span>
        ) : null}

        <PeekPanel
          p={p}
          pct={pct}
          met={met}
          tone={tone}
          open={peek}
        />
      </button>

      {/* title row — 15px/700, with the magnifier in the cue card's own
          trailing-affordance slot (where CommunityGridCard seats its ⋮). */}
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5 px-0.5">
        <span className="min-w-0 flex-1 truncate text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white">
          {p.name}
        </span>
        <button
          type="button"
          onMouseEnter={() => setPeek(true)}
          onMouseLeave={() => setPeek(false)}
          onFocus={() => setPeek(true)}
          onBlur={() => setPeek(false)}
          onClick={(e) => {
            // Touch has no hover: a tap must latch it, and must not also
            // fall through to selecting the card.
            e.stopPropagation();
            setPeek((v) => !v);
          }}
          aria-expanded={peek}
          aria-label={`${p.name} — threshold and terms`}
          className={cn(
            "grid h-6 w-6 shrink-0 place-items-center rounded-lg transition-colors",
            peek
              ? "bg-white/10 text-white"
              : "text-[#6f776f] hover:bg-white/5 hover:text-white"
          )}
        >
          <Search size={13} strokeWidth={2.5} />
        </button>
      </div>

      {/* ticker line — the countdown rides the age-stamp slot. */}
      <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 text-[12px] font-medium text-[#6f776f]">
        <span className="min-w-0 truncate">${p.ticker}</span>
        <span className={cn("shrink-0 tabular-nums", atRisk && tone.text)}>
          {p.hoursLeft}h left
        </span>
      </div>

      {/* figure line — 17px/800 + small label, exactly the MC eyeline; the
          threshold ratio takes the 24h-delta slot opposite it. */}
      <div className="mt-[7px] flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 text-[17px] font-extrabold tracking-[-0.01em] tabular-nums text-white">
          {alloc}
          <span className="ml-1 text-[10px] font-semibold tracking-[0.04em] text-[#5b635b]">
            ALLOC
          </span>
        </div>
        <span className={cn("shrink-0 text-[12px] font-semibold tabular-nums", tone.text)}>
          {p.walletsQualified}/{p.walletsRequired}
        </span>
      </div>

      {/* identity line — the hashtag takes the creator-handle slot, grinders
          the member-count slot. The HASHTAG, not the ticker: tickers collide
          on X and pull up charts, which is why the mechanic uses tags. */}
      <div className="mt-[9px] flex items-center justify-between gap-2 px-0.5">
        <span className="min-w-0 truncate text-[12.5px] font-bold text-[#8d968d]">
          #{p.hashtag}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums text-[#6f776f]">
          <Users size={11} strokeWidth={2.5} />
          {formatCount(p.grinders)}
        </span>
      </div>
    </article>
  );
}

/* ── The magnifier reveal — everything the four eyelines above could not
      carry without breaking them: the threshold bar, the allocation in full,
      the window, and the burn condition.

      It covers the ART, not the metrics, so the numbers a browser is scanning
      stay put while the detail arrives over the picture. ── */
function PeekPanel({
  p,
  pct,
  met,
  tone,
  open,
}: {
  p: GrindProjectVM;
  pct: number;
  met: boolean;
  tone: { bar: string; text: string };
  open: boolean;
}) {
  return (
    <span
      aria-hidden={!open}
      className={cn(
        "absolute inset-0 flex flex-col justify-end gap-2 bg-black/82 p-3 text-left backdrop-blur-sm transition-opacity duration-150",
        open ? "opacity-100" : "pointer-events-none opacity-0"
      )}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8d968d]">
          Threshold
        </span>
        <span className={cn("text-[12px] font-extrabold tabular-nums", tone.text)}>
          {p.walletsQualified}/{p.walletsRequired} wallets
        </span>
      </span>

      <span className="block h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <span
          className="block h-full rounded-full transition-[width] duration-300"
          style={{ width: `${pct}%`, background: tone.bar }}
        />
      </span>

      <span className="block text-[11px] leading-snug text-[#c7cec7]">
        <span className="font-bold text-white">
          {p.allocationPct}% · {p.tokens.toLocaleString()} {p.ticker}
        </span>{" "}
        minted as extra supply on top of the billion if {p.walletsRequired}{" "}
        wallets qualify inside the {windowLabel(p.windowHours)} window.
      </span>

      <span className={cn("block text-[11px] font-semibold leading-snug", tone.text)}>
        {met
          ? `Threshold met — ${p.hoursLeft}h left to add more.`
          : `${p.hoursLeft}h left; miss it and the whole allocation is burned.`}
      </span>

      <span className="block text-[10.5px] leading-snug text-[#8d968d]">
        Tag #{p.hashtag} on X to qualify. Counted every 24 hours; a post
        tagging more than one project splits its points evenly.
      </span>
    </span>
  );
}
