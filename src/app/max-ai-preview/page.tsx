// Max AI — design preview gallery. DEV-ONLY, same gate as every *-preview route.
import { notFound } from "next/navigation";
import { MaxAiPreviewGallery } from "@/features/max-ai/preview/MaxAiPreviewGallery";

export const metadata = { title: "Maxx AI — Design Preview" };

export default function MaxAiPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MaxAiPreviewGallery />;
}
