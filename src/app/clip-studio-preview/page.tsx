// Clip Studio preview — review harness for the V2 clip editor
// (src/components/clips/editor/CreateClipStudio.tsx).
//
// Mirrors the /liveroom-v2-preview pattern: no auth, mock data, safe to
// delete. The old CreateClipModal and all its call sites are untouched;
// this route exists so the studio can be reviewed in every mode (recorded
// video / audio space / reaction) before the swap is greenlit.

import { StudioPreviewHarness } from "./StudioPreviewHarness";

export const metadata = { title: "Clip Studio Preview · Sigma" };

export default function ClipStudioPreviewPage() {
  return (
    <div className="min-h-screen w-full bg-[#0b0b0b] flex items-center justify-center px-4 py-10">
      <StudioPreviewHarness />
    </div>
  );
}
