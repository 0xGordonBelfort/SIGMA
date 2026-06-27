// generate-thumbnails — extract a still video FRAME from each recorded VIDEO
// stream and upload it as the card/hero thumbnail (Stream.thumbnailUrl), so VIDEO
// streams show a real frame instead of the uploaded cover graphic. AUDIO streams
// keep using backgroundUrl. Local stand-in for an egress ImageOutput pipeline.
//
// Uses ffmpeg (must be installed) to grab a frame from the recording's HLS VOD,
// then uploads the JPEG to the media S3 bucket at hls/<id>/thumbnail.jpg (the same
// bucket served by NEXT_PUBLIC_S3_PUBLIC_URL / EGRESS_HLS_PUBLIC_BASE, so CORS is
// already fine).
//
// Usage:
//   npm run gen-thumbs                 # all ENDED video streams missing a thumbnail
//   npm run gen-thumbs -- <streamId>   # one specific stream
//   npm run gen-thumbs -- --force      # regenerate even if thumbnailUrl is set
//
// Env (.env): AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_S3_BUCKET,
//   NEXT_PUBLIC_S3_PUBLIC_URL (public base for the URL).
import { PrismaClient } from "@prisma/client";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const execFileAsync = promisify(execFile);
const prisma = new PrismaClient();

const REGION = process.env.AWS_REGION;
const BUCKET = process.env.AWS_S3_BUCKET;
const PUBLIC_BASE = (
  process.env.NEXT_PUBLIC_S3_PUBLIC_URL ||
  process.env.EGRESS_HLS_PUBLIC_BASE ||
  ""
).replace(/\/+$/, "");

const s3 = new S3Client({
  region: REGION,
  credentials:
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
      ? {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        }
      : undefined,
});

/** Grab one frame ~1s in (skips a black intro), scaled to a 640px-wide thumb. */
async function extractFrame(recordingUrl: string, outPath: string): Promise<void> {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-ss", "1",
      "-i", recordingUrl,
      "-frames:v", "1",
      "-vf", "scale=640:-2",
      "-q:v", "4",
      outPath,
    ],
    { timeout: 60_000 }
  );
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const streamIdArg = args.find((a) => !a.startsWith("--"));

  if (!BUCKET || !REGION || !PUBLIC_BASE) {
    console.error(
      "[gen-thumbs] missing AWS_S3_BUCKET / AWS_REGION / NEXT_PUBLIC_S3_PUBLIC_URL in .env"
    );
    process.exit(1);
  }

  let streams: {
    id: string;
    title: string;
    recordingUrl: string | null;
    thumbnailUrl: string | null;
  }[];
  if (streamIdArg) {
    const s = await prisma.stream.findUnique({
      where: { id: streamIdArg },
      select: { id: true, title: true, recordingUrl: true, thumbnailUrl: true },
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
      select: { id: true, title: true, recordingUrl: true, thumbnailUrl: true },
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
    const tmp = join(tmpdir(), `thumb-${s.id}.jpg`);
    try {
      await extractFrame(s.recordingUrl, tmp);
      const body = await readFile(tmp);
      const key = `hls/${s.id}/thumbnail.jpg`;
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: key,
          Body: body,
          ContentType: "image/jpeg",
        })
      );
      const url = `${PUBLIC_BASE}/${key}`;
      await prisma.stream.update({ where: { id: s.id }, data: { thumbnailUrl: url } });
      ok++;
      console.log(`[gen-thumbs] ${s.id} "${s.title}" -> ${url}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[gen-thumbs] FAILED ${s.id} "${s.title}": ${msg.split("\n")[0]}`);
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }
  console.log(`[gen-thumbs] done: ${ok}/${streams.length} thumbnailed.`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[gen-thumbs] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});
