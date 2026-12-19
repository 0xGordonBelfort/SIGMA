// Launchpad media upload — server-proxy. POST multipart/form-data with
// field "file". Serves BOTH the token graphic and the token banner.
//
// Accepts still images, animated GIFs (image/gif rides the image path), and
// short MP4 video (banners — pump.fun-style animated/video art). The kind is
// detected server-side from the file's MIME type and returned so the metadata
// write can persist the matching imageMediaType / bannerMediaType (tamper-
// proof — the client can't lie about an asset being an image vs a video).
//
// The form submits this BEFORE the metadata POST so the metadata record
// carries a real S3 URL. If the user cancels mid-flow we leave the orphan
// upload in S3 — cheap, and a lifecycle rule can reap unclaimed uploads.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  readUploadedFile,
  s3ErrorResponse,
  uploadFileToS3,
} from "@/lib/s3";

// Per-kind size caps — mirror the create form's client-side limits
// (LaunchCreateInline IMAGE_MAX_BYTES / VIDEO_MAX_BYTES) so a file that
// passes client validation never 400s here.
const IMAGE_MAX_BYTES = 15 * 1024 * 1024; // 15MB (images + GIFs)
const VIDEO_MAX_BYTES = 30 * 1024 * 1024; // 30MB (MP4 banners)

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Gate BEFORE reading the body: each accepted request buffers up to 30 MB
  // into a public bucket, and an abandoned launch leaves the object behind
  // (see the header note on orphans), so requireUser alone lets one account
  // loop S3 storage/bandwidth up indefinitely. A real launch uploads two
  // files — graphic + banner — so this is generous even across retries.
  // Matches the cap the post-media upload route already runs.
  const gate = await rateLimit(`upload:launchpad:${user.id}`, {
    max: 40,
    windowMs: 10 * 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    const file = await readUploadedFile(req);
    const type = file.type || "";
    const isImage = type.startsWith("image/");
    const isVideo = type.startsWith("video/");
    if (!isImage && !isVideo) {
      return NextResponse.json(
        {
          error: "UNSUPPORTED_TYPE",
          code: "UNSUPPORTED_TYPE",
          message: "Upload an image (.jpg, .png, .gif) or an MP4 video.",
        },
        { status: 400 }
      );
    }
    // Server-detected media kind — drives the stored *MediaType column.
    const kind: "image" | "gif" | "video" = isVideo
      ? "video"
      : type === "image/gif"
        ? "gif"
        : "image";
    // Type is already gated above, so omit mimeStartsWith and enforce the
    // per-kind byte cap instead.
    const result = await uploadFileToS3(file, {
      prefix: `launchpad/${user.id}`,
      maxBytes: isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES,
    });
    return NextResponse.json({ ...result, kind });
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/launchpad]", body);
    return NextResponse.json(body, { status });
  }
}
