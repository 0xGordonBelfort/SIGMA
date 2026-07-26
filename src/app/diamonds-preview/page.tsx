// Diamonds landing preview (:3040) — no-auth design-review sandbox for the
// redesigned /diamonds front page (search header, trending cue-card rail,
// Currently Minting carousel, all-collections table). Same pattern as
// /collections-preview; nothing here ships until the main-app integration.
import { DiamondsLandingPreview } from "@/components/collections/DiamondsLandingPreview";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default function DiamondsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <>
      {/* Route-scoped: remap the app's neutral "ink" chrome to the top
          platform header's two-tone green-charcoal palette (the exact
          trade-view-v2 recolor block) — the frozen LeftSidebar component
          itself is never touched. */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
.bg-ink-950,.bg-ink-900,.bg-ink-850{background-color:#0e100e!important}
[class~="bg-ink-900/60"]{background-color:rgba(14,16,14,.72)!important}
[class~="bg-ink-900/40"]{background-color:rgba(14,16,14,.6)!important}
[class~="bg-ink-900/95"]{background-color:rgba(14,16,14,.95)!important}
.bg-ink-800{background-color:#151815!important}
[class~="bg-ink-800/60"]{background-color:rgba(30,34,30,.7)!important}
[class~="bg-ink-800/40"]{background-color:rgba(30,34,30,.5)!important}
.bg-ink-700{background-color:#1e221e!important}
.border-ink-800{border-color:#232723!important}
.border-ink-700{border-color:#232723!important}
[class~="border-ink-700/60"]{border-color:rgba(35,39,35,.6)!important}
[class~="border-ink-700/50"]{border-color:rgba(35,39,35,.5)!important}
.border-ink-600{border-color:#2c322c!important}
.border-ink-400{border-color:#3a423a!important}
.divide-ink-700 > :not([hidden]) ~ :not([hidden]){border-color:#232723!important}
`,
        }}
      />
      <DiamondsLandingPreview />
    </>
  );
}
