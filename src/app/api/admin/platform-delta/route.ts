// Founder-managed platform Δ badges — a Δ granted to a @handle with no
// Organization and no payment. See src/lib/platformDelta.ts for why this is
// its own table rather than OrgWhitelistEntry.
//
// GET  → the whole admin state: both slots' badges + every grant.
// POST → grant a slot's Δ to a @handle (idempotent).
//
// The admin UI does NOT need a user-search endpoint of its own: call the
// existing admin-gated GET /api/admin/users/search?q=<handle>, which returns
// up to 25 matches (id, username, displayName, avatarUrl, email, …) and,
// unlike /api/users/search, does not exclude the caller — the founder can
// grant a Δ to themselves.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import {
  PlatformDeltaError,
  getPlatformDeltaState,
  grantPlatformDelta,
} from "@/lib/platformDelta";

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Never throws on a missing table — degrades to provisioned: false so the
  // page renders both slots as empty sections.
  const state = await getPlatformDeltaState();
  return NextResponse.json(state);
}

const PostSchema = z.object({
  slot: z.enum(["PLATFORM_SIGMA", "SECOND_COMPANY"]),
  username: z.string().min(1).max(40),
});

export async function POST(req: Request) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof PostSchema>;
  try {
    parsed = PostSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { slot, username } = parsed;
  if (!username.replace(/^@/, "").trim()) {
    return NextResponse.json({ error: "USERNAME_REQUIRED" }, { status: 400 });
  }

  try {
    const grant = await grantPlatformDelta({
      slot,
      username,
      grantedById: admin.id,
    });
    return NextResponse.json({ grant });
  } catch (err) {
    if (err instanceof PlatformDeltaError) {
      if (err.code === "USER_NOT_FOUND") {
        return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
      }
      if (err.code === "ALREADY_GRANTED") {
        return NextResponse.json({ error: "ALREADY_GRANTED" }, { status: 409 });
      }
      // The migration is still awaiting founder approval.
      return NextResponse.json({ error: "NOT_PROVISIONED" }, { status: 503 });
    }
    throw err;
  }
}
