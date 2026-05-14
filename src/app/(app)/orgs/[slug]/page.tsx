// Public org page
import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeIcon } from "@/components/org/BadgeIcon";
import { Card } from "@/components/ui/Card";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { ExternalLink } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function OrgPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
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
      owner: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
  });
  if (!org) notFound();

  return (
    <div>
      <div className="flex items-start gap-4 mb-4">
        {org.badgeUrl ? (
          <BadgeIcon
            badge={{ orgSlug: org.slug, orgName: org.name, badgeUrl: org.badgeUrl }}
            size={64}
          />
        ) : (
          <div className="w-16 h-16 rounded-2xl bg-ink-700" />
        )}
        <div className="flex-1">
          <h1 className="text-2xl font-bold inline-flex items-center gap-2">
            {org.name}
            <VerifiedCheck size={20} title={`${org.name} is a verified organization`} />
          </h1>
          {org.description && (
            <p className="text-ink-300 mt-1">{org.description}</p>
          )}
          {org.websiteUrl && (
            <a
              href={org.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-ink-400 hover:text-white inline-flex items-center gap-1 mt-1"
            >
              {org.websiteUrl} <ExternalLink size={12} />
            </a>
          )}
        </div>
      </div>

      <h2 className="text-sm font-bold text-ink-300 mb-2 mt-6">
        Members ({org.members.length})
      </h2>
      <div className="space-y-1">
        {org.members.map((m) => (
          <Link key={m.id} href={`/profile/${m.user.username}`}>
            <Card className="p-3 flex items-center gap-3 hover:bg-ink-700/40 transition">
              <Avatar src={m.user.avatarUrl} alt={m.user.username} size={36} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="font-bold truncate">
                    {m.user.displayName ?? m.user.username}
                  </span>
                  {org.badgeUrl && (
                    <BadgeIcon
                      badge={{
                        orgSlug: org.slug,
                        orgName: org.name,
                        badgeUrl: org.badgeUrl,
                      }}
                      size={14}
                    />
                  )}
                </div>
                <div className="text-xs text-ink-400 truncate">
                  @{m.user.username}
                </div>
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
