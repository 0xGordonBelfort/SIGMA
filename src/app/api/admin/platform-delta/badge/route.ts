// Name a platform Δ slot and set its graphic (admin only).
//
// PUT → upsert on PlatformDeltaBadge.slot. Upload the image first with
// POST /api/upload/founder-badge (multipart field "file", image/*, ≤ 2 MB)
// and send back the returned publicUrl, the same two-step the founder badge
// card uses.
//
// badgeUrl semantics: omit the key to leave the stored graphic alone, send
// null (or "") to clear it back to the built-in green Σ mark.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { PlatformDeltaError, upsertPlatformDeltaBadge } from "@/lib/platformDelta";

const PutSchema = z.object({
  slot: z.enum(["PLATFORM_SIGMA", "SECOND_COMPANY"]),
  label: z.string().min(1).max(60),
  badgeUrl: z
    .union([z.string().url().max(500), z.literal("")])
    .nullable()
    .optional(),
});

export async function PUT(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof PutSchema>;
  try {
    parsed = PutSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  try {
    const badge = await upsertPlatformDeltaBadge({
      slot: parsed.slot,
      label: parsed.label,
      badgeUrl: parsed.badgeUrl,
    });
    return NextResponse.json({ badge });
  } catch (err) {
    if (err instanceof PlatformDeltaError) {
      // The migration is still awaiting founder approval.
      return NextResponse.json({ error: "NOT_PROVISIONED" }, { status: 503 });
    }
    throw err;
  }
}
