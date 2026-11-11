// NFT collection COVER upload — server proxy. The cover is the unrevealed
// art shown before reveal (founder 2026-11-11): a static image, a GIF or a
// video. POST multipart/form-data with field "file".
// Returns { publicUrl, key, size, kind }.
//
// Same shape as /api/upload/live-ad (the other image-or-video route): the
// kind is gated here, then uploaded without a mime-prefix constraint. Video
// is capped lower than live-ad's 64 MB — a cover loops on a card, it is not
// an ad reel.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

const IMAGE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB (GIFs included)
const VIDEO_MAX_BYTES = 32 * 1024 * 1024; // 32 MB

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Gate BEFORE reading the body — the reason live-ad gives: each accepted
  // request buffers the file in the Node heap and writes a public bucket.
  const gate = rateLimit(`upload:collection-cover:${user.id}`, {
    max: 20,
    windowMs: 10 * 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    const file = await readUploadedFile(req);
    const type = file.type || "";
    const isVideo = type.startsWith("video/");
    const isImage = type.startsWith("image/");
    if (!isVideo && !isImage) {
      return NextResponse.json(
        {
          error: "UNSUPPORTED_TYPE",
          message: `Upload an image, GIF or video (got ${type || "unknown"}).`,
        },
        { status: 400 }
      );
    }
    const result = await uploadFileToS3(file, {
      prefix: `collection-covers/${user.id}`,
      maxBytes: isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES,
    });
    return NextResponse.json({ ...result, kind: isVideo ? "video" : "image" });
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/collection-cover]", body);
    return NextResponse.json(body, { status });
  }
}
