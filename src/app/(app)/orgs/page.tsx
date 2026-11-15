import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { BadgeIcon } from "@/components/org/BadgeIcon";
import { OrgsPriceTagline } from "@/components/org/OrgsPriceTagline";
import { Plus, Building2 } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function OrgsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const [owned, memberships] = await Promise.all([
    prisma.organization.findMany({
      where: { ownerId: user.id },
      // ACTIVE members only — removed rows are soft-deleted and must not
      // inflate the "N members" figure (billing counts ACTIVE only).
      include: {
        _count: { select: { members: { where: { status: "ACTIVE" } } } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.organizationMember.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      include: { organization: true },
    }),
  ]);

  const memberOrgs = memberships.map((m) => m.organization);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-2xl font-bold">Organizations</h1>
        <Link
          href="/orgs/new"
          className="bg-white text-black px-4 h-10 inline-flex items-center rounded-full font-semibold text-sm gap-1.5 hover:bg-ink-200 transition"
        >
          <Plus size={14} /> New
        </Link>
      </div>
      <OrgsPriceTagline />


      <h2 className="text-sm font-bold text-ink-300 mb-2">You own</h2>
      {owned.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 mb-8">
          You don't own any organizations yet. Create one and your team will
          show your custom badge.
        </Card>
      ) : (
        <div className="space-y-2 mb-8">
          {owned.map((o) => (
            <Link key={o.id} href={`/orgs/${o.slug}/dashboard`}>
              <Card className="p-4 flex items-center justify-between hover:bg-ink-700/40 transition">
                <div className="flex items-center gap-3">
                  {o.badgeUrl ? (
                    <BadgeIcon
                      badge={{ orgSlug: o.slug, orgName: o.name, badgeUrl: o.badgeUrl }}
                      size={32}
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-md bg-ink-700 flex items-center justify-center">
                      <Building2 size={16} className="text-ink-300" />
                    </div>
                  )}
                  <div>
                    <div className="font-semibold">{o.name}</div>
                    <div className="text-xs text-ink-400">
                      {o._count.members} member{o._count.members !== 1 ? "s" : ""} ·{" "}
                      {o.status === "ACTIVE" ? (
                        <span className="text-green-400">Active</span>
                      ) : (
                        <span className="text-yellow-400">{o.status}</span>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {memberOrgs.length > 0 && (
        <>
          <h2 className="text-sm font-bold text-ink-300 mb-2">You're a member of</h2>
          <div className="space-y-2">
            {memberOrgs.map((o) => (
              <Card key={o.id} className="p-4 flex items-center gap-3">
                {o.badgeUrl ? (
                  <BadgeIcon
                    badge={{ orgSlug: o.slug, orgName: o.name, badgeUrl: o.badgeUrl }}
                    size={32}
                  />
                ) : (
                  <div className="w-8 h-8 rounded-md bg-ink-700 flex items-center justify-center">
                    <Building2 size={16} className="text-ink-300" />
                  </div>
                )}
                <div>
                  <div className="font-semibold">{o.name}</div>
                  <div className="text-xs text-ink-400">{o.slug}</div>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
