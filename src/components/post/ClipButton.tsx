"use client";

// Tiny client wrapper around the Σ "Create Clip" pill + the
// CreateClipModal that opens when it's tapped.
//
// Visual: identical to the pill that lives inside the immersive
// ClipViewerModal — same Σ glyph, same dimensions, same hollow
// chrome. We swap the accent color to green so the button reads
// as a feed-native action on PostCard / profile / /streams
// Replays surfaces (blue feels off-brand against the rest of the
// timeline's green accent system). Override with
// `variant="blue"` when this is rendered on a clip-viewer-style
// surface so it matches the modal's chrome.
//
// Why a separate component? The Clip pill shows up on every
// surface that renders an ENDED + recorded space card — the
// timeline (PostCard.LiveSpaceCardOverlay), /streams Replays,
// future Pump.Max-style replay surfaces — and most of those
// pages are server components. Pulling the button + its modal
// into one client unit means server pages can drop it inline
// without converting the whole page to "use client".
//
// Anyone can clip a recorded space — the button is NOT host-gated.
// The user explicitly asked for this so clips can spread virally
// regardless of who originally hosted the room.

import { lazy, Suspense, useState } from "react";
import type { StudioTokenContext } from "@/lib/clip-studio";
import {
  CreateClipPill,
  type CreateClipPillVariant,
} from "./CreateClipPill";

// Lazy-load the ~2,700-line CreateClipModal editor so surfaces that
// merely SHOW the pill (every timeline / profile / /streams card with
// an ENDED + recorded space) don't ship the editor chunk on page load.
// Same pattern as MobileLiveLayout / LaunchDetailModal. The shared
// loader doubles as a prefetch hook: pointerenter / touchstart on the
// pill warms the chunk so the editor opens without a perceptible wait.
// V2: the Clip Studio editor (full CreateClipModal parity + reactions,
// speed, filters rail, text/stickers, volume — clips/editor/). The legacy
// editor remains only on the live-room surfaces until liveroom-v2 lands.
const loadCreateClipModal = () =>
  import("@/components/clips/editor/CreateClipStudio");
const CreateClipModal = lazy(() =>
  loadCreateClipModal().then((m) => ({ default: m.CreateClipStudio }))
);

export interface ClipButtonSpace {
  id: string;
  title: string;
  backgroundUrl: string | null;
  /** Drives the editor's mode-aware Visuals section. Defaults
   *  to AUDIO when missing. */
  mode?: "AUDIO" | "STAGE" | "PODCAST" | "TRADE" | null;
  /** Length of the source recording in seconds — drives the
   *  scrub bar's max value. Optional; the modal falls back to a
   *  4-minute default when missing. */
  durationSec?: number;
  host: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  /** Token identity of the source room, when the parent surface has one
   *  (token-live streams, launchpad rooms). Renders the $TICK bonding
   *  chip in the editor header and stamps the mint into the export
   *  payload. Omit for content spaces. */
  token?: StudioTokenContext | null;
}

interface ClipButtonProps {
  space: ClipButtonSpace;
  /** Default `"green"` matches the post-style surfaces (timeline,
   *  profile, /streams Replays) where this component is dropped.
   *  The clip-viewer surfaces use the bare `<CreateClipPill>`
   *  primitive directly with `variant="blue"`, so we don't need a
   *  blue path here in practice — but it's exposed in case a
   *  future surface needs the blue look. */
  variant?: CreateClipPillVariant;
  /** When true, render an always-compact 36×36 Σ-only square (no label) instead
   *  of the full pill — for tight surfaces like the replay-card thumbnail. */
  compact?: boolean;
}

export function ClipButton({
  space,
  variant = "green",
  compact = false,
}: ClipButtonProps) {
  const [open, setOpen] = useState(false);
  // Stays true after the first open so the editor remains MOUNTED
  // (rendering null via its own `open` guard) across close/re-open —
  // preserving its internal state exactly like the previous
  // always-mounted static import did. Before the first open nothing
  // mounts, so the editor chunk never loads for pure scrollers.
  const [everOpened, setEverOpened] = useState(false);

  return (
    <>
      <CreateClipPill
        variant={variant}
        // `compact` (replay-card thumbnail) = always a 36×36 Σ square.
        // Otherwise `compactOnMobile`: mobile space cards drop the full
        // pill in favor of a compact 36×36 Σ-icon square — the green pill
        // was visually dominating timeline cards — and the full pill
        // returns at `lg+` desktop. The ClipViewerModal does NOT pass
        // either flag (it uses <CreateClipPill> directly), so its hero
        // pill is unaffected.
        compact={compact}
        compactOnMobile
        onPointerEnter={() => void loadCreateClipModal()}
        onTouchStart={() => void loadCreateClipModal()}
        onClick={(e) => {
          // Most ENDED cards are wrapped in a Link to the
          // recording URL — these guards stop the wrapping
          // anchor from navigating when the button is clicked.
          e.preventDefault();
          e.stopPropagation();
          setEverOpened(true);
          setOpen(true);
        }}
        aria-label="Create a clip from this space"
        className="shrink-0"
      />

      {everOpened && (
        <Suspense fallback={null}>
          <CreateClipModal
            open={open}
            onClose={() => setOpen(false)}
            space={{
              id: space.id,
              title: space.title,
              backgroundUrl: space.backgroundUrl,
              mode: space.mode ?? "AUDIO",
              durationSec: space.durationSec,
              host: space.host,
            }}
            token={space.token ?? null}
          />
        </Suspense>
      )}
    </>
  );
}
