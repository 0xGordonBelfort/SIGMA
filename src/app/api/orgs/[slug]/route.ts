// Get + update org (owner only for PATCH)
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { stripe } from "@/lib/stripe";
import { httpUrl } from "@/lib/validation/url";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // ── EXPLICIT SELECT, NOT `include` ──
  // This is the only handler in the file without requireUser(), and
  // middleware's protectedPaths never covers /api — so it is genuinely
  // anonymous. `include` ships every scalar on the row, which meant
  // stripeCustomerId, stripeSubscriptionId, baseSubscriptionItem,
  // seatSubscriptionItem, currentPeriodEnd and referrerId were public for
  // EVERY org on the platform. Slugs are not secrets: POST /api/badges/by-handle
  // is deliberately unauthenticated and hands out orgSlug for any handle.
  //
  // The endpoint stays public on purpose — org pages are public — so the fix
  // is to return only what a public page needs, not to add an auth gate that
  // would break them. A `select` may carry relation keys, so the members and
  // _count shapes below are unchanged.
  //
  // No UI change: the org dashboard reads currentPeriodEnd/stripeSubscriptionId
  // from its OWN server-side query (orgs/[slug]/dashboard/page.tsx), behind an
  // `org.ownerId !== me.id -> notFound()` check. Nothing consumes those fields
  // from this response.
  const org = await prisma.organization.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      websiteUrl: true,
      badgeUrl: true,
      ownerId: true,
      status: true,
      createdAt: true,
      members: {
        where: { status: "ACTIVE" },
        include: {
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
        orderBy: { addedAt: "desc" },
      },
      _count: { select: { members: true } },
    },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ org });
}

const PatchSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  description: z.string().max(280).optional(),
  // http(s) only — these render as links/images for every visitor (#44).
  websiteUrl: httpUrl().nullable().optional(),
  badgeUrl: httpUrl().nullable().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { slug } = await params;
  const org = await prisma.organization.findUnique({ where: { slug } });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof PatchSchema>;
  try {
    data = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const updated = await prisma.organization.update({
    where: { id: org.id },
    data,
  });
  return NextResponse.json({ org: updated });
}

// Cancel an organization that hasn't been activated yet. Owners can wipe a
// pending org from the dashboard or the create flow if they change their
// mind. Active orgs (already paying) must use the Stripe billing portal to
// cancel — this endpoint refuses to delete them so members keep their badges
// until the period ends.
export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { slug } = await params;
  const org = await prisma.organization.findUnique({ where: { slug } });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (org.status === "ACTIVE") {
    return NextResponse.json(
      { error: "CANNOT_DELETE_ACTIVE_ORG" },
      { status: 409 }
    );
  }
  // A bound Stripe subscription that is still live (PAST_DUE dunning, or
  // any non-canceled state) would keep charging a customer whose org row
  // is gone — and its webhooks would find nothing to update. Refuse until
  // Stripe says it is over; fail closed when Stripe can't be asked.
  if (org.stripeSubscriptionId) {
    let live = true;
    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId);
      live = sub.status !== "canceled" && sub.status !== "incomplete_expired";
    } catch (err) {
      live = (err as { code?: string } | null)?.code !== "resource_missing";
    }
    if (live) {
      return NextResponse.json(
        { error: "CANNOT_DELETE_BILLED_ORG" },
        { status: 409 }
      );
    }
  }
  // Cascades on OrganizationMember etc. clear the rest.
  await prisma.organization.delete({ where: { id: org.id } });
  return NextResponse.json({ ok: true });
}
