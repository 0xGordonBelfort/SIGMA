// POST /api/me/onboarded — the profile steps are over (finished or skipped).
//
// 1. A skipped picture or banner gets its preset (founder, 2026-12-20: "a
//    skipped picture or banner gets a preset (graphite avatar, ripple
//    banner)"): the hosted files in public/presets/, as absolute URLs on the
//    real site (PRESETS_ORIGIN, whatever server writes them: previews share
//    the live database), because every reader of avatarUrl / bannerUrl
//    expects an absolute URL (PATCH /api/me only accepts one). Only an EMPTY
//    field is filled; a picture the account already has is never replaced.
// 2. The durable flag: markOnboarded() writes app_metadata.sigma_onboarded,
//    which isOnboarded() (src/app/onboarding/onboarding-state.ts) reads, so
//    the (app) gate lets the account in from now on.
//
// Signed-in only. Idempotent: a second call fills nothing and leaves the flag
// as it is. Answers { ok: true }.
import { NextResponse } from "next/server";
import { getAuthUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { markOnboarded } from "@/lib/onboarded";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { onboardedAtFromMeta } from "@/app/onboarding/onboarding-state";
import {
  DEFAULT_AVATAR,
  DEFAULT_BANNER,
  PRESETS_ORIGIN,
  avatarPresetPath,
  bannerPresetPath,
} from "@/components/onboarding/steps/presets";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  // The flag lives on the Supabase account; the dev-only preview session has
  // a Prisma row but no account, so it cannot be marked.
  const authUser = await getAuthUser();
  if (!authUser) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  // One person finishes once; a loop of calls is a broken client, and each
  // one is an admin write to Supabase Auth.
  const gate = await rateLimit(`me:onboarded:${user.id}`, { max: 10, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const fill: { avatarUrl?: string; bannerUrl?: string } = {};
  if (!user.avatarUrl?.trim()) fill.avatarUrl = `${PRESETS_ORIGIN}${avatarPresetPath(DEFAULT_AVATAR)}`;
  if (!user.bannerUrl?.trim()) fill.bannerUrl = `${PRESETS_ORIGIN}${bannerPresetPath(DEFAULT_BANNER)}`;
  if (fill.avatarUrl || fill.bannerUrl) {
    await prisma.user.update({ where: { id: user.id }, data: fill });
  }

  if (!onboardedAtFromMeta(authUser.app_metadata)) {
    try {
      await markOnboarded(authUser.id);
    } catch (e) {
      console.error("[me/onboarded]", e instanceof Error ? e.message : e);
      return NextResponse.json({ error: "ONBOARDED_WRITE_FAILED" }, { status: 502 });
    }
  }

  return NextResponse.json({ ok: true });
}
