// Centralized S3 client + a single upload helper used by every /api/upload/* route.
//
// Design choices:
//  - Server-proxy uploads only. The browser sends multipart/form-data to our
//    Next.js API route; we stream the bytes into S3 with PutObject. This avoids
//    the CORS/header-signing landmines of presigned PUT URLs.
//  - All errors bubble up with both the AWS error code AND the underlying
//    message so the client can show actionable diagnostics.
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const REQUIRED_ENV = [
  "AWS_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_S3_BUCKET",
  "NEXT_PUBLIC_S3_PUBLIC_URL",
] as const;

export function checkS3Env(): { ok: true } | { ok: false; missing: string[] } {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) return { ok: false, missing };
  return { ok: true };
}

export const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials:
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
      ? {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        }
      : undefined,
});

export class S3UploadError extends Error {
  status: number;
  code?: string;
  awsName?: string;
  constructor(opts: {
    status: number;
    message: string;
    code?: string;
    awsName?: string;
  }) {
    super(opts.message);
    this.name = "S3UploadError";
    this.status = opts.status;
    this.code = opts.code;
    this.awsName = opts.awsName;
  }
}

export interface UploadOptions {
  /** Key prefix, e.g. "avatars/USERID" — final key gets `/<timestamp>.<ext>` appended. */
  prefix: string;
  /** Optional max size in bytes (default 8 MB). */
  maxBytes?: number;
  /** Allowed MIME prefix (e.g. "image/" or "video/"). Empty/undefined to allow any. */
  mimeStartsWith?: string;
  /**
   * Opt in to storing SVG. Default false = REJECT.
   *
   * `mimeStartsWith: "image/"` matches "image/svg+xml", so without this gate
   * every image route accepts SVG — and an SVG in a public bucket is not an
   * image, it is a document: navigating to the bucket URL renders it with
   * script execution and network access, same-origin with the bucket host.
   *
   * Only a caller that has already run the markup through sanitizeSvg() (see
   * /api/upload/overlay) may set this. Passing true means "these bytes are
   * sanitized"; it is not a request for the helper to sanitize them.
   */
  allowSvg?: boolean;
}

/**
 * True when the bytes are SVG/XML markup rather than a raster image.
 *
 * `file.type` and `file.name` are both supplied by the client, so a declared
 * type is a claim, not a fact — POSTing SVG bytes labelled "image/png" would
 * otherwise sail through a declared-type check. No raster format begins with
 * '<', which makes the leading-byte test precise: it cannot false-positive on
 * a real PNG/JPEG/WebP/GIF.
 */
function looksLikeSvgMarkup(bytes: Buffer): boolean {
  const head = bytes
    .subarray(0, 2048)
    .toString("utf8")
    .replace(/^\ufeff/, "")
    .trimStart()
    .toLowerCase();
  if (!head.startsWith("<")) return false;
  return (
    head.startsWith("<svg") ||
    ((head.startsWith("<?xml") ||
      head.startsWith("<!doctype") ||
      head.startsWith("<!--")) &&
      head.includes("<svg"))
  );
}

export async function uploadFileToS3(
  file: File,
  opts: UploadOptions
): Promise<{ publicUrl: string; key: string; size: number }> {
  const env = checkS3Env();
  if (!env.ok) {
    throw new S3UploadError({
      status: 500,
      message: `S3 env vars missing: ${env.missing.join(
        ", "
      )}. Restart the dev server after editing .env.`,
      code: "ENV_MISSING",
    });
  }

  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;

  if (opts.mimeStartsWith && !file.type.startsWith(opts.mimeStartsWith)) {
    throw new S3UploadError({
      status: 400,
      message: `Expected ${opts.mimeStartsWith}* MIME, got ${file.type || "unknown"}.`,
      code: "MIME_REJECTED",
    });
  }
  if (file.size > maxBytes) {
    throw new S3UploadError({
      status: 400,
      message: `File too large (${file.size} bytes; max ${maxBytes}).`,
      code: "TOO_LARGE",
    });
  }

  const bytes = Buffer.from(await file.arrayBuffer());

  // SVG gate. Checked against the BYTES as well as the declared type/filename,
  // because both of those are client-supplied. Fail closed: a route that has
  // not opted in never stores markup, whatever it was labelled as.
  const declaredType = (file.type || "").split(";")[0].trim().toLowerCase();
  const isSvg =
    declaredType === "image/svg+xml" ||
    /\.svgz?$/i.test(file.name) ||
    // SVGZ: gzipped markup. We cannot inspect what we cannot read, and
    // inflating attacker-controlled bytes invites a zip bomb, so it is
    // rejected rather than sniffed.
    (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) ||
    looksLikeSvgMarkup(bytes);

  if (isSvg && !opts.allowSvg) {
    throw new S3UploadError({
      status: 400,
      message:
        "SVG uploads are not accepted here. Upload a PNG, JPEG or WebP instead.",
      code: "SVG_REJECTED",
    });
  }

  // Pin the stored extension for SVG instead of trusting file.name, so an
  // opted-in caller cannot land sanitized markup under a misleading key.
  const ext = isSvg
    ? "svg"
    : (file.name.split(".").pop() || "bin").toLowerCase().slice(0, 5);
  const key = `${opts.prefix.replace(/\/$/, "")}/${Date.now()}.${ext}`;

  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: process.env.AWS_S3_BUCKET!,
        Key: key,
        ContentType: file.type || "application/octet-stream",
        Body: bytes,
      })
    );
  } catch (e: any) {
    // Surface the AWS error name + message; this is the single most useful
    // diagnostic. e.g. AccessDenied, NoSuchBucket, InvalidAccessKeyId, etc.
    throw new S3UploadError({
      status: 500,
      awsName: e?.name,
      code: e?.Code ?? e?.name,
      message: `S3 PutObject failed: ${e?.name ?? "Error"}: ${
        e?.message ?? String(e)
      }`,
    });
  }

  const publicUrl = `${process.env.NEXT_PUBLIC_S3_PUBLIC_URL}/${key}`;
  return { publicUrl, key, size: file.size };
}

/** Read a single named File from a multipart/form-data Request. */
export async function readUploadedFile(
  req: Request,
  fieldName = "file"
): Promise<File> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch (e: any) {
    throw new S3UploadError({
      status: 400,
      message: `Could not parse form data: ${e?.message ?? String(e)}`,
      code: "BAD_FORM",
    });
  }
  const value = form.get(fieldName);
  if (!value || typeof value === "string") {
    throw new S3UploadError({
      status: 400,
      message: `Missing form field "${fieldName}" with file payload.`,
      code: "MISSING_FILE",
    });
  }
  return value as File;
}

/** Convert an S3UploadError (or any thrown value) into a Next response payload. */
export function s3ErrorResponse(e: unknown): {
  status: number;
  body: { error: string; code?: string; awsName?: string };
} {
  if (e instanceof S3UploadError) {
    return {
      status: e.status,
      body: { error: e.message, code: e.code, awsName: e.awsName },
    };
  }
  return {
    status: 500,
    body: { error: (e as Error)?.message ?? "Unknown upload error" },
  };
}

// Legacy helper kept for back-compat with any imports that still need it.
export async function presignAvatarUpload(_opts: {
  userId: string;
  contentType: string;
  ext: string;
}): Promise<{ uploadUrl: string; publicUrl: string; key: string }> {
  // Server-proxy uploads have replaced presigned PUT URLs throughout the app.
  // This stub stays for any orphaned imports; it returns a clear error.
  throw new S3UploadError({
    status: 410,
    message:
      "Presigned uploads are deprecated; use the server-proxy /api/upload/* routes with FormData.",
    code: "DEPRECATED",
  });
}
