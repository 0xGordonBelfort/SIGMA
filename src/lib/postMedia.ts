// The pictures and video of a post, as its author sends them: POST /api/posts, and POST /api/theses
// for a post that is a thesis.

import { z } from "zod";

export const PostMedia = z
  .array(
    z.object({
      url: z.string().url(),
      kind: z.enum(["image", "video"]),
      thumbnailUrl: z.string().url().optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      durationSec: z.number().int().nonnegative().optional(),
    })
  )
  .max(4)
  .default([]);

type Media = z.infer<typeof PostMedia>;

/**
 * Hosts post media may live on — our own upload bucket, the same env-derived
 * exact list next.config's image remotePatterns uses. Post media reaches the
 * client as a raw `<video src/poster>` for every feed reader (signed out
 * included), so a URL on any other host made every viewer's browser fetch an
 * attacker's file (IP + User-Agent leak, content that skipped the upload
 * route's type checks), and a foreign image persisted as a broken card.
 * Exact hostnames only, https only; no env → only the interim production
 * bucket, i.e. fail closed.
 */
function ownMediaHosts(): Set<string> {
  const hosts = new Set<string>(["sigmastudios.s3.us-east-2.amazonaws.com"]);
  for (const base of [
    process.env.NEXT_PUBLIC_S3_PUBLIC_URL,
    process.env.EGRESS_HLS_PUBLIC_BASE,
  ]) {
    if (!base) continue;
    try {
      hosts.add(new URL(base).hostname);
    } catch {
      /* malformed base contributes nothing */
    }
  }
  const bucket = process.env.AWS_S3_BUCKET?.trim();
  const region = process.env.AWS_REGION?.trim();
  if (bucket) {
    if (region) hosts.add(`${bucket}.s3.${region}.amazonaws.com`);
    hosts.add(`${bucket}.s3.amazonaws.com`);
  }
  return hosts;
}

function isOwnMediaUrl(raw: string, hosts: Set<string>): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && hosts.has(u.hostname);
  } catch {
    return false;
  }
}

/** All of it came from our own upload bucket. */
export function isOwnMedia(media: Media): boolean {
  if (media.length === 0) return true;
  const hosts = ownMediaHosts();
  return media.every((m) => isOwnMediaUrl(m.url, hosts) && (m.thumbnailUrl === undefined || isOwnMediaUrl(m.thumbnailUrl, hosts)));
}

/** What kind of post it makes. */
export function postTypeOf(media: Media): "TEXT" | "PHOTO" | "VIDEO" | "MIXED" {
  const video = media.some((m) => m.kind === "video");
  const image = media.some((m) => m.kind === "image");
  return video && image ? "MIXED" : video ? "VIDEO" : image ? "PHOTO" : "TEXT";
}

/** Its rows, in the order they were sent. */
export const mediaRows = (media: Media) =>
  media.map((m, position) => ({
    url: m.url,
    kind: m.kind,
    thumbnailUrl: m.thumbnailUrl ?? null,
    width: m.width ?? null,
    height: m.height ?? null,
    durationSec: m.durationSec ?? null,
    position,
  }));
