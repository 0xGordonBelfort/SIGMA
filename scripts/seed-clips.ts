// Seed a handful of clips so the /streams "Trending clips" row and the /clips feed have real
// data to render + view. Idempotent: clears its own previously-seeded clips (tagged in
// `description`) then re-creates. Authors are existing users (run `npm run seed` first if the
// DB has none). Needs DATABASE_URL in the env (local or prod).
//
//   npm run seed:clips
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SEED_TAG = "[seed-clips]";

// Public sample MP4s (same bucket the demo reel uses); poster falls back to the thumbnail.
const SAMPLE_VIDEOS = [
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
];

const CLIPS = [
  { title: "How to lose the bear in 17 words", durationSec: 9, views: 142_300 },
  { title: "Devnet speedrun — sub-second finality", durationSec: 22, views: 88_900 },
  { title: "The 3am liquidity rug, explained", durationSec: 41, views: 51_200 },
  { title: "Pair-programming with Max AI, live", durationSec: 18, views: 33_700 },
  { title: "Bonding curve graduation in real time", durationSec: 27, views: 21_050 },
  { title: "Diamond hands vs paper hands — a study", durationSec: 33, views: 12_480 },
];

async function main() {
  // Author the clips with existing users (prefer real, non-AI ones).
  let authors = await prisma.user.findMany({
    where: { isSystemAI: false },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 3,
  });
  if (authors.length === 0) authors = await prisma.user.findMany({ select: { id: true }, take: 1 });
  if (authors.length === 0) {
    console.error("[seed-clips] no users found — run `npm run seed` first, then re-run.");
    await prisma.$disconnect();
    process.exit(1);
  }

  // Idempotent: clear prior seed clips, then re-create.
  const cleared = await prisma.clip.deleteMany({ where: { description: SEED_TAG } });

  let created = 0;
  for (let i = 0; i < CLIPS.length; i++) {
    const c = CLIPS[i];
    await prisma.clip.create({
      data: {
        title: c.title,
        description: SEED_TAG,
        videoUrl: SAMPLE_VIDEOS[i % SAMPLE_VIDEOS.length],
        thumbnailUrl: `https://picsum.photos/seed/sigma-seed-clip-${i}/640/360`,
        durationSec: c.durationSec,
        views: c.views,
        authorId: authors[i % authors.length].id,
      },
    });
    created++;
  }

  console.log(
    `[seed-clips] cleared ${cleared.count} prior seed clip(s); created ${created} across ${authors.length} author(s).`
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[seed-clips] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});
