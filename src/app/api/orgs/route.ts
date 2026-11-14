// List orgs the current user owns or belongs to + create new org
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { httpUrl } from "@/lib/validation/url";

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);
}

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [owned, member] = await Promise.all([
    prisma.organization.findMany({
      where: { ownerId: user.id },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { members: { where: { status: "ACTIVE" } } } } },
    }),
    prisma.organizationMember.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      include: {
        organization: { include: { _count: { select: { members: { where: { status: "ACTIVE" } } } } } },
      },
    }),
  ]);

  return NextResponse.json({
    owned,
    memberOf: member.map((m) => m.organization),
  });
}

const CreateSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(280).optional(),
  // http(s) only — these render as links/images for every visitor (#44).
  websiteUrl: httpUrl().optional().or(z.literal("")),
  badgeUrl: httpUrl().optional().or(z.literal("")),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof CreateSchema>;
  try {
    data = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  let slug = slugify(data.name);
  // Ensure unique slug
  let suffix = 0;
  while (await prisma.organization.findUnique({ where: { slug } })) {
    suffix += 1;
    slug = `${slugify(data.name)}-${suffix}`;
  }

  // Founders create orgs at ZERO COST. Every org used to be born
  // PENDING_PAYMENT, but badges.ts and bagwork/entitlement.ts both require
  // status ACTIVE — so a founder-created org granted no gold check, no Δ for
  // its members, and no entitlement until a payment that founders are
  // explicitly exempt from (the FOUNDER bypass in entitlement.ts). That made
  // the platform org impossible to stand up.
  //
  // isAdminUser() is the same predicate the entitlement resolver uses
  // (isAdmin flag OR FOUNDER_EMAIL), so this cannot drift from it.
  const founderOwned = isAdminUser(user);

  const org = await prisma.organization.create({
    data: {
      name: data.name,
      slug,
      description: data.description ?? null,
      websiteUrl: data.websiteUrl || null,
      badgeUrl: data.badgeUrl || null,
      ownerId: user.id,
      status: founderOwned ? "ACTIVE" : "PENDING_PAYMENT",
    },
  });

  return NextResponse.json({ org });
}
