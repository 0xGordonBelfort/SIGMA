// Diamonds landing preview (:3040) — no-auth design-review sandbox for the
// redesigned /diamonds front page (search header, trending cue-card rail,
// Currently Minting carousel, all-collections table). Same pattern as
// /collections-preview; nothing here ships until the main-app integration.
import { DiamondsLandingPreview } from "@/components/collections/DiamondsLandingPreview";
import { TwoToneTheme } from "@/components/chrome/TwoToneTheme";

export const dynamic = "force-dynamic";

export default function DiamondsPreviewPage() {
  return (
    <>
      <TwoToneTheme />
      <DiamondsLandingPreview />
    </>
  );
}
