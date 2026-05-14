// Organization badge upload — server-proxy.
// POST multipart/form-data with field "file".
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
      prefix: `org-badges/${user.id}`,
      mimeStartsWith: "image/",
      maxBytes: 2 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/org-badge]", body);
    return NextResponse.json(body, { status });
  }
}
