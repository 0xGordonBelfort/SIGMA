"use client";

// PreLaunchTab — /communities → Pre-launch. Tokens running pre-launch
// marketing (the founder's 2026-10-17 retitle of the marketing allocation)
// whose AIRDROP WINDOW IS OPEN, so you can grind for them while it runs.
// (Named Grinding for a day; founder renamed it 2026-10-15 — the tab is about
// the token's STATE, which is what a browser scans for, not about the
// activity.)
//
// ⚠️ "PRE-LAUNCH" IS THE AIRDROP WINDOW, NOT "NOT TRADING" (2026-10-17,
// §3.5a). The rows are the real campaigns (lib/grind/preLaunch.ts) — every
// one of which trades from its first day while its window runs 24 h to 21 d
// — or, only when there are none, the DEMO_MODE fixture. A row leaves the
// tab when its window closes.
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

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Hash, Search } from "lucide-react";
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
import { CONNECT_X_TO_BE_COUNTED, GrindXConnect, WHITELIST_ONLY_APPROVED } from "./GrindXConnect";

export function PreLaunchTab({
  projects,
  renderCard,
  gridClassName = CARD_GRID_CLASS,
}: {
  projects: GrindProjectVM[];
  /** The grid itself. The host passes the class its Communities tab uses
   *  at the moment (the dock-open 3-up column or the shared grid), so the
   *  two tabs' cards stay the same size by construction. Defaults to the
   *  shared grid. */
  gridClassName?: string;
  /** Supplied by the host so the card stays the host's own component —
   *  CommunityGridCard, fed a real CommunityCardVM. Clicking it opens the
   *  project's room, where the dock carries its grind board — or, for a
   *  token launched without a chat, the trading view with the board in its
   *  chat seat (§3.5a). */
  renderCard: (project: GrindProjectVM, index: number) => ReactNode;
}) {
  if (projects.length === 0) {
    // The honest empty state this file's own grammar calls for: name what is
    // missing rather than implying nobody is grinding.
    return (
      <div className="mt-5 flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#232723] bg-[#0e100e]/40 py-16 text-center">
        <Hash size={30} className="text-[#6f776f]" />
        <p className="max-w-sm text-sm text-[#8d968d]">
          No pre-launch marketing running yet. Tokens that switch on pre-launch
          marketing appear here while their window is open, with their
          leaderboard.
        </p>
      </div>
    );
  }

  return (
    /* ⚠️ THE GRID IS THE COMMUNITIES TAB'S, NOT A COPY OF IT (founder
       2026-10-16: the two tabs showed different card sizes, four smaller on
       Communities and three larger here). The host hands over the very
       class its Communities grid is using (gridClassName), inside the same
       container host, so the two tabs cannot drift apart.

       NO RAIL (founder 2026-11-24, the Creators layout pass: "When the
       docking station is closed, the main area shows just the normal
       community grid ... The leaderboards only appear when the docking
       station is open."). Top Pre-launches, the ranking that sat in a 320px
       rail beside these cards, is the hub's second dock view on this tab
       (TopPreLaunchesPanel, below; the host docks it), the seat Top
       Communities holds on the others. */
    <div className="mt-5">
      {/* THE FIXTURE MARKER STAYS ON SCREEN. It used to ride the rail's
          header only; with the ranking in the dock (closed by default), the
          grid of sample cards would otherwise read as real campaigns. Same
          chip, same rule: the rows' own `sample` mark, never the route. */}
      {projects.some((p) => p.sample === true) && (
        <div className="mb-3 flex justify-end max-lg:hidden">
          <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
            Preview — sample data
          </span>
        </div>
      )}
      <div className={CARD_GRID_HOST_CLASS}>
        <div className={gridClassName}>
          {projects.map((p, i) => renderCard(p, i))}
        </div>
      </div>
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
  // Pointer and focus are tracked on the WRAPPER (button + bubble), not the
  // button: the bubble now carries a control (Connect X, §3.5a), and with
  // the handlers on the button alone the bubble closed the moment the
  // pointer or the focus moved onto it — a control nobody could reach.
  const wrapRef = useRef<HTMLSpanElement>(null);
  // A tap fires (emulated) mouseenter and focus BEFORE its click, both of
  // which open the bubble — so a bare toggle on click shut it again in the
  // same gesture. An open that happened a moment ago is the tap's own, and
  // the click keeps it.
  const openedAt = useRef(0);
  const show = () => {
    if (!open) openedAt.current = Date.now();
    setOpen(true);
  };

  /* MET IS WHAT THE CHAIN LATCHED, NOT THE WOULD-BE COUNT (review fix,
     2026-10-17). `walletsQualified` is what the NEXT snapshot would assert;
     a publish the poll defers (the founder's Whitelist not yet saved on
     chain, an incomplete X pull) asserts nothing, so a would-be count above
     the threshold used to paint "Threshold met" green over an allocation
     that then burned. `thresholdMet` is read from the published snapshots
     (lib/grind/preLaunch.ts) — the publish at which the program latches. */
  const met = p.thresholdMet;
  const pct = met ? 100 : Math.min(100, (p.walletsQualified / p.walletsRequired) * 100);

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
    <span
      ref={wrapRef}
      className="relative inline-flex shrink-0"
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
      onFocus={show}
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          // Touch has no hover: a tap must latch it, and must not reach the
          // card underneath and navigate away from the thing being read.
          e.preventDefault();
          e.stopPropagation();
          if (Date.now() - openedAt.current < 400) setOpen(true);
          else setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-label={`${p.name} — pre-launch marketing details`}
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
          around, and z-30 to clear the neighbouring cards' hover lift.
          `top-6 pt-1` rather than `top-7`: the 4px between the glyph and
          the panel is the bubble's own padding, so a pointer travelling down
          into it never crosses a gap that reads as leaving. Not
          role="tooltip" any more — a tooltip holds no controls. */}
      <span
        aria-hidden={!open}
        className={cn(
          "absolute right-0 top-6 z-30 w-[260px] pt-1 text-left transition-opacity duration-150",
          open ? "opacity-100" : "pointer-events-none invisible opacity-0"
        )}
      >
      <span className="block rounded-xl border border-[#232723] bg-[#151815] p-3 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
            Threshold
          </span>
          <span className={cn("text-[12px] font-extrabold tabular-nums", tone.text)}>
            {/* The fixture has no chain to have latched anything. */}
            {met ? (p.sample ? "Met" : "Met on chain") : `${p.walletsQualified}/${p.walletsRequired} wallets`}
          </span>
        </span>

        <span className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-[#0e100e]">
          <span
            className="block h-full rounded-full transition-[width] duration-300"
            style={{ width: `${pct}%`, background: tone.bar }}
          />
        </span>

        {/* The would-be count, labelled as one — never the met signal. */}
        <span className="mt-1 block text-[10.5px] tabular-nums leading-snug text-[#8d968d]">
          {p.walletsQualified.toLocaleString()} of {p.walletsRequired.toLocaleString()}{" "}
          {p.walletsRequired === 1 ? "wallet" : "wallets"} would qualify at the next snapshot.
        </span>

        <span className="mt-2 block text-[11px] leading-snug text-[#c7cec7]">
          <span className="font-bold text-white">
            {p.allocationPct}% · {p.tokens.toLocaleString()} {p.ticker}
          </span>{" "}
          minted as extra supply on top of the billion; it pays out only if{" "}
          {p.walletsRequired} wallets qualify inside the{" "}
          {windowLabel(p.windowHours)} window.
        </span>

        <span className={cn("mt-1.5 block text-[11px] font-semibold leading-snug", tone.text)}>
          {met
            ? `Threshold met${p.sample ? "" : " on chain"} — it stays met. ${hoursLeftLabel(p.hoursLeft)} left to earn more.`
            : `${hoursLeftLabel(p.hoursLeft)} left; unless a snapshot carries ${p.walletsRequired} wallets by then, the whole allocation is burned.`}
        </span>

        <span className="mt-2 block border-t border-[#232723] pt-2 text-[10.5px] leading-snug text-[#6f776f]">
          Tag <span className="font-bold text-[#8d968d]">#{p.hashtag}</span> on X
          — not the ticker.{" "}
          {/* A Whitelist is never presented as open to anyone who connects
              X (review fix, 2026-10-17): the founder's "only dashboard-
              approved wallets participate", and the claim refuses the rest. */}
          {p.mode === "WHITELIST" ? WHITELIST_ONLY_APPROVED : CONNECT_X_TO_BE_COUNTED}{" "}
          Scores update every 24 hours; a post tagging more than one project
          splits its points evenly.
        </span>
        {/* The control the line above names (§3.5a), plus the viewer's own
            state — "Counted" only on the chain's say-so. Asks /api/x/me (and
            the chain) only once a peek is opened. A fixture has no campaign
            to be counted in, so it gets none. */}
        {p.sample ? null : (
          <GrindXConnect
            variant="peek"
            active={open}
            campaign={{ mint: p.card.mint, mode: p.mode, viewerIsCreator: p.viewerIsCreator }}
          />
        )}
      </span>
      </span>
    </span>
  );
}

/** Whole hours left, floored by the reader — "under 1h" for the last one,
 *  never a "0h" that reads as already closed. */
function hoursLeftLabel(h: number): string {
  return h < 1 ? "under 1h" : `${h}h`;
}


/* ── Top Pre-launches — the Pre-launch tab's ranking, a DOCK VIEW since
      2026-11-24 (the hub's LeaderboardsDockPanel shows it beside the
      engagement board on this tab, where Top Communities sits on the
      others). It fills the view's height: the header stays put and the list
      scrolls inside the panel.
      Ranked by COMBINED TOTAL POINTS across everyone grinding that hashtag
      (founder 2026-10-16) — not head-count, and not market cap, which does
      not exist for a token that has yet to trade (the cards show an em dash
      for exactly that reason). This panel ranks PROJECTS; the per-project
      board, which ranks PEOPLE and keeps the tilted gold/silver/bronze
      crowns, lives in each project room's dock. ── */
export function TopPreLaunchesPanel({
  projects,
}: {
  projects: GrindProjectVM[];
}) {
  /* THE PREVIEW CHIP FOLLOWS THE ROWS, NOT THE ROUTE (2026-10-17, §3.5a).
     It used to be a host flag the communities page set unconditionally,
     because every row this tab could show was a fixture. Real campaigns now
     reach it (lib/grind/preLaunch.ts), and the page never mixes the two —
     so the fixture's own `sample` mark decides, and a real row can never
     wear the chip. */
  const sample = projects.some((p) => p.sample === true);
  const ranked = [...projects].sort((a, b) => b.totalPoints - a.totalPoints);

  return (
    <section
      aria-label="Top Pre-launches"
      className={cn(RAIL_PANEL_CLASS, "flex h-full min-h-0 flex-col")}
    >
      <div className={RAIL_HEADER_CLASS}>
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          Top Pre-launches
        </span>
        {sample ? (
          <span className="ml-auto rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300 max-lg:hidden">
            Preview — sample data
          </span>
        ) : (
          <span className="ml-auto text-[10.5px] font-semibold text-[#6f776f]">
            by total points
          </span>
        )}
      </div>
      {ranked.length === 0 ? (
        // Always offered now (half of the dock's toggle on this tab), so an
        // empty cohort says so instead of leaving a blank panel.
        <p className="px-4 py-8 text-center text-[12px] leading-snug text-[#6f776f]">
          No pre-launch marketing running yet.
        </p>
      ) : (
      /* overflow-x-hidden: a row nudges 2px right on hover (RAIL_ROW_CLASS),
         and a vertical scroller is a horizontal one too, so without it
         the hover flickers a sideways scrollbar. (A plain comment: this
         is a ternary branch, where a braced one is a parse error.) */
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
      <ol className={RAIL_LIST_CLASS}>
        {ranked.map((p, i) => (
          <li
            key={p.id}
            className={RAIL_ROW_CLASS}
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
            <Link
              href={`/c/${p.card.mint}`}
              aria-label={`${p.name} pre-launch room`}
              className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-[5px] bg-black ring-1 ring-[#232723] transition hover:ring-green-400/60"
            >
              <CommunityArt
                ticker={p.ticker}
                motif={p.card.motif}
                hue={p.card.hue}
                imageUrl={p.card.imageUrl}
                tag="lb"
              />
            </Link>
            <span className="min-w-0 flex-1">
              <Link
                href={`/c/${p.card.mint}`}
                className="block max-w-full truncate text-left text-[12.5px] font-bold text-white transition hover:text-green-300"
              >
                {p.name}
              </Link>
              <span className="mt-px block truncate text-[10.5px] font-semibold tabular-nums text-[#6f776f]">
                @{p.card.creator.handle} · #{p.hashtag}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span
                className="block text-[12px] font-extrabold text-green-300"
                style={MC_GLOW}
              >
                {formatCount(p.totalPoints)}
              </span>
              <span className="mt-px block text-[10px] font-extrabold text-[#6f776f]">
                {formatCount(p.participants)} farming
              </span>
            </span>
          </li>
        ))}
      </ol>
      </div>
      )}
    </section>
  );
}
