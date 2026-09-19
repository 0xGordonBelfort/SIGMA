// Badges modal preview — a DEV-ONLY no-auth route (OUTSIDE the (app)
// group), following the /communities-preview + /terminal-preview
// convention: renders the REAL BadgesModal permanently open on a bare
// ink backdrop so the storefront (Matrix without the 2× chip, the USDC
// pay option, Gold/Delta with their 2× chips) can be reviewed without a
// session. Signed out, the status fetch 401s silently and the Sigma
// Wallet reads as not-connected — exactly the tolerant idle state the
// modal ships with. Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import { BadgesPreviewClient } from "./BadgesPreviewClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Badges — Preview",
};

export default function BadgesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <BadgesPreviewClient />;
}
