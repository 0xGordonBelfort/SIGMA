// Max AI — the standalone full chart view. Flagged: reachable in development,
// or anywhere NEXT_PUBLIC_MAX_AI_CHART_VIEW=1. Design pass: all data is mock.
//
// `?state=loading|empty|no-signals|error`, `?bot=connected` and `?max=off`
// pin the view in one of its states for design review.
import { notFound } from "next/navigation";
import { MAX_AI_CHART_VIEW } from "@/features/max-ai/flags";
import { MaxAiChartView, type ForcedState } from "@/features/max-ai/standalone/MaxAiChartView";

export const metadata = { title: "Max AI" };

const STATES: ForcedState[] = ["loading", "empty", "no-signals", "error"];

export default async function MaxAiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!MAX_AI_CHART_VIEW && process.env.NODE_ENV !== "development") notFound();
  const sp = await searchParams;
  const state = STATES.find((s) => s === sp.state);
  const off = sp.max === "off";
  return (
    <MaxAiChartView
      forceState={state}
      initialBotConnected={sp.bot === "connected"}
      // A pinned off state must not be overwritten by a remembered toggle.
      defaultEnabled={!off}
      persist={!off}
      backHref="/"
    />
  );
}
