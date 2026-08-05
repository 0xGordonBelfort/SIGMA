"use client";

// useSpeakerBubbles — the host's "Show Speaker Bubbles" switch.
//
// WHAT IT GATES. The borderless X-Spaces-style name bubble that VideoStageGrid
// draws bottom-left of every camera tile (the @handle + the Delta / gold-check
// affiliate badges), plus the lower-third scrim that exists only to keep that
// bubble readable over a bright frame.
//
//   ON  (default) — today's behaviour, unchanged: the bubble reveals the moment
//                   `speaking` goes true and fades out 4s after the person goes
//                   quiet. The reveal/fade logic is NOT touched by this switch.
//   OFF           — the bubble and its scrim are NOT RENDERED AT ALL. Not
//                   transparent, not `visibility:hidden` — absent from the DOM,
//                   so nothing is left for a screenshot, a clip capture or a
//                   screen reader to pick up.
//
// ONE GATE, EVERY CAM LAYOUT. It lives inside VideoStageGrid's tile, which is
// the single component behind all of video, videochart, Streamer Modes 1–4,
// camshare, camsharefull, camsharedual and quadcam. There is no second place
// that draws this bubble, so there is no second gate to keep in sync.
//
// DEFAULT: ON. The founder's wording is that ON "restores the current behavior",
// which makes OFF the deliberate act. A default-OFF would silently strip the
// name tags off every room on first load.
//
// HOST-ONLY CONTROL. The switch sits in the ⋯ menu's main page inside the
// `isHost` block, beside Advanced / Overlays / OBS — what appears burned over
// the video feed is a production choice, and the audience-gating rule says the
// audience must never receive a broadcast control. An audience member never
// gets the row in the DOM at all (not disabled, not hidden — absent), so there
// is no keyboard seam to `inert` away.
//
// STORAGE. A per-browser host preference, exactly like the saved overlays, the
// OBS scenes and the Sigma-overlays switch. Broadcasting the choice to remote
// audiences is a production follow-up, not something this mock can fake.
//
// Storage key: "sigma:speaker-bubbles". Value: "1" | "0".

import { createBooleanPrefStore } from "./booleanPrefStore";

export const useSpeakerBubbles = createBooleanPrefStore({
  storageKey: "sigma:speaker-bubbles",
  defaultEnabled: true,
});
