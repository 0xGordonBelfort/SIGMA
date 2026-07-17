"use client";

// Client harness for /clip-studio-preview — opens CreateClipStudio in each
// of its modes with realistic mock data (MOCK_CLIPS as the reaction catalog,
// a bonding-phase demo token). Preview-only; not part of the product build.

import { useState } from "react";
import { CreateClipStudio } from "@/components/clips/editor/CreateClipStudio";
import type { ReactionSourceClip, StudioTokenContext } from "@/lib/clip-studio";
import { MOCK_CLIPS } from "@/lib/mock-content";
import { SigmaMark } from "@/components/ui/SigmaMark";

const STUB_VIDEO_URL =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4";

const DEMO_HOST = {
  username: "grindmaster",
  displayName: "Grind Master",
  avatarUrl: null,
  badges: [],
};

const DEMO_TOKEN: StudioTokenContext = {
  mint: "demo-grind-mint",
  ticker: "GRIND",
  marketCapUsd: 42_000,
  priceUsd: 0.0084,
  change24h: 12.4,
  phase: "live",
};

const REACTION_CATALOG: ReactionSourceClip[] = MOCK_CLIPS.map((c) => ({
  id: c.id,
  title: c.title,
  videoUrl: c.videoUrl,
  thumbnailUrl: c.thumbnailUrl,
  durationSec: c.durationSec,
  author: {
    username: c.authorUsername,
    displayName: c.authorDisplayName,
    avatarUrl: c.authorAvatarUrl,
  },
}));

type Scenario = "recorded" | "audio" | "reaction";

const SCENARIOS: { id: Scenario; title: string; desc: string }[] = [
  {
    id: "recorded",
    title: "Recorded video clip",
    desc: "Live-room take (STAGE) — trim drives the video, full-range default, token chip in the header.",
  },
  {
    id: "audio",
    title: "Audio space clip",
    desc: "AUDIO mode — soundwave + host PFP visuals, wave colors, Visuals tool in the dock.",
  },
  {
    id: "reaction",
    title: "Reaction (green screen / PiP)",
    desc: "Opens directly over an existing clip with the camera layer armed — Bubble / Card / Green screen.",
  },
];

export function StudioPreviewHarness() {
  const [scenario, setScenario] = useState<Scenario | null>(null);

  return (
    <div className="w-full max-w-[560px]">
      <div className="flex items-center gap-3 mb-2">
        <SigmaMark size={30} fill="transparent" stroke="transparent" glyphFill="#4ade80" />
        <div>
          <h1 className="text-xl font-extrabold text-white tracking-tight">
            Clip Studio — preview
          </h1>
          <p className="text-[12px] text-ink-400 font-semibold">
            CreateClipStudio (V2 editor) · legacy CreateClipModal untouched
          </p>
        </div>
      </div>

      <div className="space-y-2 mt-5">
        {SCENARIOS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setScenario(s.id)}
            className="w-full rounded-2xl border border-ink-700 bg-ink-800/60 hover:border-green-400/50 hover:bg-ink-800 transition px-4 py-3 text-left"
          >
            <span className="block text-[14px] font-extrabold text-white">
              {s.title}
            </span>
            <span className="block text-[11.5px] text-ink-400 leading-snug mt-0.5">
              {s.desc}
            </span>
          </button>
        ))}
      </div>

      <p className="text-[10.5px] text-ink-500 leading-relaxed mt-5">
        All posting is stubbed (1.2s fake roundtrip — export payload logged to
        the console). The reaction camera uses your real webcam after
        permission; recording a take is a timed stub like every recorder in
        the app.
      </p>

      {scenario === "recorded" && (
        <CreateClipStudio
          open
          onClose={() => setScenario(null)}
          space={{
            id: "studio-preview-recorded",
            title: "GRIND Live — The Social Σxchange",
            backgroundUrl: null,
            mode: "STAGE",
            durationSec: 78,
            host: DEMO_HOST,
          }}
          viewerAvatarUrl={null}
          recordedVideoUrl={STUB_VIDEO_URL}
          reactionCatalog={REACTION_CATALOG}
          token={DEMO_TOKEN}
        />
      )}
      {scenario === "audio" && (
        <CreateClipStudio
          open
          onClose={() => setScenario(null)}
          space={{
            id: "studio-preview-audio",
            title: "Sigma AMA — bonding curve office hours",
            backgroundUrl: "https://picsum.photos/seed/sigma-studio-audio/960/540",
            mode: "AUDIO",
            durationSec: 272,
            host: DEMO_HOST,
          }}
          viewerAvatarUrl={null}
          reactionCatalog={REACTION_CATALOG}
          token={DEMO_TOKEN}
        />
      )}
      {scenario === "reaction" && (
        <CreateClipStudio
          open
          onClose={() => setScenario(null)}
          space={{
            id: "studio-preview-reaction",
            title: "Reacting from the Clips modal",
            backgroundUrl: null,
            mode: "STAGE",
            durationSec: 30,
            host: DEMO_HOST,
          }}
          viewerAvatarUrl="https://picsum.photos/seed/sigma-studio-viewer/200/200"
          reactionTo={REACTION_CATALOG[0]}
          reactionCatalog={REACTION_CATALOG}
          token={null}
        />
      )}
    </div>
  );
}
