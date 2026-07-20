// Shared Docking Station constants — imported by AppShell (page
// allowlist), DockStation (defaults / cap) and the /api/me/dock route
// (id validation). Plain TS module: safe in both server and client
// graphs. The DockModuleId import below is type-only, so the route
// never pulls the module components' runtime graph.
import type { DockModuleId } from "@/components/dock/modules";

/** Pages that render the desktop Docking Station column. Matched by
 *  pathname prefix (exact segment match — "/clips" matches "/clips"
 *  and "/clips/abc", never "/clipsfoo"). The dock intentionally does
 *  NOT appear on Terminal, live rooms, DMs, Marketplace, Max AI or
 *  Portfolio — add new feed-style pages here. */
export const DOCK_PAGE_PREFIXES = [
  "/feed",
  "/profile",
  "/notifications",
  "/clips",
  // Dev-only layout replica of /feed (round 28) — the route itself 404s in
  // production, so this entry is inert there.
  "/foryou-preview",
] as const;

export function isDockPath(pathname: string): boolean {
  return DOCK_PAGE_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

/** Every dock module id that exists. `satisfies` keeps this list in
 *  compile-time lockstep with the DockModuleId union owned by
 *  src/components/dock/modules. */
export const DOCK_MODULE_IDS = [
  "live-tokens",
  "trending",
  "live-spaces",
  "clips",
  // Round 29 (ws6): the locked dock design's cue-card modules.
  "tokens",
  "presales",
  "predictions",
] as const satisfies readonly DockModuleId[];

export function isDockModuleId(v: unknown): v is DockModuleId {
  return (
    typeof v === "string" && (DOCK_MODULE_IDS as readonly string[]).includes(v)
  );
}

/** What anonymous viewers and accounts without a saved UserDockConfig
 *  row see. Leads with the locked dock design's cue-card modules (r29)
 *  so Predictions/DEX/presale docks are visible out of the box; the
 *  520×910 shell scrolls internally, so a fuller default is fine. */
export const DEFAULT_DOCK_MODULES: DockModuleId[] = [
  "tokens",
  "presales",
  "predictions",
  "live-tokens",
];

/** The locked design's Customize library is six modules deep; the old
 *  3-cap predates the internally-scrolling modal-parity shell. */
export const MAX_DOCK_MODULES = 6;
