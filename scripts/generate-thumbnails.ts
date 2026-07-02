// generate-thumbnails — backfill: extract a still video FRAME from each recorded
// VIDEO stream and store it as the card/hero thumbnail (Stream.thumbnailUrl), so
// VIDEO streams show a real frame instead of the uploaded cover graphic. AUDIO
// streams keep using backgroundUrl.
//
// New recordings are thumbnailed AUTOMATICALLY by `npm run publish-recording`
// (both call the shared scripts/_thumbnail.ts helper). This script is the manual
// backfill / regenerate tool for existing recordings.
//
// Usage:
//   npm run gen-thumbs                 # all ENDED video streams missing a thumbnail
//   npm run gen-thumbs -- <streamId>   # one specific stream
//   npm run gen-thumbs -- --force      # regenerate even if thumbnailUrl is set
//
// Env (.env): AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_S3_BUCKET,
//   NEXT_PUBLIC_S3_PUBLIC_URL. ffmpeg must be installed.
import { PrismaClient } from "@prisma/client";
import { generateThumbnail, thumbnailEnvReady } from "./_thumbnail";

const prisma = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const streamIdArg = args.find((a) => !a.startsWith("--"));

  if (!thumbnailEnvReady()) {
    console.error(
      "[gen-thumbs] missing AWS_S3_BUCKET / AWS_REGION / NEXT_PUBLIC_S3_PUBLIC_URL in .env"
    );
    process.exit(1);
  }

  let streams: { id: string; title: string; recordingUrl: string | null }[];
  if (streamIdArg) {
    const s = await prisma.stream.findUnique({
      where: { id: streamIdArg },
      select: { id: true, title: true, recordingUrl: true },
    });
    if (!s) {
      console.error(`[gen-thumbs] no stream found with id ${streamIdArg}`);
      await prisma.$disconnect();
      process.exit(1);
    }
    streams = [s];
  } else {
    streams = await prisma.stream.findMany({
      where: {
        status: "ENDED",
        mode: "VIDEO",
        recordingUrl: { not: null },
        ...(force ? {} : { thumbnailUrl: null }),
      },
      select: { id: true, title: true, recordingUrl: true },
      orderBy: { endedAt: "desc" },
    });
  }

  if (!streams.length) {
    console.log(
      "[gen-thumbs] no recorded video streams need a thumbnail. (Use --force to regenerate.)"
    );
    await prisma.$disconnect();
    return;
  }

  let ok = 0;
  for (const s of streams) {
    if (!s.recordingUrl) {
      console.log(`[gen-thumbs] SKIP ${s.id} "${s.title}" — no recordingUrl`);
      continue;
    }
    const url = await generateThumbnail(s.id, s.recordingUrl);
    if (!url) {
      console.error(`[gen-thumbs] FAILED ${s.id} "${s.title}"`);
      continue;
    }
    await prisma.stream.update({ where: { id: s.id }, data: { thumbnailUrl: url } });
    ok++;
    console.log(`[gen-thumbs] ${s.id} "${s.title}" -> ${url}`);
  }
  console.log(`[gen-thumbs] done: ${ok}/${streams.length} thumbnailed.`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[gen-thumbs] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});
