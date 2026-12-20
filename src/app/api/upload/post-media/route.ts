// Post media (photos + videos) upload — server-proxy.
// POST multipart/form-data with field "file" and optional form field "kind"
// (image | video) used only to bucket files into folders.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  readUploadedFile,
  uploadFileToS3,
  s3ErrorResponse,
} from "@/lib/s3";

const IMAGE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const VIDEO_MAX_BYTES = 64 * 1024 * 1024; // 64 MB

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Gate BEFORE reading the body: each accepted request buffers up to 64 MB
  // and streams it into a public bucket, so an unlimited loop here is the
  // cheapest way for one account to run up unbounded S3 storage/bandwidth.
  // Generous vs. a real composer (a post carries at most a handful of files).
  const gate = await rateLimit(`upload:post-media:${user.id}`, {
    max: 40,
    windowMs: 10 * 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    const file = await readUploadedFile(req);
    const type = file.type || "";
    const isVideo = type.startsWith("video/");
    const isImage = type.startsWith("image/");
    // uploadFileToS3 takes a single mime prefix, so gate the two accepted
    // kinds here and upload without a prefix constraint. Without this the
    // route bucketed ANYTHING non-video as an "image" and handed back a
    // public URL — arbitrary-content hosting off an authenticated account.
    if (!isVideo && !isImage) {
      return NextResponse.json(
        {
          error: "UNSUPPORTED_TYPE",
          message: `Upload an image or video (got ${type || "unknown"}).`,
        },
        { status: 400 }
      );
    }
    const folder = isVideo ? "videos" : "photos";
    const result = await uploadFileToS3(file, {
      prefix: `posts/${folder}/${user.id}`,
      maxBytes: isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES,
    });
    return NextResponse.json({ ...result, kind: isVideo ? "video" : "image" });
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/post-media]", body);
    return NextResponse.json(body, { status });
  }
}
