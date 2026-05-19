// /api/launchpad/metadata — off-chain metadata writer for token
// launches. The client POSTs here BEFORE signing the on-chain
// create tx so the row exists in PENDING status. The indexer
// worker later flips it to LIVE when it observes the on-chain
// confirmation.
//
// Two methods:
//   • POST  — create a new pending TokenLaunch row. Requires
//             auth; rate-limited via the standard requireUser
//             gate (one row per user per second is reasonable).
//   • GET   — read a launch's metadata back. Public — anyone
//             can look up a token by mint. No auth.
//
// Validation
// ----------
// The schema's Decimal columns + the `mint` unique constraint do
// most of the work, but we layer on:
//   • Ticker regex (^[A-Z0-9]{3,6}$) — same as the form.
//   • Name length 2..32, tagline ≥4, description ≤400.
//   • Optional URL validation for socials (must parse as URL).
//
// We allow the same user to retry a failed launch with the same
// mint by upserting on the mint — but only when the existing row
// is still PENDING. If status has advanced past PENDING, we 409
// so the user can't overwrite a live launch's metadata.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import type { TokenLaunchKind } from "@prisma/client";

const TICKER_REGEX = /^[A-Z0-9]{3,6}$/;
const MINT_BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

interface MetadataPostBody {
  mint: string;
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  name: string;
  ticker: string;
  tagline: string;
  description?: string;
  imageUrl?: string;
  twitterUrl?: string;
  telegramUrl?: string;
  websiteUrl?: string;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: MetadataPostBody;
  try {
    body = (await req.json()) as MetadataPostBody;
  } catch {
    return NextResponse.json(
      { error: "BAD_JSON", message: "Request body must be JSON." },
      { status: 400 }
    );
  }

  // ── Validation ───────────────────────────────────────────
  // We validate aggressively here because every field flows
  // straight into the indexer's denormalized cache + the cue
  // card. A malformed ticker that slips through here renders
  // forever.
  const issues: string[] = [];
  if (!body.mint || !MINT_BASE58_REGEX.test(body.mint)) {
    issues.push("mint must be a valid base58 Solana address (32–44 chars)");
  }
  if (!body.mint?.endsWith("sigma")) {
    issues.push("mint must end with 'sigma' (use /api/mint/grinded)");
  }
  if (body.kind !== "FAIR_LAUNCH" && body.kind !== "PUMP_MAX") {
    issues.push("kind must be FAIR_LAUNCH or PUMP_MAX");
  }
  if (
    !body.name ||
    body.name.trim().length < 2 ||
    body.name.trim().length > 32
  ) {
    issues.push("name length must be 2..32");
  }
  if (!body.ticker || !TICKER_REGEX.test(body.ticker)) {
    issues.push("ticker must match /^[A-Z0-9]{3,6}$/");
  }
  if (!body.tagline || body.tagline.trim().length < 4) {
    issues.push("tagline must be at least 4 chars");
  }
  if (body.description && body.description.length > 400) {
    issues.push("description must be ≤400 chars");
  }
  for (const [field, url] of [
    ["twitterUrl", body.twitterUrl],
    ["telegramUrl", body.telegramUrl],
    ["websiteUrl", body.websiteUrl],
  ] as const) {
    if (url && !isValidUrl(url)) {
      issues.push(`${field} must be a valid URL`);
    }
  }
  if (issues.length > 0) {
    return NextResponse.json(
      { error: "VALIDATION_FAILED", issues },
      { status: 400 }
    );
  }

  // ── Existing-row check ──────────────────────────────────
  // We use a SELECT-then-INSERT instead of an upsert because we
  // want a different status code for "already exists past
  // PENDING" vs "first-time create".
  const existing = await prisma.tokenLaunch.findUnique({
    where: { mint: body.mint },
  });

  if (existing && existing.status !== "PENDING") {
    return NextResponse.json(
      {
        error: "LAUNCH_LIVE",
        message:
          "This mint already has a confirmed on-chain launch; metadata is frozen.",
      },
      { status: 409 }
    );
  }

  // Allow the same user to retry (overwrite a PENDING row) — useful
  // when the user closes the modal mid-signing and re-opens it. If
  // a different user owns the PENDING row, we 409 — the grinded-mint
  // pool already gates pubkey collisions but we double-check here.
  if (existing && existing.createdById && existing.createdById !== user.id) {
    return NextResponse.json(
      {
        error: "MINT_CLAIMED_BY_OTHER",
        message:
          "This mint was reserved by a different user — claim a fresh one.",
      },
      { status: 409 }
    );
  }

  try {
    const row = await prisma.tokenLaunch.upsert({
      where: { mint: body.mint },
      create: {
        mint: body.mint,
        kind: body.kind as TokenLaunchKind,
        name: body.name.trim(),
        ticker: body.ticker.toUpperCase(),
        tagline: body.tagline.trim(),
        description: body.description?.trim() || null,
        imageUrl: body.imageUrl || null,
        twitterUrl: body.twitterUrl || null,
        telegramUrl: body.telegramUrl || null,
        websiteUrl: body.websiteUrl || null,
        createdById: user.id,
        status: "PENDING",
      },
      update: {
        kind: body.kind as TokenLaunchKind,
        name: body.name.trim(),
        ticker: body.ticker.toUpperCase(),
        tagline: body.tagline.trim(),
        description: body.description?.trim() || null,
        imageUrl: body.imageUrl || null,
        twitterUrl: body.twitterUrl || null,
        telegramUrl: body.telegramUrl || null,
      },
    });
    return NextResponse.json({ ok: true, launch: serializeLaunch(row) });
  } catch (e) {
    console.error("[launchpad/metadata] write failed:", e);
    return NextResponse.json(
      { error: "WRITE_FAILED", message: (e as Error).message },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint");
  if (!mint || !MINT_BASE58_REGEX.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Pass ?mint=<base58>" },
      { status: 400 }
    );
  }
  const row = await prisma.tokenLaunch.findUnique({ where: { mint } });
  if (!row) return NextResponse.json({ launch: null });
  return NextResponse.json({ launch: serializeLaunch(row) });
}

/* ── helpers ──────────────────────────────────────────────── */

function isValidUrl(s: string): boolean {
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    return !!u.hostname;
  } catch {
    return false;
  }
}

/** Serialize a TokenLaunch row for the wire — BigInt → string so
 *  the response is valid JSON (BigInt isn't JSON-serializable). */
function serializeLaunch(
  row: Awaited<ReturnType<typeof prisma.tokenLaunch.findUnique>>
) {
  if (!row) return null;
  return {
    ...row,
    virtualSolLamports: row.virtualSolLamports.toString(),
    virtualTokenRaw: row.virtualTokenRaw.toString(),
    raisedLamports: row.raisedLamports.toString(),
    circulatingRaw: row.circulatingRaw.toString(),
    lastPriceUsd: row.lastPriceUsd?.toString() ?? null,
    volume24hUsd: row.volume24hUsd?.toString() ?? null,
    marketCapUsd: row.marketCapUsd?.toString() ?? null,
    change24hPct: row.change24hPct?.toString() ?? null,
  };
}
