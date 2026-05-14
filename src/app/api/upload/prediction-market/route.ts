// Prediction-market image upload — server-proxy.
// POST multipart/form-data with field "file".
// Mirrors /api/upload/avatar/route.ts; only the S3 prefix differs.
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
    const result = await uploadFileToS3(file, {
      prefix: `prediction-markets/${user.id}`,
      mimeStartsWith: "image/",
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/prediction-market]", body);
    return NextResponse.json(body, { status });
  }
}
