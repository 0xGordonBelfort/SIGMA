#!/usr/bin/env tsx
// Clip encode worker — renders Clip Studio posts into final MP4s.
//
// Consumes Clip rows with renderStatus=PENDING (set by POST /api/clips when
// a StudioExportPayload rides along), renders the composite with ffmpeg,
// uploads the MP4 + a thumbnail to S3, and flips the row to READY with
// videoUrl pointing at the rendered file (the original master is preserved
// at editPayload._render.masterUrl). Failures mark FAILED with renderError
// and never crash the loop.
//
// WHAT IT RENDERS (from editPayload):
//   • trim window (startSec..endSec) + playback speed (0.5–3×, video+audio)
//   • the 6 video filter presets (ffmpeg approximations of the CSS filters)
//   • reactions: the camera take composited over the base at camPlacement —
//     bubble (circle mask) / card (rect) / green (oval mask); video-less
//     sources (text/image posts, cards) get a static image base or a
//     rendered quote card (post body looked up via reaction.sourceClipId)
//   • text layers + quote card + the Σ SIGMA watermark, rasterized to a
//     transparent PNG with sharp (homebrew ffmpeg ships without libfreetype,
//     so drawtext doesn't exist here — SVG→PNG overlay is the house route)
//   • audio: original-channel volume / mute + voice-FX approximations
//     (REVERB/ECHO via aecho, DEEP via asetrate pitch-drop, RADIO bandpass)
// SKIPPED (recorded in editPayload._render.skipped — the payload stays the
// source of truth for a future higher-fidelity renderer):
//   • auto captions (karaoke timing), stickers (need rasterization),
//     soundwave/host-PFP audio visuals, background music (label-only
//     library — no audio assets exist to mix)
//
// Usage:
//   npm run encode:clips                 # render up to 5 PENDING clips
//   npm run encode:clips -- <clipId>     # render one specific clip
//   npm run encode:clips -- --limit 20   # bigger batch
//   npm run encode:clips -- --watch      # long-runner: poll every 15s
//   npm run encode:clips -- --requeue-failed  # retry FAILED clips too
//   npm run encode:clips -- --keep-temp  # leave temp files for debugging
//
// Env (read from .env on PrismaClient init): DATABASE_URL, AWS_REGION,
// AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_S3_BUCKET,
// NEXT_PUBLIC_S3_PUBLIC_URL. ffmpeg + ffprobe must be installed.

import { PrismaClient, Prisma } from "@prisma/client";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIP_WAVE_COLORS } from "../src/lib/clip-editor";
import type { StudioExportPayload } from "../src/lib/clip-studio";
import net from "node:net";
import dns from "node:dns/promises";

const execFileAsync = promisify(execFile);
const prisma = new PrismaClient(); // instantiating loads .env into process.env

// src/lib/s3.ts constructs its S3Client at module scope from process.env,
// so it must be imported AFTER PrismaClient has loaded .env — a static
// import would build the client with region/credentials undefined.
let s3mod: typeof import("../src/lib/s3") | null = null;
async function s3lib() {
  s3mod ??= await import("../src/lib/s3");
  return s3mod;
}

const TAG = "[encode-clips]";
const OUT_W = 1280;
const OUT_H = 720;
const FFMPEG_TIMEOUT_MS = 10 * 60_000;
const RENDER_MAX_BYTES = 512 * 1024 * 1024;
const WATCH_INTERVAL_MS = 15_000;
const DEFAULT_BATCH = 5;
const FONT_STACK = "Helvetica, Arial, sans-serif";

/* ── CLI ─────────────────────────────────────────────────────────── */

const args = process.argv.slice(2);
const watch = args.includes("--watch");
const keepTemp = args.includes("--keep-temp");
const requeueFailed = args.includes("--requeue-failed");
const limitIdx = args.indexOf("--limit");
const limit =
  limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || DEFAULT_BATCH) : DEFAULT_BATCH;
const clipIdArg = args.find(
  (a, i) => !a.startsWith("--") && args[i - 1] !== "--limit"
);

/* ── small helpers ───────────────────────────────────────────────── */

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Greedy word-wrap for SVG <tspan> lines (SVG text doesn't wrap). */
function wrapText(s: string, maxChars: number, maxLines: number): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = next;
    }
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, maxChars - 1)}…`;
  }
  return lines;
}

/** atempo only accepts 0.5–2.0 per stage — chain stages for 3×. */
function atempoChain(speed: number): string[] {
  if (speed === 1) return [];
  if (speed <= 2 && speed >= 0.5) return [`atempo=${speed}`];
  const stages: string[] = [];
  let rest = speed;
  while (rest > 2) {
    stages.push("atempo=2.0");
    rest /= 2;
  }
  stages.push(`atempo=${rest.toFixed(4)}`);
  return stages;
}

/** ffmpeg approximations of the studio's CSS filter presets (clip-editor
 *  CLIP_VIDEO_FILTERS). Kept deliberately close, not pixel-identical. */
function videoFilterChain(preset: StudioExportPayload["videoFilter"]): string[] {
  switch (preset) {
    case "VINTAGE": {
      // 35% sepia mix (identity*(1-a) + sepia*a), then the CSS eq + hue.
      const a = 0.35;
      const m = (i: number, s: number) => (i * (1 - a) + s * a).toFixed(4);
      const mixer = [
        m(1, 0.393), m(0, 0.769), m(0, 0.189), 0,
        m(0, 0.349), m(1, 0.686), m(0, 0.168), 0,
        m(0, 0.272), m(0, 0.534), m(1, 0.131), 0,
      ].join(":");
      return [
        `colorchannelmixer=${mixer}`,
        "eq=contrast=1.05:brightness=0.04:saturation=1.15",
        "hue=h=-10",
      ];
    }
    case "CINEMATIC":
      return ["eq=contrast=1.15:saturation=1.25:brightness=-0.03"];
    case "GRAIN":
      return [
        "eq=contrast=1.1:saturation=0.85:brightness=-0.03",
        "noise=alls=8:allf=t",
      ];
    case "VIBRANT":
      return ["eq=saturation=1.6:contrast=1.15:brightness=0.05"];
    case "BW":
      return ["hue=s=0", "eq=contrast=1.1:brightness=-0.02"];
    default:
      return [];
  }
}

/** Voice-FX approximations of the studio's Web Audio audition chains. */
function audioEffectChain(effect: StudioExportPayload["audioEffect"]): string[] {
  switch (effect) {
    case "REVERB":
      // Cathedral-ish wash — multi-tap echo standing in for a convolver.
      return ["aecho=0.7:0.6:60|110|180:0.25|0.2|0.12"];
    case "ECHO":
      return ["aecho=0.8:0.5:320:0.45"];
    case "DEEP":
      // Pitch drop (rate 0.82) with duration compensated — mirrors the
      // studio's playbackRate trick.
      return [
        "asetrate=44100*0.82",
        "aresample=44100",
        `atempo=${(1 / 0.82).toFixed(4)}`,
      ];
    case "RADIO":
      return ["highpass=f=500", "lowpass=f=2900", "volume=0.9"];
    default:
      return [];
  }
}

async function ffprobe(file: string, remote = false): Promise<{
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
}> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      // Remote sources (an HLS master) make ffprobe fetch sub-resources the
      // URL guard never sees. See REMOTE_PROTOCOL_WHITELIST.
      ...(remote ? ["-protocol_whitelist", REMOTE_PROTOCOL_WHITELIST] : []),
      "-v", "error",
      "-show_entries", "format=duration",
      "-show_entries", "stream=codec_type",
      "-of", "json",
      file,
    ],
    { timeout: 60_000 }
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: { codec_type?: string }[];
  };
  return {
    durationSec: Number(parsed.format?.duration ?? 0) || 0,
    hasVideo: !!parsed.streams?.some((s) => s.codec_type === "video"),
    hasAudio: !!parsed.streams?.some((s) => s.codec_type === "audio"),
  };
}

/**
 * Protocols ffmpeg/ffprobe may use when handed a REMOTE source.
 *
 * ── WHY THIS IS NEEDED EVEN THOUGH THE URL IS VETTED ──
 * assertPublicHttpUrl vets exactly ONE url. For an HLS master playlist that is
 * not the end of it: ffmpeg then resolves every #EXTINF segment and every
 * #EXT-X-KEY URI in that playlist ITSELF, and the in-process guard structurally
 * cannot see those requests. So a playlist served from a perfectly public host
 * can point its segments and its decryption key at loopback, the LAN, or
 * http://169.254.169.254/ — and the first guard passes.
 *
 * Restricting the protocol list is the part that CAN be done in-process:
 *  • no `file:`, `concat:`, `data:`, `subfile:` — the escalation primitives
 *    that turn a playlist into an arbitrary local-file read;
 *  • no plain `http:` — which is what cloud instance metadata speaks, and most
 *    internal services with it.
 *
 * ⚠️ HONEST LIMIT: this narrows the reachable set, it does not close it. A
 * segment URL over HTTPS to a private address is still ffmpeg's own request.
 * Fully closing it means fetching the playlist through download(), rewriting
 * its URIs to vetted local files, and running ffmpeg with `file,crypto,data`
 * only — or an egress deny-rule for RFC1918/169.254.0.0/16. Both are ops or
 * larger-refactor work; this is the immediate reduction, stated for what it is.
 */
const REMOTE_PROTOCOL_WHITELIST = "https,tls,tcp,crypto";

const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * Is this IP literal one we must never fetch?
 *
 * Checked on the RESOLVED address, not on the text the user wrote — that is
 * the whole point. Covers IPv4 and IPv6, including IPv4-mapped IPv6, which is
 * the classic way to smuggle 127.0.0.1 past a string check.
 */
function ipv6ToBytes(addr: string): number[] | null {
  // Expand an IPv6 literal (with :: compression and an optional trailing
  // dotted-quad) into 16 bytes. Text matching cannot do this job: new URL()
  // canonicalises ::ffff:127.0.0.1 to ::ffff:7f00:1, so any regex written
  // against the dotted form silently stops matching the moment a real URL is
  // involved.
  const a = addr.toLowerCase();
  if (a.includes(".")) {
    // Trailing dotted-quad -> two 16-bit groups, so one code path handles both.
    const i = a.lastIndexOf(":");
    const quad = a.slice(i + 1).split(".").map(Number);
    if (quad.length !== 4 || quad.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hex =
      ((quad[0] << 8) | quad[1]).toString(16) + ":" + ((quad[2] << 8) | quad[3]).toString(16);
    return ipv6ToBytes(a.slice(0, i + 1) + hex);
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null;
  const groups = halves.length === 1 ? head : [...head, ...Array(fill).fill("0"), ...tail];
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const v = parseInt(g, 16);
    bytes.push((v >> 8) & 0xff, v & 0xff);
  }
  return bytes.length === 16 ? bytes : null;
}

/**
 * Is this IP literal one we must never fetch?
 *
 * Checked on the RESOLVED address, not on the text the user wrote.
 *
 * ⚠️ IPv6 IS PARSED INTO BYTES, NOT PATTERN-MATCHED — and that distinction is
 * the whole finding. An earlier version of this function matched IPv4-mapped
 * IPv6 with /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/, which is correct for a
 * hand-written string and USELESS here: new URL() canonicalises
 * http://[::ffff:169.254.169.254]/ to hostname [::ffff:a9fe:a9fe], the regex
 * misses, net.isIPv6 says true, no fc/fe80/ff prefix matches — and cloud
 * instance metadata was reachable through the guard that existed to stop it.
 *
 * My unit test passed 16/16 and proved nothing, because it asserted on the raw
 * string instead of the value the code actually receives. Every case here is
 * now exercised THROUGH new URL().
 */
function isPrivateIp(ip: string): boolean {
  const addr = ip.toLowerCase().replace(/^\[|\]$/g, "");

  if (net.isIPv4(addr)) {
    const p = addr.split(".").map(Number);
    if (p[0] === 0) return true;                                 // 0.0.0.0/8
    if (p[0] === 10) return true;                                // private
    if (p[0] === 127) return true;                               // loopback
    if (p[0] === 169 && p[1] === 254) return true;               // link-local (IMDS)
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;   // private
    if (p[0] === 192 && p[1] === 168) return true;               // private
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;  // CGNAT
    if (p[0] === 192 && p[1] === 0 && p[2] === 0) return true;   // IETF protocol
    if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true; // benchmark
    if (p[0] >= 224) return true;                                // multicast + reserved
    return false;
  }

  if (net.isIPv6(addr)) {
    const b = ipv6ToBytes(addr);
    if (!b) return true; // unparseable -> refuse

    const topTwelveZero = b.slice(0, 12).every((x) => x === 0);
    const mapped = b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff;
    // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible) both carry a v4
    // address in the last four bytes — judge THAT, or the encoding is a bypass.
    if (mapped || (topTwelveZero && !(b[12] === 0 && b[13] === 0 && b[14] === 0 && b[15] <= 1))) {
      return isPrivateIp(b.slice(12).join("."));
    }
    if (b.every((x) => x === 0)) return true;                    // ::
    if (topTwelveZero && b[15] === 1 && b[12] === 0 && b[13] === 0 && b[14] === 0) return true; // ::1
    if ((b[0] & 0xfe) === 0xfc) return true;                     // fc00::/7 unique-local
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;    // fe80::/10 link-local
    if (b[0] === 0xff) return true;                              // ff00::/8 multicast
    return false;
  }

  // Not parseable as an IP — callers resolve names first, so reaching this
  // means something unexpected. Refuse rather than allow.
  return true;
}

/**
 * The URLs we fetch are user-supplied (clip masters, takes, thumbnails), so a
 * crafted clip must not be able to point this worker at internal services.
 *
 * ── WHY THIS RESOLVES INSTEAD OF PATTERN-MATCHING THE HOSTNAME ──
 * This was a string/regex blocklist over `u.hostname`, and every one of these
 * walks straight through it:
 *   http://2130706433/        decimal 127.0.0.1
 *   http://0x7f000001/        hex
 *   http://[::ffff:127.0.0.1] IPv4-mapped IPv6
 *   http://[fd00::1]/         IPv6 unique-local
 *   http://internal.evil.com/ any DNS name pointing at 10.0.0.5
 * The last one is the important one: no amount of pattern-matching on the text
 * can see where a name actually points, and 169.254.169.254 (cloud instance
 * metadata) is one A record away.
 *
 * So the name is resolved and EVERY returned address is judged. A host with
 * one public and one private address is refused outright.
 *
 * ⚠️ HONEST LIMIT: this does not close DNS rebinding. There is a gap between
 * this check and fetch()'s own resolution, and a TTL-0 record can differ
 * between them. Closing that needs the connection pinned to the vetted IP
 * (a custom agent/lookup), which is a larger change; this removes every
 * static bypass and the accidental-private-name case, which is what a crafted
 * clip URL actually exploits.
 */
async function assertPublicHttpUrl(url: string): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`unsupported protocol ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error(`refusing to fetch private host ${host}`);
  }

  // An IP literal needs no lookup — judge it directly. Note `new URL()` already
  // normalises decimal/octal/hex IPv4 forms to dotted-quad, so 2130706433
  // arrives here as 127.0.0.1 and is caught by the range check rather than by
  // hoping a regex recognises the spelling.
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error(`refusing to fetch private address ${host}`);
    }
    return;
  }

  let addresses: string[];
  try {
    const records = await dns.lookup(host, { all: true });
    addresses = records.map((r) => r.address);
  } catch (e) {
    throw new Error(`refusing to fetch ${host}: DNS lookup failed (${String(e).slice(0, 80)})`);
  }
  if (addresses.length === 0) {
    throw new Error(`refusing to fetch ${host}: no addresses resolved`);
  }
  for (const addr of addresses) {
    if (isPrivateIp(addr)) {
      throw new Error(`refusing to fetch ${host}: it resolves to the private address ${addr}`);
    }
  }
}

async function download(url: string, dest: string): Promise<void> {
  await assertPublicHttpUrl(url);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`download ${res.status} ${url}`);
  if (res.url) await assertPublicHttpUrl(res.url); // redirects must stay public too
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > MAX_DOWNLOAD_BYTES) {
    throw new Error(`download too large (${declared} bytes) ${url}`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error(`download had no body ${url}`);
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error(`download exceeded ${MAX_DOWNLOAD_BYTES} bytes ${url}`);
    }
    chunks.push(Buffer.from(value));
  }
  await writeFile(dest, Buffer.concat(chunks));
}

/* ── text overlay (sharp SVG→PNG) ────────────────────────────────── */

interface QuoteCard {
  text: string;
  author: string | null;
}

/** One full-frame transparent PNG carries every text element: the quote
 *  card, the free text layers, and the Σ SIGMA watermark. */
async function renderTextOverlay(
  payload: StudioExportPayload,
  quote: QuoteCard | null,
  dest: string
): Promise<boolean> {
  const parts: string[] = [];

  if (quote) {
    // Studio quote-card grammar: big green opening quote, white body,
    // muted @author underneath.
    const lines = wrapText(quote.text, 38, 6);
    const lineH = 52;
    const blockH = lines.length * lineH;
    const startY = Math.round(OUT_H / 2 - blockH / 2 + 36);
    parts.push(
      `<text x="${OUT_W / 2 - 320}" y="${startY - 64}" font-family="Georgia, serif" font-size="120" fill="#22C55E">“</text>`
    );
    lines.forEach((line, i) => {
      parts.push(
        `<text x="${OUT_W / 2}" y="${startY + i * lineH}" font-family="${FONT_STACK}" font-weight="600" font-size="38" fill="#F3F5F7" text-anchor="middle">${escapeXml(line)}</text>`
      );
    });
    if (quote.author) {
      parts.push(
        `<text x="${OUT_W / 2}" y="${startY + blockH + 26}" font-family="${FONT_STACK}" font-weight="500" font-size="24" fill="#8B98A5" text-anchor="middle">${escapeXml(`@${quote.author}`)}</text>`
      );
    }
  }

  const texts = Array.isArray(payload.texts) ? payload.texts.slice(0, 4) : [];
  for (const t of texts) {
    if (!t?.text) continue;
    const color =
      CLIP_WAVE_COLORS.find((c) => c.id === t.colorId)?.base ?? "#FFFFFF";
    const size = Math.round(44 * clamp(Number(t.placement?.scale) || 1, 0.4, 2.2));
    const x = Math.round((OUT_W * clamp(Number(t.placement?.xPct) || 50, 2, 98)) / 100);
    const y = Math.round(
      (OUT_H * clamp(Number(t.placement?.yPct) || 50, 2, 98)) / 100 + size * 0.35
    );
    parts.push(
      `<text x="${x}" y="${y}" font-family="${FONT_STACK}" font-weight="800" font-size="${size}" fill="${color}" text-anchor="middle" stroke="rgba(0,0,0,0.6)" stroke-width="2" paint-order="stroke">${escapeXml(t.text.slice(0, 80))}</text>`
    );
  }

  // Σ SIGMA watermark — bottom-right, encoder parity with the studio.
  parts.push(
    `<text x="${OUT_W - 18}" y="${OUT_H - 18}" font-family="${FONT_STACK}" font-weight="700" font-size="24" fill="rgba(255,255,255,0.35)" text-anchor="end">Σ SIGMA</text>`
  );

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${OUT_W}" height="${OUT_H}">${parts.join("")}</svg>`;
  try {
    // sharp lives in the app's node_modules (Next.js image pipeline);
    // dynamic import so a missing/broken native binding degrades to
    // "no text" instead of killing the whole render.
    const sharp = (await import("sharp")).default;
    await sharp(Buffer.from(svg)).png().toFile(dest);
    return true;
  } catch (e) {
    console.warn(`${TAG} text overlay failed: ${(e as Error).message.split("\n")[0]}`);
    return false;
  }
}

/* ── render ──────────────────────────────────────────────────────── */

interface RenderResult {
  videoUrl: string;
  thumbnailUrl: string | null;
  durationSec: number;
  skipped: string[];
  /** The un-encoded master this render was cut from — survives re-renders. */
  masterUrl: string;
}

type ClipRow = Prisma.ClipGetPayload<Record<string, never>>;

async function renderClip(clip: ClipRow, dir: string): Promise<RenderResult> {
  const payload = clip.editPayload as unknown as StudioExportPayload;
  if (!payload || typeof payload !== "object") {
    throw new Error("editPayload missing or not an object");
  }

  const skipped: string[] = [];
  const speed = clamp(Number(payload.speed) || 1, 0.5, 3);
  const startSec = clamp(Number(payload.startSec) || 0, 0, 86_400);
  const endSec = clamp(Number(payload.endSec) || startSec + 1, startSec + 0.5, 86_400);
  const reaction = payload.reaction ?? null;

  // ── resolve the base layer + overlay take ─────────────────────────
  // Post-time rules (CreateClipStudio.handlePost): videoUrl = the reaction
  // source video when it exists, else the uploaded take (video-less
  // sources), else the space master. After a render, videoUrl points at
  // the rendered MP4 — a RE-render must cut from the original master
  // preserved at _render.masterUrl, never from the previous render.
  const priorRender = (payload as unknown as { _render?: { masterUrl?: string } })
    ._render;
  const masterUrl = priorRender?.masterUrl ?? clip.videoUrl;
  const takeUrl = reaction?.takeUrl ?? null;
  const takeIsMaster = !!takeUrl && takeUrl === masterUrl;
  const overlayTake = !!takeUrl;
  const baseIsVideo = !takeIsMaster;

  const basePath = join(dir, "base.bin");
  const takePath = join(dir, "take.bin");
  let baseSrc = basePath;
  let baseDur = 0;
  let baseHasAudio = false;

  if (baseIsVideo) {
    // HLS masters (live-room clips) must stay remote — downloading the
    // playlist breaks its relative segment URLs, and ffmpeg/ffprobe speak
    // http+HLS natively (same as scripts/_thumbnail.ts).
    if (/\.m3u8(\?|$)/i.test(masterUrl)) {
      await assertPublicHttpUrl(masterUrl);
      baseSrc = masterUrl;
    } else {
      await download(masterUrl, basePath);
    }
    // baseSrc is the REMOTE playlist url on the HLS branch and a local file
    // otherwise — pass the flag only when it is actually remote.
    const probe = await ffprobe(baseSrc, baseSrc !== basePath);
    if (!probe.hasVideo) throw new Error("master has no video stream");
    baseDur = probe.durationSec;
    baseHasAudio = probe.hasAudio;
  }
  let takeDur = 0;
  let takeHasAudio = false;
  if (overlayTake) {
    await download(takeUrl!, takePath);
    const probe = await ffprobe(takePath);
    if (!probe.hasVideo) throw new Error("take has no video stream");
    takeDur = probe.durationSec;
    takeHasAudio = probe.hasAudio;
  }

  // Effective trim window against the real base duration; when ffprobe
  // can't determine one (live HLS, some webm) trust the payload's window.
  const trimStart = baseIsVideo
    ? baseDur > 0
      ? Math.min(startSec, Math.max(0, baseDur - 0.5))
      : startSec
    : 0;
  const trimEnd = baseIsVideo ? Math.min(endSec, baseDur || endSec) : endSec;
  // Studio clips top out around 2 minutes; 15min is a hard ceiling against
  // crafted payloads, not a product limit.
  const outLen = Math.min(
    900,
    baseIsVideo
      ? Math.max(0.5, (trimEnd - trimStart) / speed)
      : Math.max(1, takeDur || reaction?.recordedSec || 5)
  );

  // ── quote-card text for video-less bases without an image ─────────
  let quote: QuoteCard | null = null;
  if (!baseIsVideo && !clip.thumbnailUrl) {
    let text: string | null = null;
    let author: string | null = null;
    if (reaction?.sourceClipId) {
      // Post reactions carry the post id — the body is the card text.
      const post = await prisma.post
        .findUnique({
          where: { id: reaction.sourceClipId },
          select: { body: true, author: { select: { username: true } } },
        })
        .catch(() => null);
      text = post?.body?.trim() || null;
      author = post?.author.username ?? null;
    }
    quote = { text: (text ?? clip.title).slice(0, 240), author };
  }

  // ── inputs ─────────────────────────────────────────────────────────
  const inputs: string[] = [];
  if (baseIsVideo) {
    inputs.push("-i", baseSrc);
  } else if (clip.thumbnailUrl) {
    const imgPath = join(dir, "baseimg.bin");
    await download(clip.thumbnailUrl, imgPath);
    inputs.push("-loop", "1", "-t", outLen.toFixed(2), "-r", "30", "-i", imgPath);
  } else {
    // Quote-card canvas — the studio's dark radial base, approximated flat.
    inputs.push(
      "-f", "lavfi",
      "-t", outLen.toFixed(2),
      "-i", `color=c=0x121216:s=${OUT_W}x${OUT_H}:r=30`
    );
  }
  let inputIdx = 1;
  const takeIdx = overlayTake ? inputIdx++ : -1;
  if (overlayTake) inputs.push("-i", takePath);

  // Every text element rides one transparent PNG (the watermark means
  // there is always at least one).
  const overlayPngPath = join(dir, "text-overlay.png");
  const textOk = await renderTextOverlay(payload, quote, overlayPngPath);
  const textIdx = textOk ? inputIdx++ : -1;
  if (textOk) inputs.push("-i", overlayPngPath);
  else skipped.push("text layers/watermark (overlay raster failed)");

  // ── video graph ────────────────────────────────────────────────────
  const chains: string[] = [];
  const baseOps: string[] = [];
  if (baseIsVideo) {
    baseOps.push(
      `trim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`,
      "setpts=(PTS-STARTPTS)/" + speed
    );
  }
  // object-cover to the output frame (matches the studio canvas).
  baseOps.push(
    `scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=increase`,
    `crop=${OUT_W}:${OUT_H}`,
    "format=yuv420p"
  );
  baseOps.push(...videoFilterChain(payload.videoFilter));
  chains.push(`[0:v]${baseOps.join(",")}[base]`);
  let last = "base";

  // Reaction take overlay.
  if (overlayTake && reaction) {
    const scale = clamp(Number(reaction.camPlacement?.scale) || 1, 0.4, 2.2);
    const layout = reaction.layout ?? "bubble";
    let w: number;
    let h: number;
    const takeOps: string[] = ["setpts=PTS-STARTPTS"];
    if (layout === "bubble") {
      w = h = Math.round(240 * scale);
      takeOps.push(
        // square center-crop → scale → circular alpha mask
        "crop='min(iw,ih)':'min(iw,ih)'",
        `scale=${w}:${h}`,
        "format=rgba",
        `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),W/2),255,0)'`
      );
    } else if (layout === "card") {
      w = Math.round(400 * scale);
      h = Math.round((w * 9) / 16);
      takeOps.push(
        `scale=${w}:${h}:force_original_aspect_ratio=increase`,
        `crop=${w}:${h}`
      );
    } else {
      // green: large oval-masked cutout, the worker's real chroma stand-in.
      w = Math.round(560 * scale);
      h = Math.round(560 * scale);
      takeOps.push(
        "crop='min(iw,ih)':'min(iw,ih)'",
        `scale=${w}:${h}`,
        "format=rgba",
        `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(pow((X-W/2)/(W*0.48),2)+pow((Y-H/2)/(H*0.5),2),1),255,0)'`
      );
    }
    const xPct = clamp(Number(reaction.camPlacement?.xPct) || 78, 2, 98);
    const yPct = clamp(Number(reaction.camPlacement?.yPct) || 72, 2, 98);
    const x = Math.round(clamp((OUT_W * xPct) / 100 - w / 2, 0, OUT_W - w));
    const y = Math.round(clamp((OUT_H * yPct) / 100 - h / 2, 0, OUT_H - h));
    chains.push(`[${takeIdx}:v]${takeOps.join(",")}[take]`);
    chains.push(`[${last}][take]overlay=${x}:${y}:eof_action=pass[ovl]`);
    last = "ovl";
  }

  // Text overlay PNG on top (single still frame; overlay repeats it).
  if (textIdx >= 0) {
    chains.push(`[${last}][${textIdx}:v]overlay=0:0[vout]`);
    last = "vout";
  }

  // Layers the payload carries that this renderer does not draw yet.
  skipped.push(`auto captions (${payload.captionMode ?? "default"})`);
  if (Array.isArray(payload.stickers) && payload.stickers.length) {
    skipped.push(`${payload.stickers.length} sticker(s)`);
  }
  if (payload.musicTrackId) skipped.push("background music (library is label-only)");
  if (payload.showSoundwave || payload.showHostCenter) {
    skipped.push("audio visuals (soundwave/host PFP)");
  }

  // ── audio graph ────────────────────────────────────────────────────
  // Takes are recorded without audio (getUserMedia audio:false); the only
  // real source audio is the base video's track.
  const wantAudio =
    !payload.muted && (payload.volume?.original ?? 100) > 0 && baseHasAudio;
  if (wantAudio) {
    const aOps = [
      `atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`,
      "asetpts=PTS-STARTPTS",
      ...atempoChain(speed),
      `volume=${clamp((payload.volume?.original ?? 100) / 100, 0, 1).toFixed(3)}`,
      ...audioEffectChain(payload.audioEffect),
    ];
    chains.push(`[0:a]${aOps.join(",")}[aout]`);
  }
  if (takeHasAudio) skipped.push("take audio (mic capture is video-only today)");

  // ── run ffmpeg ─────────────────────────────────────────────────────
  const outPath = join(dir, "render.mp4");
  const ffArgs = [
    "-y",
    // Same reasoning as the ffprobe call: when baseSrc is a remote HLS
    // playlist, ffmpeg resolves its segments and #EXT-X-KEY URIs itself, and
    // the URL guard cannot see those requests. Must precede the input it
    // applies to. See REMOTE_PROTOCOL_WHITELIST for what this does and does
    // not close.
    ...(baseIsVideo && baseSrc !== basePath
      ? ["-protocol_whitelist", REMOTE_PROTOCOL_WHITELIST]
      : []),
    ...inputs,
    "-filter_complex", chains.join(";"),
    "-map", `[${last}]`,
    ...(wantAudio ? ["-map", "[aout]"] : ["-an"]),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "21",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    ...(wantAudio ? ["-c:a", "aac", "-b:a", "128k"] : []),
    "-t", (outLen + 0.5).toFixed(2),
    outPath,
  ];
  await execFileAsync("ffmpeg", ffArgs, {
    timeout: FFMPEG_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
  });

  const outProbe = await ffprobe(outPath);
  if (!outProbe.hasVideo || outProbe.durationSec < 0.4) {
    throw new Error(
      `render sanity check failed (video=${outProbe.hasVideo}, dur=${outProbe.durationSec.toFixed(2)}s)`
    );
  }

  // Thumbnail from the rendered composite.
  const thumbPath = join(dir, "thumb.jpg");
  let thumbBuf: Buffer | null = null;
  try {
    await execFileAsync(
      "ffmpeg",
      ["-y", "-ss", Math.min(0.5, outProbe.durationSec / 2).toFixed(2), "-i", outPath, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", thumbPath],
      { timeout: 60_000 }
    );
    thumbBuf = await readFile(thumbPath);
  } catch (e) {
    console.warn(`${TAG} thumbnail failed for ${clip.id}: ${(e as Error).message.split("\n")[0]}`);
  }

  // ── upload ─────────────────────────────────────────────────────────
  const { uploadFileToS3 } = await s3lib();
  const videoBuf = await readFile(outPath);
  const uploaded = await uploadFileToS3(
    new File([videoBuf], `${clip.id}.mp4`, { type: "video/mp4" }),
    {
      prefix: `clip-renders/${clip.authorId}`,
      maxBytes: RENDER_MAX_BYTES,
      mimeStartsWith: "video/",
    }
  );
  let thumbUrl: string | null = null;
  if (thumbBuf) {
    try {
      const t = await uploadFileToS3(
        new File([thumbBuf], `${clip.id}.jpg`, { type: "image/jpeg" }),
        { prefix: `clip-renders/${clip.authorId}`, mimeStartsWith: "image/" }
      );
      thumbUrl = t.publicUrl;
    } catch (e) {
      console.warn(`${TAG} thumb upload failed for ${clip.id}: ${(e as Error).message.split("\n")[0]}`);
    }
  }

  return {
    videoUrl: uploaded.publicUrl,
    thumbnailUrl: thumbUrl,
    durationSec: Math.round(outProbe.durationSec),
    skipped,
    masterUrl,
  };
}

/* ── lifecycle ───────────────────────────────────────────────────── */

async function processClip(clip: ClipRow): Promise<boolean> {
  // Atomic claim so parallel workers never double-render.
  const claim = await prisma.clip.updateMany({
    where: { id: clip.id, renderStatus: clip.renderStatus },
    data: { renderStatus: "RENDERING", renderError: null },
  });
  if (!claim.count) {
    console.log(`${TAG} SKIP ${clip.id} — claimed by another worker`);
    return false;
  }

  const dir = await mkdtemp(join(tmpdir(), `encode-${clip.id.slice(0, 8)}-`));
  try {
    const result = await renderClip(clip, dir);
    const payload = clip.editPayload as unknown as Record<string, unknown>;
    // ONE transaction: the clip row AND its backing timeline post. The post
    // was created with the raw master as its media (api/clips route), and
    // the feed, /video and every quote/repost render post.media[].url — so
    // updating the Clip alone left followers watching the unedited master
    // forever while the clips reel showed the edit. Only the media row that
    // still points at the pre-render source is repointed, so a post whose
    // media was changed some other way is left alone.
    const [, postMedia] = await prisma.$transaction([
      prisma.clip.update({
        where: { id: clip.id },
        data: {
          videoUrl: result.videoUrl,
          ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
          durationSec: result.durationSec,
          renderStatus: "READY",
          renderedAt: new Date(),
          renderError: null,
          // Render report + original master, kept inside the payload so the
          // job can always be re-rendered at higher fidelity later.
          editPayload: {
            ...payload,
            _render: {
              masterUrl: result.masterUrl,
              renderedAt: new Date().toISOString(),
              skipped: result.skipped,
              renderer: "encode-clips/ffmpeg",
            },
          } as Prisma.InputJsonValue,
        },
      }),
      prisma.postMedia.updateMany({
        // A clip without a backing post (pre-rollout row) matches nothing.
        where: { postId: clip.postId ?? "", kind: "video", url: clip.videoUrl },
        data: {
          url: result.videoUrl,
          ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
          durationSec: result.durationSec,
        },
      }),
    ]);
    if (postMedia.count === 0) {
      console.log(
        `${TAG} note ${clip.id} — no backing post media still on the master; post left as is`
      );
    }
    console.log(
      `${TAG} READY ${clip.id} — ${result.durationSec}s → ${result.videoUrl}` +
        (result.skipped.length ? ` (skipped: ${result.skipped.join(", ")})` : "")
    );
    return true;
  } catch (e) {
    const msg = (e as Error).message?.split("\n").slice(0, 3).join(" ") ?? String(e);
    await prisma.clip
      .updateMany({
        where: { id: clip.id, renderStatus: "RENDERING" },
        data: { renderStatus: "FAILED", renderError: msg.slice(0, 500) },
      })
      .catch(() => {});
    console.error(`${TAG} FAILED ${clip.id} — ${msg}`);
    return false;
  } finally {
    if (keepTemp) console.log(`${TAG} temp kept: ${dir}`);
    else await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const STALE_RENDERING_MS = 30 * 60_000;

async function tick(): Promise<void> {
  if (!clipIdArg) {
    // A worker killed mid-render leaves rows stuck RENDERING — requeue
    // anything that hasn't been touched in 30 minutes.
    const stale = await prisma.clip.updateMany({
      where: {
        renderStatus: "RENDERING",
        updatedAt: { lt: new Date(Date.now() - STALE_RENDERING_MS) },
      },
      data: { renderStatus: "PENDING" },
    });
    if (stale.count) {
      console.log(`${TAG} requeued ${stale.count} stale RENDERING clip(s)`);
    }
  }

  const clips = clipIdArg
    ? await prisma.clip.findMany({ where: { id: clipIdArg } })
    : await prisma.clip.findMany({
        where: {
          renderStatus: requeueFailed ? { in: ["PENDING", "FAILED"] } : "PENDING",
        },
        orderBy: { createdAt: "asc" },
        take: limit,
      });

  if (!clips.length) {
    if (!watch) {
      console.log(
        clipIdArg
          ? `${TAG} clip ${clipIdArg} not found.`
          : `${TAG} nothing to render (no ${requeueFailed ? "PENDING/FAILED" : "PENDING"} clips).`
      );
    }
    return;
  }
  if (clipIdArg && !clips[0].editPayload) {
    console.log(`${TAG} ${clipIdArg} has no editPayload — nothing to render.`);
    return;
  }

  let ok = 0;
  for (const clip of clips) {
    if (await processClip(clip)) ok++;
  }
  console.log(`${TAG} done: ${ok}/${clips.length} rendered.`);
}

async function main() {
  // Tool + env gates — fail fast with actionable messages.
  try {
    await execFileAsync("ffmpeg", ["-version"], { timeout: 10_000 });
    await execFileAsync("ffprobe", ["-version"], { timeout: 10_000 });
  } catch {
    console.error(`${TAG} ffmpeg/ffprobe not found on PATH — install ffmpeg first.`);
    await prisma.$disconnect();
    process.exit(1);
  }
  const env = (await s3lib()).checkS3Env();
  if (!env.ok) {
    console.error(`${TAG} S3 env vars missing: ${env.missing.join(", ")}.`);
    await prisma.$disconnect();
    process.exit(1);
  }

  if (watch) {
    console.log(`${TAG} watching for PENDING clips every ${WATCH_INTERVAL_MS / 1000}s…`);
    // Renders run for minutes while the interval fires every 15s — skip
    // ticks while one is still in flight so ffmpeg processes never pile up.
    let ticking = false;
    const guardedTick = async () => {
      if (ticking) return;
      ticking = true;
      try {
        await tick();
      } catch (e) {
        console.error(`${TAG} tick failed:`, e);
      } finally {
        ticking = false;
      }
    };
    await guardedTick();
    setInterval(() => void guardedTick(), WATCH_INTERVAL_MS);
    // Never resolve — keep the process alive until killed.
    await new Promise(() => {});
  }

  await tick();
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(`${TAG} failed:`, e);
  await prisma.$disconnect();
  process.exit(1);
});
