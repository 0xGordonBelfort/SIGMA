// Creator subscriptions preview — DEV-ONLY no-auth route (OUTSIDE the
// (app) group), following the established preview convention: renders
// the REAL phase-3 components in every state so the arc is
// screenshotable without a session. Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import { CreatorSubsPreviewClient } from "./CreatorSubsPreviewClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Creator subs — Preview",
};

export default function CreatorSubsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <CreatorSubsPreviewClient />;
}
