// The flat-charcoal surface recipe for the Dashboard — written as LITERAL
// HEX, deliberately, for a reason that is easy to get backwards.
//
// ── THE CHARCOAL WAS ALREADY HALF-THERE, WHICH IS WHY THE BUG LOOKED ODD ──
//
// AppShell.tsx:325 mounts <TwoToneTheme /> shell-wide, and that component
// (chrome/TwoToneTheme.tsx) rewrites the ink classes with !important on every
// (app) route:
//
//   .bg-ink-800                 -> #151815     .border-ink-700  -> #232723
//   .bg-ink-950/900/850         -> #0e100e     .border-ink-800  -> #232723
//   [class~="bg-ink-900/60"]    -> rgba(14,16,14,.72)
//   .bg-ink-700                 -> #1e221e     .border-ink-600  -> #2c322c
//
// So on /portfolio and /dashboard, `bg-ink-800 border-ink-700` ALREADY paints
// the same #151815-on-#232723 plate the semi-expanded trading modals wear.
// The founder's "match the flat charcoal" is not a request to repaint the ink
// tokens — they are already correct on the live route.
//
// WHAT IS ACTUALLY WRONG is the WHITE-ALPHA IDIOM, which TwoToneTheme cannot
// reach because it has no ink class to hook: `border-white/[0.08]`,
// `divide-white/[0.05]`, `ring-white/5`, `hover:bg-white/[0.03]`,
// `border-t border-white/[0.06]`, and one inline "#34343C". Those are the
// pale hairlines and outlines sitting on top of an already-charcoal plate —
// 41 of them across the five Dashboard files. They are the lines.
//
// ── WHY LITERAL HEX AND NOT INK TOKENS ──
//
// Because the preview routes do NOT mount TwoToneTheme. /portfolio-preview
// (page.tsx) and /dashboard-preview (page.tsx) live OUTSIDE the (app) group,
// so they never get AppShell. Written as `bg-ink-800`, every surface renders
// #242429 there — a full step lighter — on exactly the routes used to review
// and screenshot the design. Written as #151815, both the real route and the
// preview agree. That is the whole argument; do not "tidy" these back into
// ink tokens.
//
// Palette steps are TwoToneTheme's own, from its header comment:
//   #0e100e page ground   #151815 raised plate   #161916 control
//   #1e221e active        #232723 border         #8b938b muted text
// plus #c9d1c9 for body copy and #0F120F for a well recessed below the plate.
//
// ⚠️ SIX FILES ALREADY HAND-COPY THE PLATE STRING and are deliberately NOT
// refactored here (DockSemiExpanded.tsx:469, DockMarketSemiRedesign.tsx,
// TradeViewV2.tsx:128, Tv2AdPanel.tsx, MarketViewV2.tsx:50,
// trade-view-v2/[mint]/loading.tsx). They work, they are on the trading side,
// and rewriting six live surfaces to prove a point about DRY is how an
// unrelated regression gets into a design pass. New and restyled surfaces
// import from here; the copies can adopt it when someone is in those files
// anyway.

// ── ONE TONE. THE TWO-TONE TREATMENT IS GONE (founder, 2026-10-09) ──────
//
// The dashboard used to carry THREE tonal steps stacked inside each other:
//   #0e100e  the page ground
//   #151815  the card plate sitting on it
//   black/25 a well sitting inside the card
// which is what reads as "two-tone" — a card is a lighter box on a darker
// page, and then a darker box inside the lighter box. Ten of those nested
// wells were on the creator half alone.
//
// Now there is ONE tone. Cards do not paint a fill at all: they sit directly
// on the page ground and are defined by their #232723 edge. A well inside a
// card is spacing and a label, not another box. Flat means flat.
//
// ⚠️ THE BORDER IS NOW THE ONLY THING THAT MAKES A CARD A CARD, so it is not
// optional on any surface that needs to read as one. Previously the fill did
// half that work and a borderless tile still just about held; it will not now.

/** The card edge. No fill — the page ground shows through, which is the whole
 *  point of the one-tone pass. A border here is a card EDGE, not a rule; see
 *  NO_LINES. */
export const SURFACE = "rounded-2xl border border-[#232723]";

/** The compact cue card: same plate, tighter radius and padding. This is the
 *  default for Dashboard sections — the founder's note was that everything
 *  should sit "in compact cue-card sections instead of long stretched rows".
 *
 *  ⚠️ THE BORDER IS MANDATORY HERE, NOT DECORATIVE. #151815 is three RGB
 *  points off the #0e100e page ground, so a borderless plate is invisible.
 *  The old `bg-ink-900/60` tiles got away with it only because their parent
 *  was the lighter #242429. */
export const CUE_CARD = "rounded-xl border border-[#232723] p-3";

/** A figure block inside a card. NOT a recessed well any more — under the
 *  one-tone rule it paints no fill either, so a card never contains a second
 *  box of a different shade. A hairline edge and padding are enough to group
 *  a label with its number. */
export const WELL = "rounded-lg border border-[#232723] p-2.5";

/** A row inside a card. No bottom border — rows are separated by the gap and
 *  the hover state, never by a rule. */
export const ROW =
  "flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors duration-150 hover:bg-[#1e221e]";

/** An unfilled track (allocation bars, sliders). Matches
 *  SimpleSwapPanel.tsx:230's canonical `rgba(255,255,255,0.10)`. */
export const TRACK = "bg-white/10";

/** Profile pictures and token graphics. The founder asked for "square
 *  rounded-corner borders", which is the app's existing `.avatar-square`
 *  helper (globals.css:54 — 8px radius + overflow hidden), NOT `rounded-full`.
 *  Pair with an explicit size and `object-cover`.
 *
 *  ⚠️ APPLIES TO AVATARS AND TOKEN ART ONLY. Pills, slider thumbs, toggle
 *  knobs, status LEDs and legend dots stay round — they are not pictures. */
export const TOKEN_ART = "avatar-square shrink-0 bg-[#0F120F] object-cover";

/** A section heading above a group of cue cards. */
export const SECTION_H =
  "mb-2 text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]";

/** The segmented-control track shared by PortfolioTabs, DashboardTabs and
 *  DashboardModeSwitch — all three co-render on /portfolio in Creator mode,
 *  so they must be changed together or they visibly disagree. */
export const PILL_TRACK =
  "inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#0e100e] p-1";

/** Density: gap between cue cards in a grid, and a section's bottom margin.
 *
 *  ⚠️ GAP FLOOR IS 2 (8px). Below that, bordered plates touch and read as one
 *  slab with internal rules — which manufactures exactly the line idiom this
 *  pass removes. */
export const CARD_GAP = "gap-2.5";
export const SECTION_GAP = "mb-3";

/** ⚠️ WHAT "NO LINES" MEANS, recorded here because it is the rule most likely
 *  to come back by habit. Cards separate things now; rules do not. No
 *  `divide-y` / `divide-white/*` / `divide-ink-*`, no `border-b`/`border-t`
 *  as a row separator, no `<hr>`, and no `ring-1 ring-inset ring-white/5`
 *  outline on a control — that white ring IS the line idiom, drawn around a
 *  button instead of under a row. The border on SURFACE is the card's own
 *  edge and stays. If two things need separating, give them two cards. */
export const NO_LINES = true as const;
