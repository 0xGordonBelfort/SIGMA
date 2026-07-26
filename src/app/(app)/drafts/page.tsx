// /drafts — the composer's saved drafts.
//
// "Save to drafts" persists to PostDraft, but nothing listed the results, so a
// saved draft was only reachable if you happened to still have the composer
// open. Server-rendered like /bookmarks (same force-dynamic + owner-scoped
// query shape); the list itself is a client component so a draft can open in
// the real CreatePostModal.
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { DraftsList, type DraftRow } from "./DraftsList";

export const dynamic = "force-dynamic";

export const metadata = { title: "Drafts — Sigma" };

export default async function DraftsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const rows = await prisma.postDraft.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  const drafts: DraftRow[] = rows.map((d) => ({
    id: d.id,
    body: d.body,
    quotedPostId: d.quotedPostId,
    quotedLaunchMint: d.quotedLaunchMint,
    updatedAt: d.updatedAt.toISOString(),
  }));

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Drafts</h1>
      <DraftsList initialDrafts={drafts} />
    </div>
  );
}
