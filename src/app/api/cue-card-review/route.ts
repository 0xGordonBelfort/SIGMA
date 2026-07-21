// Dev-only persistence for the /cue-card-review tool. On each Approve/Reject
// the tool POSTs the variant's outcome here; we merge it into the
// machine-managed `reviewOutcomes` block of the canonical registry
// (src/lib/cuecards/reviewedCardSpecs.ts) so approvals land in the real file
// the app imports. Gated to `next dev` — hard-404 in prod (and the fs write is
// only meaningful against a working tree anyway).

import { promises as fs } from "fs";
import path from "path";
import { NextResponse } from "next/server";

const FILE = path.join(
  process.cwd(),
  "src",
  "lib",
  "cuecards",
  "reviewedCardSpecs.ts",
);

// Matches `export const reviewOutcomes: Record<string, ReviewOutcome> = <json>;`
// The value is always JSON-serialized by this route, so the non-greedy capture
// up to the first `;` is reliable (JSON objects contain no `;`).
const OUTCOMES_RE =
  /(export const reviewOutcomes: Record<string, ReviewOutcome> = )([\s\S]*?)(;)/;

const VALID_STATUSES = [
  "approved",
  "rejected",
  "pending",
  "removed",
  "needs-redesign",
] as const;
type StoredStatus = (typeof VALID_STATUSES)[number];

type StoredOutcome = {
  status: StoredStatus;
  /** Shared reviewer comment (rejected / removed / needs-redesign). */
  comment?: string;
  /** @deprecated legacy field kept for back-compat reads. */
  rejectionNote?: string;
  approvedAt?: string;
  capturedComputed?: {
    width: number;
    height: number;
    borderRadius: string;
    padding: string;
    backgroundColor: string;
    boxShadow: string;
    capturedAt: string;
  };
};

export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const id = body.id;
  const status = body.status;
  if (
    typeof id !== "string" ||
    !VALID_STATUSES.includes(status as StoredStatus)
  ) {
    return NextResponse.json(
      { error: "id (string) and valid status required" },
      { status: 400 },
    );
  }

  // Allowlist the fields we persist — never write arbitrary POST content into
  // source.
  const outcome: StoredOutcome = { status: status as StoredStatus };
  if (typeof body.comment === "string") {
    outcome.comment = body.comment;
  }
  if (typeof body.rejectionNote === "string") {
    outcome.rejectionNote = body.rejectionNote;
  }
  if (typeof body.approvedAt === "string") {
    outcome.approvedAt = body.approvedAt;
  }
  const cc = body.capturedComputed;
  if (cc && typeof cc === "object") {
    const o = cc as Record<string, unknown>;
    outcome.capturedComputed = {
      width: Number(o.width) || 0,
      height: Number(o.height) || 0,
      borderRadius: String(o.borderRadius ?? ""),
      padding: String(o.padding ?? ""),
      backgroundColor: String(o.backgroundColor ?? ""),
      boxShadow: String(o.boxShadow ?? ""),
      capturedAt: String(o.capturedAt ?? new Date().toISOString()),
    };
  }

  try {
    const src = await fs.readFile(FILE, "utf8");
    const m = src.match(OUTCOMES_RE);
    if (!m) {
      return NextResponse.json(
        { error: "reviewOutcomes markers not found in registry" },
        { status: 500 },
      );
    }

    let existing: Record<string, StoredOutcome> = {};
    try {
      existing = JSON.parse(m[2].trim());
    } catch {
      existing = {};
    }
    existing[id] = outcome;

    const serialized = JSON.stringify(existing, null, 2);
    // Function replacement so `$` in values is never interpreted.
    const next = src.replace(
      OUTCOMES_RE,
      (_full, p1: string, _p2: string, p3: string) => p1 + serialized + p3,
    );
    await fs.writeFile(FILE, next, "utf8");

    return NextResponse.json({ ok: true, id, outcomes: existing });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
