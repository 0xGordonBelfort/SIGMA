// Founder-only upload for the custom badge image rendered next to the gold checkmark.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { FOUNDER_EMAIL } from "@/lib/admin";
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

  // FOUNDER_EMAIL only — badges.ts renders the founder badge for nobody
  // else, so an admin upload was stored and never shown.
  const isFounder =
    !!FOUNDER_EMAIL && user.email.toLowerCase() === FOUNDER_EMAIL;
  if (!isFounder) {
    return NextResponse.json(
      { error: "Only the founder can set a founder badge." },
      { status: 403 }
    );
  }

  try {
    const file = await readUploadedFile(req);
    const result = await uploadFileToS3(file, {
      prefix: `founder-badge/${user.id}`,
      mimeStartsWith: "image/",
      maxBytes: 2 * 1024 * 1024,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/founder-badge]", body);
    return NextResponse.json(body, { status });
  }
}
