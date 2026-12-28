// The marks beside a name in the phone's live room, in the two plans' own designs
// (founder, 2026-12-25, and of this room, 2026-12-27: "Make sure check marks look up to
// date with our new designs"):
//
//   MAXX AI   the black check with the white outline (verification/BlackCheck)
//   Matrix    the green check
//   a team    the Delta, after either or by itself
//
// ⚠️ The accounts still carry the marks from before the plans: a gold check until they
// are moved over, and a team its letter tile. The room reads each as what it becomes.
// Gold is MAXX AI, which has everything Matrix has, so one check stands for both.

import type { UserBadge } from "@/components/org/BadgeIcon";

export const MAXX: UserBadge = { kind: "MAXX_AI", orgSlug: "maxx-ai", orgName: "MAXX AI", badgeUrl: null };
export const MATRIX: UserBadge = { kind: "GREEN_MATRIX", orgSlug: "green-matrix", orgName: "Matrix", badgeUrl: null };
export const delta = (orgSlug: string, orgName: string, badgeUrl: string | null = null): UserBadge => ({ kind: "DELTA", orgSlug, orgName, badgeUrl });

/** Sample people whom the plans gave more than their old marks say, so that each of the
 *  three is to be seen in a room. */
const WEARS: Readonly<Record<string, UserBadge[]>> = {
  junodelta: [MAXX, delta("delta-labs", "Delta Labs")],
  ariascout: [MATRIX],
  ashbuilds: [MATRIX, delta("delta-labs", "Delta Labs")],
  echofm: [MAXX, delta("pump-collective", "Pump Collective")],
};
/** What a sample person wears in a room and in the comments on it. */
export const wearing = (username: string, badges: readonly UserBadge[]): UserBadge[] => WEARS[username] ?? marksOf(badges);

export function marksOf(badges: readonly UserBadge[]): UserBadge[] {
  const maxx = badges.some((b) => b.goldCheck || b.kind === "MAXX_AI");
  const matrix = badges.find((b) => b.kind === "GREEN_MATRIX");
  const team = badges.find((b) => !b.goldCheck && b.kind !== "GREEN_MATRIX" && b.kind !== "MAXX_AI");
  const marks: UserBadge[] = [];
  if (maxx) marks.push(MAXX);
  else if (matrix) marks.push(matrix);
  if (team) marks.push(team.kind === "DELTA" || team.kind === "PLATFORM_DELTA" ? team : delta(team.orgSlug, team.orgName, team.badgeUrl));
  return marks;
}
