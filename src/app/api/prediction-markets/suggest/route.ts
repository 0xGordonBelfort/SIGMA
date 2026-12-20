// POST /api/prediction-markets/suggest
//
// Authenticated endpoint that creates a new PredictionMarket in the
// SUGGESTED state, linked to the calling user, and seeds its two
// binary YES/NO outcomes. Admins later moderate SUGGESTED rows to
// OPEN (or REJECTED) before they appear in the public feed.
//
// Outcome creation is bundled into the same `prisma.create` call so
// the market and its two PredictionOutcome rows land atomically —
// nothing visible halfway. Both outcomes start at 0.5 (50/50) with
// zero volume.
//
// Slug derivation is best-effort lowercase-ASCII with a 6-char
// suffix; the schema's `@unique` on `slug` is the source of truth,
// so we surface a 409 on the (vanishingly rare) collision instead of
// retrying inside the request.

import { NextResponse } from "next/server";
import { Prisma, PredictionCategory } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

const VALID_CATEGORIES: PredictionCategory[] = [
  "POLITICS",
  "CRYPTO",
  "SPORTS",
  "ENTERTAINMENT",
  "TECH",
  "CULTURE",
  "GENERAL",
];

const QUESTION_MIN = 15;
const QUESTION_MAX = 200;
const DESCRIPTION_MAX = 2000;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Each accepted POST writes a PredictionMarket plus two PredictionOutcome
  // rows straight into the admin moderation queue. SUGGESTED rows never
  // reach the public feed, so the queue itself is the DoS target — an
  // unbounded loop buries every genuine suggestion under scripted noise.
  // requireUser alone is NOT a rate limit; a real user suggests a market a
  // handful of times. Mirrors the launchpad metadata cap.
  const gate = await rateLimit(`market:suggest:${user.id}`, {
    max: 20,
    windowMs: 10 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const body = (raw ?? {}) as Record<string, unknown>;

  // ── Validation ───────────────────────────────────────────────
  const question =
    typeof body.question === "string" ? body.question.trim() : "";
  if (question.length < QUESTION_MIN || question.length > QUESTION_MAX) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: `Question must be ${QUESTION_MIN}-${QUESTION_MAX} characters.`,
      },
      { status: 400 }
    );
  }

  const description =
    typeof body.description === "string" && body.description.trim()
      ? body.description.trim()
      : null;
  if (description && description.length > DESCRIPTION_MAX) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: `Description must be at most ${DESCRIPTION_MAX} characters.`,
      },
      { status: 400 }
    );
  }

  const categoryRaw =
    typeof body.category === "string" ? body.category : "GENERAL";
  if (!VALID_CATEGORIES.includes(categoryRaw as PredictionCategory)) {
    return NextResponse.json(
      { error: "VALIDATION", message: "Invalid category." },
      { status: 400 }
    );
  }
  const category = categoryRaw as PredictionCategory;

  const closesAtRaw =
    typeof body.closesAt === "string" ? body.closesAt : null;
  const resolvesAtRaw =
    typeof body.resolvesAt === "string" ? body.resolvesAt : null;
  if (!closesAtRaw || !resolvesAtRaw) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: "closesAt and resolvesAt are required.",
      },
      { status: 400 }
    );
  }
  const closesAt = new Date(closesAtRaw);
  const resolvesAt = new Date(resolvesAtRaw);
  if (Number.isNaN(closesAt.getTime()) || Number.isNaN(resolvesAt.getTime())) {
    return NextResponse.json(
      { error: "VALIDATION", message: "Invalid date format." },
      { status: 400 }
    );
  }
  if (closesAt.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: "VALIDATION", message: "closesAt must be in the future." },
      { status: 400 }
    );
  }
  if (resolvesAt.getTime() < closesAt.getTime()) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: "resolvesAt must be at or after closesAt.",
      },
      { status: 400 }
    );
  }

  const imageUrl =
    typeof body.imageUrl === "string" && body.imageUrl.trim()
      ? body.imageUrl.trim()
      : null;

  const slug = generateSlug(question);

  // ── Create ────────────────────────────────────────────────────
  try {
    const market = await prisma.predictionMarket.create({
      data: {
        slug,
        question,
        description,
        imageUrl,
        category,
        status: "SUGGESTED",
        closesAt,
        resolvesAt,
        createdById: user.id,
        outcomes: {
          create: [
            { label: "Yes", order: 0, currentPrice: new Prisma.Decimal(0.5) },
            { label: "No", order: 1, currentPrice: new Prisma.Decimal(0.5) },
          ],
        },
      },
      select: { id: true, slug: true },
    });
    return NextResponse.json({
      ok: true,
      marketId: market.id,
      slug: market.slug,
    });
  } catch (err) {
    // Slug collision is a P2002 unique-violation. Vanishingly rare
    // given the random suffix, but surface a useful 409 if it does
    // happen so the client can retry with a fresh suffix.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      console.warn("[prediction-markets/suggest] slug collision", { slug });
      return NextResponse.json(
        {
          error: "SLUG_COLLISION",
          message: "Try submitting again — a duplicate slug was generated.",
        },
        { status: 409 }
      );
    }
    console.error(
      "[prediction-markets/suggest] create failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to save suggestion." },
      { status: 500 }
    );
  }
}

/** URL-safe slug derived from the question + a 6-char random
 *  suffix. The suffix protects against collisions without a retry
 *  loop. We deliberately don't strip stopwords ("the", "a") — the
 *  full question reads more recognizably in the URL. */
function generateSlug(question: string): string {
  const base =
    question
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "market";
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base}-${suffix}`;
}
