"use client";

// Shared "React" launcher — the one component every menu/surface mounts to
// open the Clip Studio in reaction mode over ANY subject (post, token,
// market, stream…). Callers hold a `ReactionSourceClip | null` in state
// (built via src/lib/reaction-sources.ts adapters) and render:
//
//   <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
//
// Contract:
//   • `source` must be referentially stable while open (state-held — the
//     studio's reset-on-open keys on the reactionTo reference; a per-render
//     rebuild would wipe in-progress edits).
//   • The studio chunk is lazy — nothing loads until the first open
//     (same pattern as ClipButton), so feed rows can mount this freely.
//   • The synthesized `space` mirrors the ClipsFeed/ClipViewerModal
//     reaction mounts: the source's thumbnail doubles as the static
//     background, its video (when present) as the audition audio source.

import { lazy, Suspense, useEffect, useState } from "react";
import type { ReactionSourceClip } from "@/lib/clip-studio";

const CreateClipStudio = lazy(() =>
  import("@/components/clips/editor/CreateClipStudio").then((m) => ({
    default: m.CreateClipStudio,
  }))
);

interface ReactStudioLauncherProps {
  /** The subject being reacted to; null = closed. */
  source: ReactionSourceClip | null;
  onClose: () => void;
  /** Camera-fallback tile for the reaction layer, when the surface has
   *  the viewer's avatar handy. */
  viewerAvatarUrl?: string | null;
}

export function ReactStudioLauncher({
  source,
  onClose,
  viewerAvatarUrl = null,
}: ReactStudioLauncherProps) {
  // Stays true after the first open so the studio remains MOUNTED
  // (rendering null via its own `open` guard) across close/re-open;
  // before that, nothing mounts and the editor chunk never loads.
  const [everOpened, setEverOpened] = useState(false);
  useEffect(() => {
    if (source) setEverOpened(true);
  }, [source]);
  // Keep the last source across the close so the studio's exit doesn't
  // flash an empty frame while its `open` prop is already false.
  const [lastSource, setLastSource] = useState<ReactionSourceClip | null>(null);
  useEffect(() => {
    if (source) setLastSource(source);
  }, [source]);

  const active = source ?? lastSource;
  if (!everOpened || !active) return null;

  return (
    <Suspense fallback={null}>
      <CreateClipStudio
        open={source !== null}
        onClose={onClose}
        space={{
          id: active.id,
          title: active.title,
          backgroundUrl: active.thumbnailUrl ?? null,
          mode: "AUDIO",
          durationSec: active.durationSec ?? undefined,
          audioPreviewUrl: active.videoUrl ?? undefined,
          host: {
            username: active.author.username,
            displayName: active.author.displayName ?? null,
            avatarUrl: active.author.avatarUrl ?? null,
          },
        }}
        viewerAvatarUrl={viewerAvatarUrl}
        reactionTo={source}
      />
    </Suspense>
  );
}
