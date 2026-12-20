// /api/csp-report — where browsers send Content-Security-Policy violations.
//
// next.config.ts names this route twice: `report-uri /api/csp-report` (the
// legacy form, body `application/csp-report`) and `report-to csp` with a
// `Reporting-Endpoints: csp="/api/csp-report"` header (the Reporting API,
// body `application/reports+json`, an ARRAY of reports). Both land here.
//
// LOGS ONLY. No DB table (no migrations): one console line per violation,
// read through `vercel logs`. Each line carries only the directive, the
// blocked resource's ORIGIN and the page's PATH — never a query string or a
// full blocked URL, because RPC URLs carry API keys in their path/query and a
// page URL can carry tokens. No sample, no script body, no user agent.
//
// Anyone can POST here (that is how report endpoints work), so the body is
// size-capped before it is parsed and each address is rate-limited per
// instance (see src/lib/rateLimit.ts for the per-instance caveat). Every
// answer is 204: a reporter learns nothing, and a refusal is not an error
// worth a browser retry.

import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The largest body read, in bytes. A real report is well under 2 KB; a
 *  Reporting API batch of a few is under 8 KB. */
const MAX_BODY_BYTES = 16 * 1024;
/** The most reports logged from one batch. */
const MAX_REPORTS = 10;

const noContent = () => new NextResponse(null, { status: 204 });

/** Reads at most `limit` bytes; null when the body is larger. */
async function readCapped(req: NextRequest, limit: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    buf.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/** A short, safe label for a blocked resource: its origin, or a CSP keyword
 *  ("inline", "eval", "data", "blob"), never a path or query. */
function originOnly(v: unknown): string {
  if (typeof v !== "string" || v === "") return "-";
  try {
    const u = new URL(v);
    if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "ws:" || u.protocol === "wss:") {
      return u.origin;
    }
    return u.protocol.replace(/:$/, "");
  } catch {
    return v.replace(/[^a-z0-9-]/gi, "").slice(0, 24) || "-";
  }
}

/** A page's path only: no origin, no query, no fragment. */
function pathOnly(v: unknown): string {
  if (typeof v !== "string" || v === "") return "-";
  try {
    return new URL(v).pathname.slice(0, 200);
  } catch {
    return "-";
  }
}

/** A CSP token (a directive or disposition name): letters, digits and
 *  hyphens only, so a forged value cannot add `key=value` fields to the line. */
function token(v: unknown, max = 60): string {
  return typeof v === "string" ? v.replace(/[^a-z0-9-]/gi, "").slice(0, max) || "-" : "-";
}

type Fields = Record<string, unknown>;

/** Normalises both shapes to the fields logged. */
function toLine(r: Fields, kebab: boolean): string {
  const g = (camel: string, k: string) => (kebab ? r[k] : r[camel]);
  const directive = g("effectiveDirective", "effective-directive") ?? g("violatedDirective", "violated-directive");
  return [
    "[csp-report]",
    `directive=${token(directive)}`,
    `blocked=${originOnly(g("blockedURL", "blocked-uri"))}`,
    `page=${pathOnly(g("documentURL", "document-uri"))}`,
    `disposition=${token(g("disposition", "disposition"), 12)}`,
  ].join(" ");
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`csp-report:${ip}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return noContent();

  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/csp-report" && type !== "application/reports+json" && type !== "application/json") {
    return noContent();
  }

  const text = await readCapped(req, MAX_BODY_BYTES).catch(() => null);
  if (!text) return noContent();

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return noContent();
  }

  const lines: string[] = [];
  if (Array.isArray(body)) {
    // Reporting API: [{ type: "csp-violation", body: {...camelCase} }, ...]
    for (const item of body.slice(0, MAX_REPORTS)) {
      const it = item as Fields | null;
      if (it && it.type === "csp-violation" && it.body && typeof it.body === "object") {
        lines.push(toLine(it.body as Fields, false));
      }
    }
  } else if (body && typeof body === "object") {
    // Legacy report-uri: { "csp-report": {...kebab-case} }
    const r = (body as Fields)["csp-report"];
    if (r && typeof r === "object") lines.push(toLine(r as Fields, true));
  }

  for (const line of lines) console.warn(line);
  return noContent();
}
