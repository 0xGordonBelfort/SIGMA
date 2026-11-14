// Shared URL validation for client-supplied links.
//
// `z.string().url()` only asks whether the WHATWG parser accepts the string,
// and it accepts `javascript:alert(1)` and `data:text/html,...` — both of
// which become live script the moment a page renders them into an <a href>.
// Every user-supplied link that is stored and later shown to OTHER users
// (org website/badge, bounty submission links) goes through `httpUrl()`
// instead, so the scheme is pinned to http(s).
import { z } from "zod";

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * A URL string whose protocol is http: or https:. Drop-in for
 * `z.string().url()` — chain `.max()` / `.optional()` / `.nullable()` /
 * `.or(z.literal(""))` around it exactly as before.
 *
 * Returns a ZodEffects, so string refinements like `.max()` must be passed
 * as `maxLength` (they cannot be chained after a `.refine`).
 */
export function httpUrl(opts: { maxLength?: number } = {}) {
  let base = z.string().url();
  if (opts.maxLength !== undefined) base = base.max(opts.maxLength);
  return base.refine(isHttpUrl, { message: "URL must start with http:// or https://" });
}

/**
 * The public base every Sigma upload is served from, normalised without a
 * trailing slash. s3.ts builds upload URLs as `${NEXT_PUBLIC_S3_PUBLIC_URL}/${key}`
 * and refuses to upload at all when the variable is unset, so an unset base
 * means no legitimate upload URL can exist — callers treat that as "nothing
 * passes" (fail closed).
 */
function uploadBase(): URL | null {
  const raw = (process.env.NEXT_PUBLIC_S3_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function bucketHosts(): string[] {
  const bucket = process.env.AWS_S3_BUCKET?.trim();
  const region = process.env.AWS_REGION?.trim();
  if (!bucket) return [];
  return [`${bucket}.s3.amazonaws.com`, ...(region ? [`${bucket}.s3.${region}.amazonaws.com`] : [])];
}

/**
 * True when `value` points under Sigma's own upload bucket.
 *
 * Compared on PARSED components, not a raw `startsWith`, so
 * `https://bucket.example.com.evil.tld/...` and `https://bucket.example.com@evil.tld/`
 * cannot pass: origin must match exactly, no userinfo, and the path must sit
 * under the base's path (with a `/` boundary, so `/uploads-evil` does not
 * match a base of `/uploads`).
 */
export function isOwnUploadUrl(value: string): boolean {
  const base = uploadBase();
  if (!base) return false;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  // Rows stamped with the raw bucket URL (when the public base is a CDN) are
  // still ours: accept the EXACT virtual-hosted bucket origins over https.
  if (u.protocol === "https:" && bucketHosts().includes(u.hostname) && !u.port) return true;
  if (u.origin !== base.origin) return false;
  const basePath = base.pathname.replace(/\/+$/, "");
  return u.pathname.startsWith(`${basePath}/`);
}
