// Custom-overlay image upload — server proxy.
// POST multipart/form-data with field "file". Returns { publicUrl, key, size }.
//
// WHY A SEPARATE ROUTE FROM /api/upload/stream-bg
// -----------------------------------------------
// stream-bg passes `mimeStartsWith: "image/"` to uploadFileToS3 — and
// "image/svg+xml" ALREADY satisfies that prefix. SVG acceptance is scoped
// HERE: this is the only route that sanitizes, and therefore the only one
// allowed to take an SVG.
//
// That scoping is now ENFORCED rather than merely observed: uploadFileToS3
// rejects SVG (by declared type, by filename, and by sniffing the bytes)
// unless the caller passes `allowSvg: true`, which only this route does and
// only for the sanitizer's output. Previously the rule lived in the client's
// `accept` attribute, so any image route would have stored raw markup for a
// caller that simply posted it directly.
//
// Contract is byte-identical to stream-bg so the uploader is a one-line switch.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readUploadedFile, uploadFileToS3, s3ErrorResponse } from "@/lib/s3";
import { sanitizeSvg, SVG_MAX_BYTES } from "@/lib/upload/sanitizeSvg";

// Buffer/File + the AWS SDK need the Node runtime; being explicit stops a
// future edge-runtime default from silently breaking the sanitizer's decode.
export const runtime = "nodejs";

/**
 * Raster cap — 8 MB, matching the app-wide default in uploadFileToS3 and
 * live-ad's IMAGE_MAX_BYTES so overlays are not the odd one out.
 * Sizing: the recommended overlay canvas is 486x288 with a 2x retina export at
 * 972x576. Even fully uncompressed 8-bit RGBA at 972x576 is ~2.2 MB, so 8 MB
 * absorbs a careless 4K-wide export while still keeping a 50 MB "I dragged the
 * layered master in" file out of the bucket.
 */
const RASTER_MAX_BYTES = 8 * 1024 * 1024;

// SVG cap — 1 MB, imported from the sanitizer so the two cannot drift apart
// (the sanitizer enforces the same ceiling itself, since it must be safe to
// call from anywhere). An SVG is text, and an overlay is a frame or a
// lower-third: real exports land in the tens of KB, and even a path-heavy
// illustration is well under 200 KB. 1 MB is ~5-10x headroom and, more
// importantly, bounds the work the sanitizer does on attacker-controlled
// input — it is a single O(n) pass, but a 40 MB "SVG" would be a free
// CPU/memory pull on every request.

const RASTER_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const SVG_TYPE = "image/svg+xml";

/** Canonical extension per accepted type — see makeSafeFile(). */
const EXT_FOR_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  [SVG_TYPE]: "svg",
};

function bad(message: string, error = "UNSUPPORTED_TYPE", status = 400) {
  return NextResponse.json({ error, message }, { status });
}

/**
 * Identify the real format from the leading bytes. `file.type` is supplied by
 * the browser and is fully attacker-controlled: without this, POSTing SVG
 * bytes labelled "image/png" would skip sanitization entirely AND be stored
 * with an image/png Content-Type. Sniffing makes the declared type a claim we
 * verify rather than a switch the uploader gets to flip.
 */
function sniff(bytes: Uint8Array, text: string): string | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  // SVGZ (gzip). We cannot sanitize what we cannot read, and inflating
  // attacker-controlled bytes is a zip-bomb invitation. Named so the user gets
  // a useful message instead of a generic rejection.
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return "application/gzip";
  // SVG: an XML/SVG opener near the start, ignoring leading whitespace/BOM.
  const head = text.slice(0, 2048).replace(/^\ufeff/, "").trimStart().toLowerCase();
  if (head.startsWith("<?xml") || head.startsWith("<!doctype") || head.startsWith("<svg") || head.startsWith("<!--")) {
    if (head.includes("<svg")) return SVG_TYPE;
  }
  return null;
}

/**
 * Rebuild the upload as a File we fully control before it reaches S3.
 * uploadFileToS3 derives the object key's extension from `file.name` and the
 * stored Content-Type from `file.type` — both attacker-controlled on the way
 * in. Handing it a synthesized File pins the extension to a canonical one and
 * the Content-Type to a verified value, and (for SVG) makes the bytes we store
 * the SANITIZED bytes rather than the ones that were posted.
 */
function makeSafeFile(body: BlobPart, type: string): File {
  return new File([body], `overlay.${EXT_FOR_TYPE[type]}`, { type });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    // Use bad() like every other failure path so the response carries a
    // `message`. The uploader renders `message ?? error`, so returning only
    // the code printed the literal word "UNAUTHORIZED" at a host whose
    // session had simply expired.
    return bad("Sign in again to upload an overlay.", "UNAUTHORIZED", 401);
  }

  try {
    const incoming = await readUploadedFile(req);
    const declared = (incoming.type || "").split(";")[0].trim().toLowerCase();

    // Cheap size gate BEFORE we read the bytes into memory.
    const declaredIsSvg = declared === SVG_TYPE;
    const preCap = declaredIsSvg ? SVG_MAX_BYTES : RASTER_MAX_BYTES;
    if (incoming.size > preCap) {
      return bad(
        `File too large (${incoming.size} bytes; max ${preCap} for ${declaredIsSvg ? "SVG" : "images"}).`,
        "TOO_LARGE"
      );
    }

    if (declared && declared !== SVG_TYPE && !RASTER_TYPES.has(declared)) {
      return bad(`Overlays must be PNG, JPEG, WebP or SVG (got ${declared}).`);
    }

    const buf = new Uint8Array(await incoming.arrayBuffer());
    if (buf.length === 0) return bad("The uploaded file is empty.", "EMPTY_FILE");

    // Decode once, strictly. `fatal` matters: if the bytes are not valid UTF-8
    // we must NOT sanitize a lossy, U+FFFD-riddled approximation of markup the
    // browser would decode differently — that is a parser differential.
    let text = "";
    let decodedOk = true;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      decodedOk = false;
      text = new TextDecoder("utf-8").decode(buf.slice(0, 2048)); // sniffing only
    }

    const actual = sniff(buf, text);
    if (actual === "application/gzip") {
      return bad("Compressed SVGZ is not supported — upload an uncompressed .svg.");
    }
    if (!actual) {
      return bad("Unrecognized file contents. Overlays must be PNG, JPEG, WebP or SVG.");
    }
    // The declared type must match the bytes. A mismatch is either a broken
    // client or somebody trying to route SVG past the sanitizer.
    if (declared && declared !== actual) {
      return bad(
        `File contents are ${actual} but the upload declared ${declared}. Re-export the file and try again.`,
        "TYPE_MISMATCH"
      );
    }

    // ---- raster path: nothing to sanitize, the bytes are pixel data --------
    if (actual !== SVG_TYPE) {
      const result = await uploadFileToS3(makeSafeFile(buf, actual), {
        prefix: `overlays/${user.id}`,
        maxBytes: RASTER_MAX_BYTES,
      });
      return NextResponse.json(result);
    }

    // ---- SVG path: sanitize or refuse -------------------------------------
    if (!decodedOk) {
      return bad("SVG must be valid UTF-8 text. Re-export it as UTF-8 and try again.", "BAD_ENCODING");
    }
    if (buf.length > SVG_MAX_BYTES) {
      return bad(`SVG too large (${buf.length} bytes; max ${SVG_MAX_BYTES}).`, "TOO_LARGE");
    }

    const clean = sanitizeSvg(text);
    if (!clean.ok) {
      // Fail closed: the original bytes are never stored, not even "for
      // review". The reason is user-facing on purpose — a designer whose
      // export tripped a rule needs to know which rule.
      return bad(`This SVG was rejected: ${clean.reason}`, "SVG_REJECTED");
    }
    if (clean.removed.length) {
      // Not a failure — an Illustrator export routinely carries a stray
      // <foreignObject> fallback or a webfont @import. Logged so an operator
      // can see what the bucket is NOT holding.
      console.warn("[upload/overlay] sanitized SVG, removed:", clean.removed.slice(0, 20));
    }

    const sanitizedBytes = new TextEncoder().encode(clean.svg);
    const result = await uploadFileToS3(makeSafeFile(sanitizedBytes, SVG_TYPE), {
      prefix: `overlays/${user.id}`,
      maxBytes: SVG_MAX_BYTES,
      // uploadFileToS3 rejects SVG unless the caller opts in. These bytes are
      // the OUTPUT of sanitizeSvg above, which is what earns the opt-in.
      allowSvg: true,
    });
    return NextResponse.json(result);
  } catch (e) {
    const { status, body } = s3ErrorResponse(e);
    console.error("[upload/overlay]", body);
    return NextResponse.json(body, { status });
  }
}
