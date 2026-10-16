// The community card grid — ONE definition, used by the Communities tab and
// the Pre-launch tab (founder 2026-10-16: "both tabs use the identical grid
// logic so they always stay in tandem").
//
// ⚠️ CONTAINER QUERIES, NOT VIEWPORT BREAKPOINTS, AND THAT IS THE POINT.
// The rule is "three across when the nav is expanded, four on ultra-wide —
// whatever fits", and the thing that changes when the nav expands or the
// right rail appears is the CONTENT width, not the window width. Viewport
// breakpoints cannot see either: `min-[1240px]:grid-cols-4` flows four cards
// whether the sidebar is expanded, collapsed, or absent, so the card size
// swings with chrome the breakpoint knows nothing about. That is exactly how
// the two tabs ended up at different sizes — same window, different content
// width, both asking the window.
//
// Steps are TUNED TO MEASURED CONTENT WIDTHS, not guessed from card size:
//   • 1440px window, nav expanded, rail present → 681px  → 3 across
//   • 1900px window, nav expanded               → 1141px → 4 across
//   • 1900px window, nav collapsed              → 1353px → 4 across, bigger
//   • ~1100px window                            → 597px  → 2 across
// The 1440-expanded case is the one the rule names ("three across when the
// nav is expanded"), and it lands at 681px — which is why the 3-up step sits
// at 640 and not at the ~720 a 230px-card calculation would suggest. Cards
// run ~216px there; that is the trade the rule asks for.
//
// ⚠️ BOTH CONSTANTS OR NEITHER. The `@[…]` variants resolve against the
// nearest ancestor carrying `@container`; drop the host class and every
// query silently fails to match, leaving a permanent one-column grid.

/** Goes on the grid's immediate parent — it establishes the size container
 *  the steps below are measured against. */
export const CARD_GRID_HOST_CLASS = "@container";

/** Goes on the grid itself. */
export const CARD_GRID_CLASS =
  "grid grid-cols-1 gap-x-4 gap-y-6 @[440px]:grid-cols-2 @[640px]:grid-cols-3 @[940px]:grid-cols-4";
