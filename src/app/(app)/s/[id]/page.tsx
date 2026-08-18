// Legacy Syndicates-era room route. The category unified into Frats
// (founder 2026-08-18) and every board link moved to /sq/[id] — this
// shell now just forwards old bookmarks/shared links into the unified
// room. FratRoom keeps these ids' original `s-<id>` chat store, so
// history follows the redirect.
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function LegacySyndicateRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/sq/${id}`);
}
