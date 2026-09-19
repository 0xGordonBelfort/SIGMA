// /create-preview — every create surface as one tabbable set. No-auth
// design/QA sandbox in the same convention as /terminal-preview and
// /collections-preview, and hard-404s outside `next dev` so production
// exposes nothing.
//
// Built as the acceptance harness for the create-surfaces pass: each tab
// opens the REAL component with the REAL logic behind it. Surfaces that
// cannot mount standalone (they need the app shell, a wallet, or a subject to
// act on) say so and deep-link to the real thing rather than faking one.
import { notFound } from "next/navigation";
import { CreateSurfacesPreview } from "@/components/preview/CreateSurfacesPreview";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma — Create surfaces",
};

export default function CreatePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <CreateSurfacesPreview />;
}
