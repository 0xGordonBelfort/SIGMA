import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { OrgDashboard } from "./OrgDashboard";

export const dynamic = "force-dynamic";

export default async function OrgDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const org = await prisma.organization.findUnique({
    where: { slug },
    include: {
      members: {
        where: { status: "ACTIVE" },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
        orderBy: { addedAt: "desc" },
      },
    },
  });
  if (!org) notFound();
  if (org.ownerId !== me.id) notFound();

  return (
    <OrgDashboard
      org={{
        id: org.id,
        slug: org.slug,
        name: org.name,
        description: org.description,
        badgeUrl: org.badgeUrl,
        status: org.status,
        currentPeriodEnd: org.currentPeriodEnd?.toISOString() ?? null,
        hasStripe: !!org.stripeSubscriptionId,
      }}
      initialMembers={org.members.map((m) => ({
        id: m.id,
        addedAt: m.addedAt.toISOString(),
        user: m.user,
      }))}
    />
  );
}
