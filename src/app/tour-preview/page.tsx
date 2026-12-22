// ─────────────────────────────────────────────────────────────────────
//  /tour-preview — dev-only, no-auth mount of the REAL welcome tour.
// ─────────────────────────────────────────────────────────────────────
//
// Same convention as the other *-preview routes in this app (/preview,
// /onboarding/preview, /badges-preview …): it hard-404s outside
// `next dev`, so it can never exist in production.
//
// It exists because the tour only opens from the Home toast, for an
// account that can still earn the tour grant, and the Connected apps slide
// shows what the server decided for that account. This route mounts the
// SAME <TourOverlay> TourEntry does (no toast), with the slide's state
// taken from the URL instead of the server. Claim stays "idle" (the finish
// card waits at +0), closing shows "Closed (tour|finish)" with Reopen, and
// no resume point is written.
//
// Review states from the URL:
//   ?slide=<key>                              open on that slide (trade, geo,
//                                             maxx, connect, thesis, …);
//                                             default connect
//   ?access=locked|unlocked                   MAXX AI; default locked
//   ?storage=ready|not_migrated|no_key        can keys be saved; default ready
//   ?x=none|connected|unconfigured            the X tile; default none
//   ?grok=<last four> ?claude=<last four>     that key connected (unlocked
//                                             only: a locked account's keys
//                                             are never sent)
//   ?xreturn=connected|already_linked|error   the X round trip's return
//   ?xreason=<code>                           its x_reason (bound_to_other_x)
//
// What stays live: the slide still asks GET /api/me/connected-apps on mount
// (the real component). Signed out it answers 401 and the URL's state stays;
// signed in (or with SIGMA_DEV_PREVIEW_SESSION=1) the account's real state
// replaces it, and Save and Remove in the key sheet call the real routes.
// Connect X and Unlock with MAXX AI really leave the page.

import { notFound } from "next/navigation";
import { SLIDES } from "@/components/tour/tourSlides";
import { parseXResult } from "@/components/onboarding/steps/steps";
import {
  NO_KEY,
  type ConnectedAppsState,
  type KeyStatus,
  type KeyStorage,
} from "@/lib/connected-apps/providers";
import { TourPreviewClient } from "./TourPreviewClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Tour — Dev Preview",
};

type Param = string | string[] | undefined;

function first(v: Param): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

const STORAGE: readonly KeyStorage[] = ["ready", "not_migrated", "no_key"];

/** A stored key's last four, from ?grok= / ?claude=. */
function keyFrom(raw: string | undefined, unlocked: boolean): KeyStatus {
  if (!unlocked || !raw || !/^[A-Za-z0-9_-]{1,8}$/.test(raw)) return NO_KEY;
  return { connected: true, hint: raw.slice(-4) };
}

export default async function TourPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    slide?: Param;
    access?: Param;
    storage?: Param;
    x?: Param;
    grok?: Param;
    claude?: Param;
    xreturn?: Param;
    xreason?: Param;
  }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();

  const sp = await searchParams;

  const slideKey = first(sp.slide) ?? "connect";
  const found = SLIDES.findIndex((s) => s.key === slideKey);
  const initialIndex = found >= 0 ? found : SLIDES.findIndex((s) => s.key === "connect");

  const unlocked = first(sp.access) === "unlocked";
  const storageRaw = first(sp.storage);
  const storage = STORAGE.find((v) => v === storageRaw) ?? "ready";
  const xRaw = first(sp.x);
  const connect: ConnectedAppsState = {
    unlocked,
    x:
      xRaw === "connected"
        ? { configured: true, connected: true }
        : xRaw === "unconfigured"
          ? { configured: false, connected: false }
          : { configured: true, connected: false },
    storage,
    keys: {
      grok: keyFrom(first(sp.grok), unlocked),
      claude: keyFrom(first(sp.claude), unlocked),
    },
  };

  const xReturn = parseXResult(first(sp.xreturn), first(sp.xreason) ?? null);

  return <TourPreviewClient initialIndex={initialIndex} connect={connect} xReturn={xReturn} />;
}
