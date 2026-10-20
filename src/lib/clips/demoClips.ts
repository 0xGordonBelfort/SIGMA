// demoClips — the demo backfill reel every Clips surface shows when the
// Clip table is empty and the viewer's demo switch is on.
//
// WHY THIS EXISTS. Three surfaces (the Clips nav modal, the /clips route,
// the dock's Clips module) plus the /streams "Trending clips" row all fell
// back to MOCK_CLIPS, which is nine clips. Nine is a reel you hit the bottom
// of in about four flicks, which is exactly what a demo audience does. This
// module keeps those nine verbatim — they are canonical, and other surfaces
// (the Clip Studio harness, the cue-card review catalog) key off them — and
// extends the reel with nine more from the SAME cohort, so the reel is
// eighteen clips deep and every author is somebody the rest of the demo
// already talks about.
//
// COHERENCE. Every clip below is attributed to a handle from
// src/lib/mock-content.ts — a hero PERSONA or an EXTRA_AUDIENCE extra —
// with that person's real display name, face and badges pulled from the
// cohort rather than restated here. Same handle = same person on the feed,
// the leaderboard, the live grid and the reel. Topics reference things the
// demo actually contains: the WIF call at $43M (the callout ledger's 42×
// row), the BONK call at $94M (kirawave's), Aria's Tuesday office hours,
// Ronan's 5am stack.
//
// GATING. `demoReelClips(demo)` is a FUNCTION that takes the viewer's demo
// switch as a REQUIRED `demo: boolean` and returns an EMPTY array unless it
// is on. That is deliberate and matches the house pattern in
// mock-content.ts: an exported const array is one careless import away from
// putting invented creators into a real surface. With the switch off this can
// only ever contribute nothing, whether or not the call site remembers its
// own gate — and all four call sites gate again on their side.
//
// NOTE ON THE VIDEOS. Same public Google "GTV" sample bucket MOCK_CLIPS
// uses — small MP4s licensed for demo use, round-robined so adjacent clips
// in the reel don't loop the same footage.

import {
  EXTRA_AUDIENCE,
  MOCK_CLIPS,
  getPersonaByHandle,
  type MockClip,
} from "@/lib/mock-content";

/** Public sample MP4s (the same bucket MOCK_CLIPS draws from). */
const SAMPLE_VIDEOS = [
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
];

/** Author identity resolved from the canonical cohort — never restated
 *  inline, so a clip can't disagree with the feed about who someone is. */
function authorOf(handle: string): Pick<
  MockClip,
  "authorUsername" | "authorDisplayName" | "authorAvatarUrl" | "authorBadges"
> | null {
  const p = getPersonaByHandle(handle);
  if (p) {
    return {
      authorUsername: p.username,
      authorDisplayName: p.displayName,
      authorAvatarUrl: p.avatarUrl,
      authorBadges: p.badges,
    };
  }
  const a = EXTRA_AUDIENCE.find((x) => x.username === handle);
  if (a) {
    return {
      authorUsername: a.username,
      authorDisplayName: a.displayName,
      authorAvatarUrl: a.avatarUrl,
      authorBadges: a.badges,
    };
  }
  // A handle that is in neither cohort is a bug in the table below, not
  // something to paper over with an invented author.
  return null;
}

/** The nine EXTRA clips, newest-first, continuing MOCK_CLIPS' `c_*` ids. */
const EXTRA_CLIP_SPECS: {
  id: string;
  handle: string;
  title: string;
  durationSec: number;
  views: number;
  likes: number;
  postedRel: string;
}[] = [
  { id: "c_10", handle: "ariascout",   title: "The one pitch that got a term sheet on the spot.", durationSec: 12, views: 88_420, likes: 4_106, postedRel: "3h" },
  { id: "c_11", handle: "tobimakes",   title: "$WIF at 43M — the exact moment I called it.",      durationSec: 9,  views: 268_900, likes: 15_240, postedRel: "6h" },
  { id: "c_12", handle: "kirawave",    title: "Reading the $BONK tape at 94M, live.",             durationSec: 13, views: 174_600, likes: 9_880, postedRel: "9h" },
  { id: "c_13", handle: "junodelta",   title: "Delta Labs' whole thesis in 20 seconds.",          durationSec: 20, views: 51_340, likes: 2_412, postedRel: "14h" },
  { id: "c_14", handle: "leofounder",  title: "Distribution IS the product. Fight me.",           durationSec: 11, views: 132_780, likes: 7_640, postedRel: "1d" },
  { id: "c_15", handle: "shippingdaily", title: "Shipped a feature live in 14 seconds.",          durationSec: 14, views: 96_210, likes: 5_180, postedRel: "1d" },
  { id: "c_16", handle: "echofm",      title: "The drop everybody clipped from the lo-fi set.",   durationSec: 16, views: 41_960, likes: 3_204, postedRel: "2d" },
  { id: "c_17", handle: "miradev",     title: "Devnet → mainnet gotcha #3 (this one costs money).", durationSec: 18, views: 37_540, likes: 1_890, postedRel: "3d" },
  { id: "c_18", handle: "zaramints",   title: "Mint night pricing, explained on a napkin.",       durationSec: 15, views: 29_180, likes: 1_460, postedRel: "4d" },
];

/** Built once at module load — pure data, no clock, no randomness. */
const EXTRA_CLIPS: MockClip[] = EXTRA_CLIP_SPECS.flatMap((s, i) => {
  const author = authorOf(s.handle);
  if (!author) return [];
  return [
    {
      id: s.id,
      title: s.title,
      thumbnailUrl: `https://picsum.photos/seed/sigma-clip-${s.id}/600/900`,
      videoUrl: SAMPLE_VIDEOS[i % SAMPLE_VIDEOS.length],
      durationSec: s.durationSec,
      views: s.views,
      likes: s.likes,
      postedRel: s.postedRel,
      ...author,
    } satisfies MockClip,
  ];
});

/**
 * The demo reel: the nine canonical MOCK_CLIPS followed by nine more from
 * the same cohort. EMPTY unless `demo`.
 */
export function demoReelClips(demo: boolean): MockClip[] {
  if (!demo) return [];
  return [...MOCK_CLIPS, ...EXTRA_CLIPS];
}
