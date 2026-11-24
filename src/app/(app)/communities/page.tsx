// /communities — RETIRED AS A PAGE (founder 2026-11-23): every token launch
// auto-creates a community, so the standalone Communities page and the DEX's
// Creators tab were the same surface twice. The full hub (listings, discovery,
// Frats, Pre-launch) now renders inside the Creators tab, and the left nav's
// Communities row is gone.
//
// The hub's data is loaded by the launchpad page through
// src/lib/communities/creatorsHub.ts — the loader this page used to run.
//
// ⚠️ A REDIRECT, NOT A 404, AND NOT A 308 — the /bag-work recipe. Room back
// arrows, the Frats board links and shared links all point here; a 404 would
// break every one of them. `redirect` sends a 307: `permanentRedirect`'s 308
// is cached by browsers indefinitely and could not be walked back if this
// move is ever reversed.
//
// THE QUERY RIDES ALONG. The hub's own page tab was ?tab= here, but on the DEX
// ?tab= names the DEX's tab, so it travels as ?section= (frats / prelaunch;
// the legacy ?tab=syndicates still means frats). Every other param — the
// grid's q / gate / sort, the X-connect return's x / x_reason — goes through
// unchanged for the hub to read.
//
// loading.tsx was DELETED alongside this (its skeleton moved to
// src/components/communities/CommunitiesSkeleton.tsx, which the tab paints
// while the directory loads): a redirect-only page does no async work, so
// Next would have flashed the full grid skeleton and then bounced.
//
// The legacy /communities/[mint] route (→ /c/[mint]) is a separate segment
// and is untouched by this.
import { redirect } from "next/navigation";

export default async function CommunitiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const next = new URLSearchParams({ tab: "creator" });
  const legacyTab = typeof sp.tab === "string" ? sp.tab : "";
  const section =
    legacyTab === "frats" || legacyTab === "syndicates"
      ? "frats"
      : legacyTab === "prelaunch"
        ? "prelaunch"
        : null;
  if (section) next.set("section", section);
  for (const [key, value] of Object.entries(sp)) {
    // `tab` was translated above; `section` would collide with it.
    if (key === "tab" || key === "section") continue;
    const v = Array.isArray(value) ? value[0] : value;
    if (typeof v === "string" && v !== "") next.set(key, v);
  }
  redirect(`/launchpad?${next.toString()}`);
}
