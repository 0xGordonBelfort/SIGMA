// Shared thumbnail generator used by scripts/generate-thumbnails.ts (backfill)
// AND scripts/publish-recording.ts (auto-gen on publish). Extracts a still frame
// from a recording's HLS VOD with ffmpeg and uploads it to the media S3 bucket.
//
// Not a runnable script (leading underscore) — a helper module imported by the
// scripts above. Returns the public thumbnail URL or null on any failure (the
// callers treat thumbnailing as best-effort, never fatal to recording publish).
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const execFileAsync = promisify(execFile);

const REGION = process.env.AWS_REGION;
const BUCKET = process.env.AWS_S3_BUCKET;
const PUBLIC_BASE = (
  process.env.NEXT_PUBLIC_S3_PUBLIC_URL ||
  process.env.EGRESS_HLS_PUBLIC_BASE ||
  ""
).replace(/\/+$/, "");

let _s3: S3Client | null = null;
function getS3(): S3Client {
  if (!_s3) {
    _s3 = new S3Client({
      region: REGION,
      credentials:
        process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
          ? {
              accessKeyId: process.env.AWS_ACCESS_KEY_ID,
              secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
            }
          : undefined,
    });
  }
  return _s3;
}

/** True when AWS_S3_BUCKET / AWS_REGION / the public base are all set. */
export function thumbnailEnvReady(): boolean {
  return !!(BUCKET && REGION && PUBLIC_BASE);
}

/**
 * Grab a ~1s, 640px-wide frame from `recordingUrl` (an HLS VOD) with ffmpeg,
 * upload it to S3 at `hls/<streamId>/thumbnail.jpg`, and return the public URL.
 * Returns null on any failure (missing env, ffmpeg error, upload error) — callers
 * keep going (thumbnailing is best-effort).
 */
export async function generateThumbnail(
  streamId: string,
  recordingUrl: string
): Promise<string | null> {
  if (!thumbnailEnvReady()) {
    console.warn("[thumbnail] skipped — AWS_S3_BUCKET / AWS_REGION / public base not set");
    return null;
  }
  const tmp = join(tmpdir(), `thumb-${streamId}.jpg`);
  try {
    // -ss 1: skip ~1s to avoid a black intro frame; scale to a 640px-wide thumb.
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-ss", "1",
        "-i", recordingUrl,
        "-frames:v", "1",
        "-vf", "scale=640:-2",
        "-q:v", "4",
        tmp,
      ],
      { timeout: 60_000 }
    );
    const body = await readFile(tmp);
    const key = `hls/${streamId}/thumbnail.jpg`;
    await getS3().send(
      new PutObjectCommand({
        Bucket: BUCKET!,
        Key: key,
        Body: body,
        ContentType: "image/jpeg",
      })
    );
    return `${PUBLIC_BASE}/${key}`;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[thumbnail] generate failed for ${streamId}: ${msg.split("\n")[0]}`);
    return null;
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
