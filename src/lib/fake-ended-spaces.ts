// DEV-ONLY: Mock ENDED + recorded spaces used to populate the
// timeline + Replays surfaces while the real DB is empty.
//
// The product's "Clip" button only shows up on cards where
// `stream.status === "ENDED"` AND `stream.recordingUrl` is set.
// Without backend data that satisfies both, every ENDED card on
// the platform falls back to "Processing replay" / no Clip
// button — design review can't actually exercise the feature.
//
// This fixture supplies 3 plausible ended-recorded spaces, plus a
// `buildFakeEndedPosts(host)` helper that materializes each one as
// a fully-shaped PostCardData ready to slot into a profile or
// timeline list.
//
// Remove this file (and its imports) before shipping. Search for
// "FAKE_ENDED_SPACES".

import type { PostCardData } from "@/components/post/PostCard";

export interface FakeEndedSpace {
  id: string;
  title: string;
  /** Background graphic — picsum seed so each card has its own art. */
  backgroundUrl: string;
  /** Sample MP4 sitting on the public Google "GTV" bucket. Real
   *  recordings would land in the project's Supabase storage. */
  recordingUrl: string;
  /** Used by the Tuned-In chip's stable random count. */
  endedAt: string;
}

const SAMPLE_RECORDINGS = [
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
];

export const FAKE_ENDED_SPACES: FakeEndedSpace[] = [
  {
    id: "__fake_ended_1__",
    title: "How to ship in 7 days — playbook from last week's hackathon",
    backgroundUrl: "https://picsum.photos/seed/ended-space-hackathon/1200/675",
    recordingUrl: SAMPLE_RECORDINGS[0],
    endedAt: "2026-04-29T19:30:00.000Z",
  },
  {
    id: "__fake_ended_2__",
    title: "Cold-plunge Tuesdays · Wallets and willpower",
    backgroundUrl: "https://picsum.photos/seed/ended-space-coldplunge/1200/675",
    recordingUrl: SAMPLE_RECORDINGS[1],
    endedAt: "2026-04-28T15:10:00.000Z",
  },
  {
    id: "__fake_ended_3__",
    title: "$SIGMA tokenomics walkthrough — investor AMA replay",
    backgroundUrl: "https://picsum.photos/seed/ended-space-sigma-ama/1200/675",
    recordingUrl: SAMPLE_RECORDINGS[2],
    endedAt: "2026-04-26T22:00:00.000Z",
  },
];

/**
 * Wrap each fake ended-recorded space as a PostCardData, so it can
 * be prepended to any timeline that renders {posts.map(<PostCard />)}.
 *
 * The `host` arg becomes both the post author and the embedded
 * stream's primary host — that way when a viewer lands on
 * /profile/@max, the mock cards read as "Max's ended spaces"
 * instead of arbitrary stranger content.
 */
export function buildFakeEndedPosts(host: {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}): PostCardData[] {
  return FAKE_ENDED_SPACES.map<PostCardData>((s) => ({
    id: `__fake_ended_post_${s.id}`,
    body: null,
    type: "TEXT",
    createdAt: s.endedAt,
    author: {
      id: host.id,
      username: host.username,
      displayName: host.displayName,
      avatarUrl: host.avatarUrl,
    },
    media: [],
    counts: { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
    stream: {
      id: s.id,
      title: s.title,
      backgroundUrl: s.backgroundUrl,
      status: "ENDED",
      recordingUrl: s.recordingUrl,
      recordingEnabled: true,
      hosts: [
        {
          id: host.id,
          username: host.username,
          displayName: host.displayName,
          avatarUrl: host.avatarUrl,
        },
      ],
      // ENDED cards don't read live listener counts; the card's
      // tunedInFor() helper derives a deterministic total from
      // the stream id instead.
      listenerCount: 0,
      audience: [],
      viewerHasReminder: false,
    },
  }));
}
