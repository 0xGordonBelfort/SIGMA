import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";

// POST /api/upload/trait-layer — one trait value's art for a generative NFT
// collection (CollectionTraitsPanel). Images only, 8MB cap. Returns
// { publicUrl, key, size }; the publicUrl is a Sigma upload, which is what
// PUT /api/collections/[id]/traits requires (isOwnUploadUrl — audit #27).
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
      prefix: `traits/${user.id}`,
      mimeStartsWith: "image/",
      maxBytes: 8 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/trait-layer]", body);
    return NextResponse.json(body, { status });
  }
}
