// maxai.xyz landing, previewed inside the Sigma app. Same gate as /max-ai.
import { notFound } from "next/navigation";
import { MAX_AI_CHART_VIEW } from "@/features/max-ai/flags";
import { MaxAiLanding } from "@/features/max-ai/site/MaxAiLanding";

export const metadata = { title: "Maxx AI — trading copilot" };

export default function MaxAiSitePage() {
  if (!MAX_AI_CHART_VIEW && process.env.NODE_ENV !== "development") notFound();
  return <MaxAiLanding />;
}
