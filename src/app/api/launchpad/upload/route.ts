// Launchpad image upload — server-proxy. POST multipart/form-data
// with field "file". Mirrors /api/upload/prediction-market/route.ts;
// only the S3 prefix differs.
//
// The form submits this BEFORE the metadata POST so the metadata
// record carries a real S3 URL. If the user cancels mid-flow we
// leave the orphan upload in S3 — cheap, and a lifecycle rule can
// reap unclaimed uploads after 7 days.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import {
  readUploadedFile,
  s3ErrorResponse,
  uploadFileToS3,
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
    // 5MB cap — token graphics are decorative, not high-res art. The
    // S3 helper accepts a maxBytes override; the default is 8MB.
    const result = await uploadFileToS3(file, {
      prefix: `launchpad/${user.id}`,
      mimeStartsWith: "image/",
      maxBytes: 5 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/launchpad]", body);
    return NextResponse.json(body, { status });
  }
}
