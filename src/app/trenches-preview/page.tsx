// Trenches (Multi-DEX) quick-trade board preview — a DEV-ONLY no-auth
// route (established /communities-preview convention). INSPECTION build:
// mounts the REAL, UNMODIFIED Trenches surface (TerminalBoard →
// TerminalTokenRow) exactly as it renders on /launchpad's Trenches tab
// today, fed a deterministic mock dataset through the board's optional
// columnsOverride seam so the CURRENT card design can be evaluated with
// rich, legible data. No redesign here. Hard-404s outside `next dev`.

import { notFound } from "next/navigation";
import { TrenchesPreviewClient } from "./TrenchesPreviewClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Trenches Board — Preview",
};

export default function TrenchesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <TrenchesPreviewClient />;
}
