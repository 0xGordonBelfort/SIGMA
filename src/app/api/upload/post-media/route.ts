// Post media (photos + videos) upload — server-proxy.
// POST multipart/form-data with field "file" and optional form field "kind"
// (image | video) used only to bucket files into folders.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import {
  readUploadedFile,
  uploadFileToS3,
  s3ErrorResponse,
} from "@/lib/s3";

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  try {
    const file = await readUploadedFile(req);
    const isVideo = file.type.startsWith("video/");
    const folder = isVideo ? "videos" : "photos";
    const result = await uploadFileToS3(file, {
      prefix: `posts/${folder}/${user.id}`,
      // Allow images or videos (no mimeStartsWith filter; size cap is enough)
      maxBytes: isVideo ? 64 * 1024 * 1024 : 8 * 1024 * 1024,
    });
    return NextResponse.json({ ...result, kind: isVideo ? "video" : "image" });
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/post-media]", body);
    return NextResponse.json(body, { status });
  }
}
