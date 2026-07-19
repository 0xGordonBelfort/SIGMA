// For You layout preview — DEV-ONLY no-auth route (round 28). /feed is
// auth-gated, so this page mounts the REAL AppShell (stub viewer props) with
// the REAL FeedTabs as its child — the exact composition the logged-in For
// You page renders (shell top bar, two-tone palette, carousel mount, the
// Docking Station column at real widths via the DOCK_PAGE_PREFIXES entry) —
// so the reported layout issues can be reproduced and fixed sessionless.
// Hard-404s outside `next dev`.

import { notFound } from "next/navigation";
import { ForYouPreviewClient } from "./ForYouPreviewClient";

export const metadata = {
  title: "For You — Layout Preview",
};

export default function ForYouPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ForYouPreviewClient />;
}
