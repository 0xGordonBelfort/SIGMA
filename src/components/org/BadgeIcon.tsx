// Small square badge displayed next to a username.
// Renders a single badge with org name as tooltip.
import Image from "next/image";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";

export type BadgeKind = "ORG" | "FOUNDER";

export interface UserBadge {
  kind?: BadgeKind;
  orgSlug: string;
  orgName: string;
  badgeUrl: string | null;
  /** When true, render a gold verification checkmark next to this badge. */
  goldCheck?: boolean;
}

export function BadgeIcon({
  badge,
  size = 14,
}: {
  badge: UserBadge;
  size?: number;
}) {
  if (!badge.badgeUrl) {
    // Founder / paid-org gold check (no image needed) — render the
    // verified mark on its own.
    if (badge.goldCheck) {
      return <VerifiedCheck size={size} title={badge.orgName} />;
    }
    // ORG affiliate badge with no image (e.g. mock-content data, or
    // an org that hasn't uploaded a logo yet) — render a polished
    // gradient tile with the org's first letter centered. Stays
    // recognizable next to the gold check without reading as a
    // generic blue placeholder. Real `badgeUrl` from production data
    // wins the other branch automatically.
    const letter = (badge.orgName || badge.orgSlug || "?")
      .slice(0, 1)
      .toUpperCase();
    return (
      <span
        title={badge.orgName}
        className="inline-flex items-center justify-center align-middle text-white font-extrabold overflow-hidden ring-1 ring-white/15"
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(2, size * 0.2),
          fontSize: Math.max(8, Math.round(size * 0.62)),
          lineHeight: 1,
          backgroundImage:
            "linear-gradient(135deg, #1d4ed8 0%, #3b82f6 50%, #1e40af 100%)",
          textShadow: "0 1px 2px rgba(0,0,0,0.5)",
        }}
      >
        {letter}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      {badge.goldCheck && <VerifiedCheck size={size} title={badge.orgName} />}
      <span
        title={badge.orgName}
        // Subtle ring so the badge tile reads as a real chip even
        // before its image finishes loading (instead of looking like
        // a gray hole). overflow-hidden keeps the rounded corners
        // clean over the inner Image.
        className="inline-flex items-center justify-center align-middle bg-ink-800 overflow-hidden ring-1 ring-white/10 shrink-0"
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(2, size * 0.2),
        }}
      >
        <Image
          src={badge.badgeUrl}
          alt={badge.orgName}
          width={size}
          height={size}
          className="object-cover w-full h-full"
        />
      </span>
    </span>
  );
}

export function BadgeRow({
  badges,
  size = 14,
  max = 3,
}: {
  badges: UserBadge[];
  size?: number;
  max?: number;
}) {
  const shown = badges.slice(0, max);
  if (shown.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 align-middle ml-1">
      {shown.map((b) => (
        <BadgeIcon key={`${b.kind ?? "ORG"}:${b.orgSlug}`} badge={b} size={size} />
      ))}
    </span>
  );
}
