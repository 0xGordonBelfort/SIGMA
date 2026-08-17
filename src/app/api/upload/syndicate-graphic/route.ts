import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";

// POST /api/upload/syndicate-graphic — the crew graphic picked in the
// Create Syndicate modal. Images only, 8MB cap. Mirrors
// /api/upload/bounty-graphic. Returns { publicUrl, key, size }.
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
      prefix: `syndicates/${user.id}`,
      mimeStartsWith: "image/",
      maxBytes: 8 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/syndicate-graphic]", body);
    return NextResponse.json(body, { status });
  }
}
