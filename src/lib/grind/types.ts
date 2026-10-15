// Grind view-model types — shared by the real leaderboard and the preview
// demo, so that NEITHER has to import the other.
//
// This file exists for one structural reason: GrindLeaderboard must never
// import lib/grind/demo. A `import type` would be erased at compile time and
// carry no demo data, but it would still READ as the real component depending
// on the preview fixture, and the rule ("mock data only on the preview route")
// is easier to keep when it is impossible to break rather than merely
// unlikely. See X_AUTHORIZATION_SPEC.md §7.

import type { UserBadge } from "@/components/org/BadgeIcon";

export type GrindBoardRow = {
  rank: number;
  handle: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
  /** false → a real grinder with no Sigma account yet (spec §7). */
  linked: boolean;
  /** Preview-only annotation; empty on real rows. */
  note: string;
  score: number;
  postCount: number;
  tagsPerPost: number;
  /** Per-tier contribution, summed over the author's posts (spec §2.2). */
  parts: { post: number; replies: number; views: number; likes: number };
  /** Raw totals, so a surface can show what the compression acted on. */
  raw: { replies: number; views: number; likes: number };
};
