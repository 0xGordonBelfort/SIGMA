// Live-room advertisement upload — server proxy.
// POST multipart/form-data with field "file". Accepts an IMAGE or a VIDEO
// (mirrors /api/upload/stream-bg, but allows both media kinds and a larger cap
// for video). Returns { publicUrl, key, size, kind }.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

const IMAGE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const VIDEO_MAX_BYTES = 64 * 1024 * 1024; // 64 MB

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Gate BEFORE reading the body: each accepted request buffers up to 64 MB in
  // the Node heap (readUploadedFile's req.formData()) and streams it into a
  // public bucket, so an unlimited loop here is the cheapest way for one
  // account to run up unbounded S3 storage and egress, with no cleanup path.
  // Same cap and reasoning as /api/upload/post-media, the other 64 MB route,
  // and as /api/launchpad/upload, which carries the same limiter at a smaller
  // ceiling (15 MB images / 30 MB video). These two were the 64 MB routes with
  // no limiter at all. Several small-image upload routes still have none —
  // lower value per request, not zero.
  const gate = await rateLimit(`upload:live-ad:${user.id}`, {
    max: 40,
    windowMs: 10 * 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    const file = await readUploadedFile(req);
    const type = file.type || "";
    const isVideo = type.startsWith("video/");
    const isImage = type.startsWith("image/");
    // Validate the kind here (uploadFileToS3 only takes a single mime prefix),
    // then upload without a prefix constraint since we've already gated it.
    if (!isVideo && !isImage) {
      return NextResponse.json(
        {
          error: "UNSUPPORTED_TYPE",
          message: `Upload an image or video (got ${type || "unknown"}).`,
        },
        { status: 400 }
      );
    }
    const result = await uploadFileToS3(file, {
      prefix: `live-ads/${user.id}`,
      maxBytes: isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES,
    });
    return NextResponse.json({ ...result, kind: isVideo ? "video" : "image" });
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/live-ad]", body);
    return NextResponse.json(body, { status });
  }
}
