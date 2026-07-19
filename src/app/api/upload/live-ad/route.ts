// Live-room advertisement upload — server proxy.
// POST multipart/form-data with field "file". Accepts an IMAGE or a VIDEO
// (mirrors /api/upload/stream-bg, but allows both media kinds and a larger cap
// for video). Returns { publicUrl, key, size, kind }.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";

const IMAGE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const VIDEO_MAX_BYTES = 64 * 1024 * 1024; // 64 MB

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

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
