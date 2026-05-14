// S3 diagnostics — admin-only end-to-end test of upload + public-read.
//
// What this checks:
//   1. All required env vars are present
//   2. PutObject succeeds (proves credentials + bucket name + region + IAM perm)
//   3. The object is publicly readable at NEXT_PUBLIC_S3_PUBLIC_URL/key
//   4. Cleans up the test object
//
// Hit GET /api/upload/diagnostics while logged in as admin, look at the JSON.
import { NextResponse } from "next/server";
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { requireAdmin } from "@/lib/admin";
import { checkS3Env } from "@/lib/s3";

export async function GET() {
  let me;
  try {
    me = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const env = checkS3Env();
  if (!env.ok) {
    return NextResponse.json({
      ok: false,
      step: "env",
      missing: env.missing,
      hint: "Add these to .env and restart the dev server.",
    });
  }

  const region = process.env.AWS_REGION!;
  const bucket = process.env.AWS_S3_BUCKET!;
  const publicBase = process.env.NEXT_PUBLIC_S3_PUBLIC_URL!;
  const key = `_diagnostics/${me.id}/${Date.now()}.txt`;
  const body = Buffer.from(
    `Sigma S3 diagnostic file. Generated ${new Date().toISOString()} by user ${me.id}.\nSafe to delete.`,
    "utf-8"
  );

  const s3 = new S3Client({
    region,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    },
  });

  // Step 1: PutObject
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: "text/plain",
        Body: body,
      })
    );
  } catch (e: any) {
    return NextResponse.json({
      ok: false,
      step: "PutObject",
      bucket,
      region,
      awsName: e?.name,
      code: e?.Code ?? e?.name,
      message: e?.message ?? String(e),
      hint:
        e?.name === "AccessDenied"
          ? "IAM user is missing s3:PutObject on this bucket. Attach AmazonS3FullAccess (or grant a narrower policy)."
          : e?.name === "NoSuchBucket"
            ? `Bucket "${bucket}" doesn't exist or is in a different region.`
            : e?.name === "InvalidAccessKeyId"
              ? "AWS_ACCESS_KEY_ID is wrong."
              : e?.name === "SignatureDoesNotMatch"
                ? "AWS_SECRET_ACCESS_KEY doesn't match AWS_ACCESS_KEY_ID."
                : "See AWS error name + message above.",
    });
  }

  const publicUrl = `${publicBase}/${key}`;

  // Step 2: GET it back over HTTPS to prove the bucket policy allows public read
  let publicReadOk = false;
  let publicReadStatus: number | null = null;
  let publicReadBody: string | null = null;
  try {
    const r = await fetch(publicUrl, { method: "GET" });
    publicReadStatus = r.status;
    if (r.ok) {
      publicReadOk = true;
    } else {
      publicReadBody = (await r.text().catch(() => "")).slice(0, 500);
    }
  } catch (e: any) {
    publicReadBody = `fetch failed: ${e?.message ?? String(e)}`;
  }

  // Step 3: cleanup
  let cleaned = true;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch {
    cleaned = false;
  }

  return NextResponse.json({
    ok: publicReadOk,
    bucket,
    region,
    publicUrl,
    write: { ok: true },
    read: {
      ok: publicReadOk,
      status: publicReadStatus,
      body: publicReadBody,
      hint: publicReadOk
        ? null
        : "Write succeeded but the object isn't publicly readable. Add a bucket policy allowing s3:GetObject from Principal *, AND verify that 'Block all public access' is OFF for that bucket.",
    },
    cleaned,
  });
}
