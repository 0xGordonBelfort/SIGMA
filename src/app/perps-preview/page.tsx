// Sigma Perps — design preview of the Perps tab body. DEV-ONLY, same gate as
// every *-preview route. The real mount is the Sigma Terminal's Perps tab
// (/launchpad?tab=perps), which sits behind sign-in.
import { notFound } from "next/navigation";
import { PerpsPreviewClient } from "./PerpsPreviewClient";

export const metadata = { title: "Sigma Perps — Design Preview" };

export default function PerpsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <PerpsPreviewClient />;
}
