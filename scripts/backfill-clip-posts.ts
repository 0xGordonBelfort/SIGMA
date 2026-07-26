/**
 * Backfill: give every pre-rollout Clip a backing timeline Post.
 *
 * Clips created before 20260725040000_clip_backing_post have Clip.postId =
 * null, so the reel renders them read-only (the client gates quote / repost /
 * reply on that id). This creates the missing Post + PostMedia rows and links
 * them, using the exact shape POST /api/clips now writes.
 *
 *   npx tsx scripts/backfill-clip-posts.ts            # dry run (default)
 *   npx tsx scripts/backfill-clip-posts.ts --apply    # write
 *
 * Idempotent: only touches clips WHERE postId IS NULL, and each clip's post is
 * created in the same transaction that links it, so a re-run after a crash
 * never double-creates. No follower fan-out — these are historical clips and
 * notifying followers about months-old content would be spam.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const BATCH = 50;

async function main() {
  const total = await prisma.clip.count({ where: { postId: null } });
  if (total === 0) {
    console.log("Nothing to backfill — every clip already has a backing post.");
    return;
  }
  console.log(
    `${total} clip(s) without a backing post.${APPLY ? "" : "  (dry run — pass --apply to write)"}`
  );

  let done = 0;
  let failed = 0;
  for (;;) {
    const clips = await prisma.clip.findMany({
      where: { postId: null },
      select: {
        id: true,
        title: true,
        description: true,
        videoUrl: true,
        thumbnailUrl: true,
        durationSec: true,
        streamId: true,
        authorId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
      take: BATCH,
    });
    if (clips.length === 0) break;

    for (const c of clips) {
      if (!APPLY) {
        done++;
        continue;
      }
      try {
        await prisma.$transaction(async (tx) => {
          const post = await tx.post.create({
            data: {
              authorId: c.authorId,
              body: [c.title, c.description].filter(Boolean).join("\n\n") || null,
              type: "VIDEO",
              streamId: c.streamId,
              // Preserve the clip's original timestamp so the backfilled post
              // lands in the timeline where the clip actually happened.
              createdAt: c.createdAt,
              media: {
                create: [
                  {
                    url: c.videoUrl,
                    kind: "video",
                    thumbnailUrl: c.thumbnailUrl,
                    durationSec: c.durationSec,
                    position: 0,
                  },
                ],
              },
            },
            select: { id: true },
          });
          await tx.clip.update({
            where: { id: c.id },
            data: { postId: post.id },
          });
        });
        done++;
      } catch (err) {
        failed++;
        console.error(
          `  ✗ clip ${c.id}:`,
          err instanceof Error ? err.message.split("\n")[0] : err
        );
      }
    }
    console.log(`  ${done}/${total}${failed ? ` (${failed} failed)` : ""}`);
    // Dry run would loop forever on the same page — one pass is enough.
    if (!APPLY) break;
  }

  console.log(
    APPLY
      ? `Done. Backfilled ${done} clip(s)${failed ? `, ${failed} failed` : ""}.`
      : `Dry run complete — ${done} clip(s) would be backfilled.`
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
