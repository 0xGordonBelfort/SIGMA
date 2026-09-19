// Cue Card Review — DEV-ONLY no-auth route (the established /*-preview
// convention: hard-404 outside `next dev`, reachable by direct URL in dev /
// preview deploys). Self-contained internal design-QA tool: cycle every
// cue-card variant one at a time, approve/reject each, and capture approved
// specs into src/lib/cuecards/reviewedCardSpecs.ts (the canonical file the
// main app can consume).

import { notFound } from "next/navigation";
import CueCardReviewApp from "./CueCardReviewClient";

export const metadata = {
  title: "Cue Card Review — design QA",
};

export default function CueCardReviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <CueCardReviewApp />;
}
