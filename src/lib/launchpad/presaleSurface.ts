// Pre-sales are HIDDEN at the surface level (founder 2026-10-23, beta item
// 19): "Pre-sales hidden app-wide at the surface level. Nav, search results,
// token tags, dashboard sections, community pins, share links — anywhere
// pre-sale copy or UI appears gets gated or removed. Backend contracts,
// dashboard tooling, whitelist logic preserved."
//
// ONE flag, read at every user-facing entry point (scripts/
// verify-presale-surface.ts pins the list). Flip it to bring the surfaces
// back; nothing underneath moves: the PUMP_MAX launch kind, the presale
// routes and contracts, the pre-launch marketing tooling and the whitelist
// logic are untouched and still reachable by direct deep link where a row
// exists. A plain module (no "use client") so server pages can read it.
export const PRESALES_SURFACED = false;
