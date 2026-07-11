// POST /api/clips/upload — upload a recorded clip take (webm from the Clip
// Studio's reaction MediaRecorder) and get back its public URL.
//
// Server-proxy multipart upload, same recipe as every /api/upload/* route:
// the browser sends form field "file", we stream it into S3 and return
// { publicUrl, key, size }. The Clip Studio uploads the take at post time
// and stamps publicUrl into the render job (Clip.editPayload.reaction
// .takeUrl) for the encode worker to composite.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import {
  readUploadedFile,
  uploadFileToS3,
  s3ErrorResponse,
} from "@/lib/s3";

export const runtime = "nodejs";

// Reaction takes cap at 2:00 of 640×480 webm (~5–25 MB in practice); 64 MB
// leaves headroom for high-bitrate encoders without inviting abuse.
const MAX_TAKE_BYTES = 64 * 1024 * 1024;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  try {
    const file = await readUploadedFile(req);
    const result = await uploadFileToS3(file, {
      prefix: `clip-takes/${user.id}`,
      maxBytes: MAX_TAKE_BYTES,
      mimeStartsWith: "video/",
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[clips/upload]", body);
    return NextResponse.json(body, { status });
  }
}
