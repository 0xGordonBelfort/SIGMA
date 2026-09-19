// Dock semi-expanded TOKEN modal — REDESIGN preview (feat/dock-semi-redesign).
//
// A no-auth route OUTSIDE the (app) group (the auth wall is (app)/layout.tsx;
// middleware gates nothing), following the liveroom-v2-preview pattern. The
// root app/layout.tsx already provides globals.css + the ink/green theme.

import { notFound } from "next/navigation";
import { DockSemiPreviewClient } from "./DockSemiPreviewClient";

export const metadata = {
  title: "Dock Semi-Expanded — Redesign Preview",
};

export default function DockSemiPreviewPage() {
  // Dev-only, like every other *-preview sandbox — never ships to beta.
  if (process.env.NODE_ENV !== "development") notFound();
  return <DockSemiPreviewClient />;
}
