// Merch image upload — admin-only server-proxy.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import {
  readUploadedFile,
  uploadFileToS3,
  s3ErrorResponse,
} from "@/lib/s3";

export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const file = await readUploadedFile(req);
    const result = await uploadFileToS3(file, {
      prefix: "merch",
      mimeStartsWith: "image/",
      maxBytes: 5 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/merch]", body);
    return NextResponse.json(body, { status });
  }
}
