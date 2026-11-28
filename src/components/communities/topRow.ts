// The hub's first row — the Communities | Frats | Pre-launch pills and the
// + Create CTA — and how far it sits from what is above it.
//
// On a page of its own (the dev /preview shell) it sits directly under the
// shell's top bar. In the DEX's Creators tab (founder 2026-11-23: Creators IS
// the communities hub) it sits under the Terminal's tab row, which already
// carries its own spacing (the hub's own carousel follows this row, as it
// did on /communities). CommunitiesView and the tab's CommunitiesSkeleton
// read the same constant, so the skeleton → hub swap does not shift the page.
export const TOP_ROW_MARGIN = {
  page: "mt-6",
  inTerminal: "mt-3",
} as const;
