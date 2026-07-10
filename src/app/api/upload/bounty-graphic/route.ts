import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";

// POST /api/upload/bounty-graphic — cue-card image for a bounty. Images only,
// 8MB cap. Mirrors /api/upload/post-media. Returns { publicUrl, key, size }.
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
      prefix: `bounties/${user.id}`,
      mimeStartsWith: "image/",
      maxBytes: 8 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/bounty-graphic]", body);
    return NextResponse.json(body, { status });
  }
}
