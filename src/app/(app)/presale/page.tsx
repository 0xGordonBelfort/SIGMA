// /presale — DEPRECATED route. Sigma Presale was consolidated into
// the unified /launchpad page (with a Fair Launch ↔ Presale tab
// toggle) so we have one canonical launch destination rather than
// two parallel surfaces.
//
// This file stays only to keep saved bookmarks + external links
// working. Redirects permanently to /launchpad?tab=presale.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { redirect } from "next/navigation";

export const metadata = {
  title: "Sigma Presale · Sigma",
};

export default function PresalePage() {
  // Pre-sales hidden at the surface level (beta item 19): the bookmark lands
  // on the launchpad's default tab rather than a tab that no longer shows.
  redirect(PRESALES_SURFACED ? "/launchpad?tab=presale" : "/launchpad");
}
