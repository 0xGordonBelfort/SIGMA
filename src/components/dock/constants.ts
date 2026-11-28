// Shared Docking Station constants — imported by AppShell (page
// allowlist), DockStation (defaults / cap) and the /api/me/dock route
// (id validation). Plain TS module: safe in both server and client
// graphs. The DockModuleId import below is type-only, so the route
// never pulls the module components' runtime graph.
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import type { DockModuleId } from "@/components/dock/modules";

/** Pages that render the desktop Docking Station column. Matched by
 *  pathname prefix (exact segment match — "/clips" matches "/clips"
 *  and "/clips/abc", never "/clipsfoo"). The dock intentionally does
 *  NOT appear on Terminal, live rooms, DMs, Max AI or Portfolio — add
 *  new feed-style pages here.
 *
 *  ⚠️ "Marketplace" USED TO BE ON THAT EXCLUSION LIST AND NO LONGER IS
 *  (founder 2026-10-11: "dock open by default with Collections up"). The
 *  /diamonds Collections tab took the full marketplace redesign, and that
 *  layout BRANCHES on whether the dock column is out — hero 1-up vs 2-up,
 *  artists 3-up vs 4-up, the 404 grid 2-up vs 3-up. Without /diamonds in
 *  this list `dockExtended` still reads true (it is the provider default)
 *  while no column renders, so the page lays itself out around a dock that
 *  is not there and wastes a third of the width. */
export const DOCK_PAGE_PREFIXES = [
  "/feed",
  "/profile",
  "/notifications",
  "/clips",
  // Founder 2026-08-18: the Max orb opens the Docking Station (pushing
  // content left, the For You/Profile behavior) on the Communities +
  // Syndicates surfaces AND inside both chat rooms.
  // /communities itself 307s to the DEX's Creators tab since 2026-11-23
  // (that tab registers the dock as a page dock, not by route), but this
  // entry and its full-width twin below STAY: the dev /preview shell mounts
  // the hub under pathnameOverride="/communities" and gets its dock column
  // and full width from them.
  "/communities",
  "/c",
  "/s",
  "/sq",
  // The Diamond Marketplace — its Collections tab is the marketplace
  // redesign, which is a dock-aware layout. See the note above.
  "/diamonds",
  // Dev-only layout replicas of /feed and /profile, now consolidated onto
  // the single /preview route (?view=foryou | profile). It 404s in
  // production, so this entry is inert there. The replicas need the dock
  // column (and its orb toggle) exactly like the real pages they mirror.
  "/preview",
] as const;

/** Dock pages that keep FULL-WIDTH content beside the column (founder
 *  2026-08-18): the Communities hub + both chat rooms are designed
 *  full-bleed — the X-style 680px reading cap is for the feed-like
 *  pages only. Subset of DOCK_PAGE_PREFIXES. */
export const FULL_WIDTH_DOCK_PREFIXES = [
  "/communities",
  "/c",
  "/s",
  "/sq",
] as const;

/** Routes that take the full column WITHOUT their children doing so.
 *
 *  /diamonds is the marketplace board: it is authored at max-w-[1600px] with
 *  a 5-up grid at 1200px and 6-up at 1600px, so the X-style 680px reading cap
 *  MainColumn applies to dock pages rendered it at ~113px per card. That cap
 *  is right for feed-shaped pages and wrong for this one — it is the
 *  "scrunched layout" the founder reported (2026-10-11), and it applied with
 *  the dock open OR closed, so it is not a dock-width problem at all.
 *
 *  ⚠️ EXACT MATCH, NOT A PREFIX, AND THAT IS THE WHOLE POINT. The obvious
 *  edit is to add "/diamonds" to FULL_WIDTH_DOCK_PREFIXES above — but that
 *  list is prefix-matched, so it would also un-cap /diamonds/[id] and
 *  /diamonds/auctions/[id]. Both of those detail pages exist, both were
 *  authored inside the 680px column, and neither has ever been looked at at
 *  full width. Widening them is a design change nobody asked for; it would
 *  just arrive on beta. Put a route here only when its CHILDREN should stay
 *  capped. */
const FULL_WIDTH_DOCK_EXACT = ["/diamonds"] as const;

export function isFullWidthDockPath(pathname: string): boolean {
  if (FULL_WIDTH_DOCK_EXACT.some((p) => pathname === p)) return true;
  return FULL_WIDTH_DOCK_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function isDockPath(pathname: string): boolean {
  return DOCK_PAGE_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

/** Round 33 (item 1): pages with the FIXED-PANES desktop layout — the
 *  shell bar, the trending carousel and the dock column are all pinned,
 *  and only the middle content region below the carousel scrolls (its
 *  own internal overflow-y region; the page itself never scrolls at
 *  lg+). A subset of DOCK_PAGE_PREFIXES except /create (below) — AppShell's height
 *  plumbing runs through MainColumn's dock-page wrapper. */
export const FIXED_PANE_PREFIXES = [
  "/feed",
  "/profile",
  // ⚠️ /diamonds JOINED 2026-10-11 WITH THE COLLECTIONS REDESIGN, and it
  // must stay in lockstep with DOCK_PAGE_PREFIXES above (this list is a
  // subset of it). The redesigned tab uses BleedColumn plus its own
  // internal overflow-y region, which only works on a route where <main>
  // never scrolls — otherwise the wheel is trapped and the page gets two
  // scrollbars.
  "/diamonds",
  // Dev-only replicas of the two pages above, consolidated onto /preview
  // (404 in production). MUST stay in lockstep with DOCK_PAGE_PREFIXES
  // above — this list is a subset of it.
  "/preview",
  // /create JOINED 2026-11-08 (founder: "only the content area should
  // scroll; the header stays pinned"). The ONE fixed pane that is NOT a dock
  // page: <main> still becomes the height-constrained lg:overflow-hidden
  // column, and CreateConsole's root is the lg:overflow-y-auto region inside
  // it (no dock column, so MainColumn renders the content directly).
  "/create",
] as const;

/** Fixed-pane routes whose CHILDREN are ordinary scrolling pages.
 *
 *  ⚠️ /diamonds IS A FIXED PANE; /diamonds/<id> AND /diamonds/auctions/<id>
 *  ARE NOT, AND SHIPPING THEM AS ONE BROKE BOTH DETAIL PAGES. The prefix
 *  match below also caught them, so <main> became lg:overflow-hidden on
 *  routes whose roots are a plain `mx-auto max-w-[1100px]` /
 *  `max-w-[1180px]` with NO internal overflow-y-auto region — everything
 *  below the fold (the buy rail's lower half, "More from this seller", the
 *  tier-floor section) was unreachable at lg+, with no scrollbar and no
 *  wheel response.
 *
 *  This is the same prefix-vs-exact trap that FULL_WIDTH_DOCK_EXACT exists
 *  for, and it has to be answered the same way: the BOARD is the fixed
 *  pane, its detail pages are documents. Either give a detail view the
 *  complete lg:flex / min-h-0 / flex-1 chain plus its own scroll region, or
 *  leave it out of the fixed-pane set — never let it inherit one. */
const FIXED_PANE_EXACT = ["/diamonds"] as const;

/** Fixed-pane SUBTREES under an exact-match fixed pane: every route below
 *  one of these is a fixed pane, even though its parent's other children
 *  are not. /diamonds/collection/[slug] is the production mount of the
 *  OpenSea-style collection page (founder 2026-11-12) — the same body
 *  /preview renders, which is BleedColumn plus its own internal overflow-y
 *  region, so it needs <main> to never scroll, exactly as on /preview.
 *  /diamonds/<id> and /diamonds/auctions/<id> stay documents (see above). */
const FIXED_PANE_SUBTREES = ["/diamonds/collection"] as const;

export function isFixedPanePath(pathname: string): boolean {
  if (FIXED_PANE_EXACT.some((p) => pathname === p)) return true;
  if (FIXED_PANE_SUBTREES.some((p) => pathname.startsWith(`${p}/`))) return true;
  return FIXED_PANE_PREFIXES.filter(
    (p) => !(FIXED_PANE_EXACT as readonly string[]).includes(p)
  ).some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** THE DOCKING STATION'S SURFACE — one tone, defined once (founder
 *  2026-10-08).
 *
 *  It is the SAME class the 404 Collections cards use, deliberately: the
 *  founder named those bubbles as the source of truth and the dock has to
 *  read as the same tone. `bg-ink-800` is the app's raised-panel token, and
 *  AppShell mounts <TwoToneTheme /> shell-wide, which remaps `.bg-ink-800`
 *  to #151815 — so both land on exactly that colour with no hard-coded hex
 *  anywhere and no second place to keep in sync.
 *
 *  OPAQUE is load-bearing. The dock used to paint `bg-ink-900/80` with the
 *  module adding `bg-ink-950/70` on top. TwoToneTheme's selectors only catch
 *  the SOLID ink classes — an alpha variant like `bg-ink-950/70` is a
 *  different class name and slips the remap entirely — so the dock kept the
 *  un-themed #18181B, composited to ~#17171A, and read a step lighter and
 *  bluer than every themed card beside it. A flat opaque fill cannot drift
 *  that way.
 *
 *  Plateless module views (swaps, collections) therefore paint NOTHING of
 *  their own and bleed to this — which is also what keeps them identical to
 *  each other. */
export const DOCK_SURFACE = "bg-ink-800";

/** Every dock module id that exists. `satisfies` keeps this list in
 *  compile-time lockstep with the DockModuleId union owned by
 *  src/components/dock/modules.
 *
 *  ⚠️ THIS LIST IS THE VALIDATOR, WHICH MAKES AN ID RENAME A DATA LOSS.
 *  `isDockModuleId` below is what GET /api/me/dock filters a stored layout
 *  through, and an id it does not recognise is dropped silently — no error,
 *  no notice, the view simply vanishes from that user's saved dock. The PUT's
 *  `z.enum(DOCK_MODULE_IDS)` rejects it on the way back in.
 *
 *  So: NEVER change or remove an entry here. Rename a VIEW by changing its
 *  `title` in DOCK_MODULES and keeping its `id`. Adding ids is safe — both
 *  the filter and the enum widen with this list. */
export const DOCK_MODULE_IDS = [
  "live-tokens",
  "trending",
  "live-spaces",
  "clips",
  // Round 29 (ws6): the locked dock design's cue-card modules.
  "tokens",
  "presales",
  "predictions",
  "swaps",
  "collections",
  // Added 2026-10-09 with the docking-station pass. `terminal` carries the
  // terminal-rectangle view that `live-tokens` used to render — a NEW id
  // rather than a rename, so every layout that saved `live-tokens` keeps a
  // working view under that id (now the card-grammar Live Tokens).
  "terminal",
  "leaderboards",
  "hybrid-404s",
  "top-gainers",
] as const satisfies readonly DockModuleId[];

export function isDockModuleId(v: unknown): v is DockModuleId {
  return (
    typeof v === "string" && (DOCK_MODULE_IDS as readonly string[]).includes(v)
  );
}

/** What anonymous viewers and accounts without a saved UserDockConfig
 *  row see. Round 34 (item 2, user): LIVE TOKENS leads — real live launches
 *  are the first thing visible when a page arrives with the dock open. The
 *  locked cue-card modules (r29) follow; the 520×910 shell scrolls
 *  internally, so a fuller default is fine.
 *
 *  ⚠️ "the real QUICK-TRADE rows" is what this note used to say, and that
 *  stopped being true on 2026-10-09: Live Tokens is now the middle column's
 *  card row and carries NO Fast Buy. The quick-trade rows live on the
 *  `terminal` view. The default is still Live Tokens — it leads because it is
 *  the fastest read of what is live, not because you can buy from it. */
export const DEFAULT_DOCK_MODULES: DockModuleId[] = [
  "live-tokens",
  "tokens",
  // Pre-sales are hidden at the surface level (beta item 19).
  ...(PRESALES_SURFACED ? (["presales"] as DockModuleId[]) : []),
  "predictions",
];

/** What the dock shows on a PROFILE — and now on FOR YOU — when the viewer
 *  has not saved a stack of their own (founder 2026-10-06): SWAPS, newest
 *  first. On a profile those are that account's; on the feed they are the
 *  viewer's own, because the feed is not about anybody in particular.
 *
 *  Unlike the feed-shaped defaults above it has something to say on an empty
 *  database, which is why it also stands in for the "your dock is empty"
 *  placeholder on those pages and only those.
 *
 *  A SAVED stack always wins, here as everywhere: this is a default, not an
 *  override. */
export const SWAPS_DEFAULT_DOCK: DockModuleId[] = ["swaps"];

export function isProfileDockPath(
  pathname: string,
  /** `?view=` on the dev-only /preview route, which serves SEVERAL replicas
   *  from one pathname — only its profile view is a profile. */
  previewView?: string | null
): boolean {
  if (pathname === "/profile" || pathname.startsWith("/profile/")) return true;
  if (pathname === "/preview") return previewView === "profile";
  return false;
}

/** The FOR YOU page, where the dock's subject is the viewer themselves. */
export function isFeedDockPath(
  pathname: string,
  previewView?: string | null
): boolean {
  if (pathname === "/feed" || pathname.startsWith("/feed/")) return true;
  if (pathname === "/preview") return previewView === "foryou";
  return false;
}

/** The MARKETPLACE, where the dock lists collections by floor. */
export function isMarketplaceDockPath(
  pathname: string,
  previewView?: string | null
): boolean {
  // All three marketplace layers, not just the landing: a viewer who pulls
  // the dock back out on a collection or an item page is still shopping
  // collections, so the column should open on that list rather than falling
  // back to the generic feed stack (founder 2026-10-08).
  return (
    (pathname === "/preview" &&
      (previewView === "marketplace" ||
        previewView === "collection" ||
        previewView === "nft")) ||
    // The production mount of the collection layer (founder 2026-11-12):
    // the same page, so the same pinned Collections column on arrival.
    pathname.startsWith("/diamonds/collection/")
  );
}

/** /diamonds with its Collections tab up.
 *
 *  ⚠️ A SEPARATE PREDICATE FROM isMarketplaceDockPath, DELIBERATELY. That one
 *  keys on `?view=` (the /preview route's layer switch); this keys on `?tab=`
 *  (the /diamonds tab). They are different params on different routes, and
 *  folding them together is how the next reader mis-reads both.
 *
 *  Accepts the legacy "market" key as well as "collections" — links in the
 *  wild still point at it (Hybrid404sModule), and a viewer arriving through
 *  one would otherwise land on the Collections tab with Live Tokens in the
 *  dock, which is this exact bug again. */
export function isDiamondsCollectionsPath(
  pathname: string,
  tabParam?: string | null
): boolean {
  return (
    pathname === "/diamonds" &&
    (tabParam === "collections" || tabParam === "market")
  );
}

/** Routes whose dock default is PINNED — it outranks a SAVED layout on
 *  arrival, which is the opposite of the app-wide rule.
 *
 *  Founder 2026-10-11, about the Collections tab: "the docking station should
 *  be open by default with Collections selected inside it — not live tokens."
 *  Live Tokens is what a viewer with a saved stack sees, because DockStation's
 *  GET replaces the page default with whatever they last chose anywhere in the
 *  app. On the marketplace surfaces that is wrong: the column's entire job
 *  beside a collections board is the collections list.
 *
 *  ⚠️ SCOPED TO THESE TWO ROUTES ON PURPOSE. Everywhere else — profiles, the
 *  feed — a saved stack still wins, which is the rule DockStation's own
 *  comment states. This is a deliberate carve-out, not a new global policy.
 *
 *  ⚠️ ARRIVAL ONLY. The gate sits before the saved-stack read and AFTER the
 *  dirty check, so a viewer who picks another module while on the tab keeps
 *  it for the session. It suppresses the override, never the picker. */
export function hasPinnedDockDefault(
  pathname: string,
  previewView?: string | null,
  tabParam?: string | null
): boolean {
  return (
    isMarketplaceDockPath(pathname, previewView) ||
    isDiamondsCollectionsPath(pathname, tabParam)
  );
}

/** The stack a page starts from before (and absent) a saved config. */
export function defaultDockModulesFor(
  pathname: string,
  previewView?: string | null,
  /** /diamonds' active tab. Optional — one caller passes it. */
  tabParam?: string | null
): DockModuleId[] {
  if (isMarketplaceDockPath(pathname, previewView)) return ["collections"];
  // ⚠️ THE GAP THAT CAUSED THE BUG. bffde5ad added /diamonds to
  // DOCK_PAGE_PREFIXES and FIXED_PANE_PREFIXES but NOT here, so the route
  // fell through to DEFAULT_DOCK_MODULES and the Collections tab opened with
  // Live Tokens in the dock. No new DockModuleId is needed — "collections"
  // already exists, and renaming one would silently delete that view from
  // every user's saved layout (see the note on DOCK_MODULE_IDS).
  if (isDiamondsCollectionsPath(pathname, tabParam)) return ["collections"];
  return isProfileDockPath(pathname, previewView) ||
    isFeedDockPath(pathname, previewView)
    ? SWAPS_DEFAULT_DOCK
    : DEFAULT_DOCK_MODULES;
}

/** The locked design's Customize library is six modules deep; the old
 *  3-cap predates the internally-scrolling modal-parity shell. */
export const MAX_DOCK_MODULES = 6;
