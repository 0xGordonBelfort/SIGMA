// Small square badge displayed next to a username.
// Renders a single badge with org name as tooltip.
import Image from "next/image";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";

export type BadgeKind = "ORG" | "FOUNDER" | "DELTA" | "GREEN_MATRIX";

/** Δ team-seat glyph — a clean triangle outline in amber, marking a paid
 *  $9/seat member of an organization. Inline SVG (lucide-style 24×24 grid,
 *  stroke currentColor) so it sits on the same baseline/size grid as
 *  VerifiedCheck and the org image tiles in BadgeRow.
 *
 *  Exported: the BadgesModal storefront renders THIS component for its
 *  Team Delta preview so what buyers see is pixel-for-pixel the mark
 *  members get in feeds. This is the single canonical Δ — never fork a
 *  local copy (a diverged green preview vs the shipped amber badge is
 *  exactly the bug that rule exists to prevent). */
export function DeltaGlyph({ size, title }: { size: number; title: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="inline-block align-middle text-amber-300 shrink-0"
      aria-hidden="false"
      role="img"
    >
      <title>{title}</title>
      {/* Height-matched to VerifiedCheck. Both glyphs share a 24x24 viewBox
          and the same width/height, but the DRAWN extents differed: the
          scalloped shield spans ~1.5-22.5 (21 units) while this triangle
          spanned y 3.5-20.5 — 17 units, or 19.5 once the 2.5 stroke is
          added (±1.25 per edge). That 1.5-unit shortfall is why the Δ and
          the check didn't sit in unison on the same row.
          Now y 2.75-21.25 => stroked 1.5-22.5, exactly the shield's extent.
          X is scaled by the same factor about the centre so the triangle
          keeps its proportions. */}
      <path d="M12 2.75 21.75 21.25 H2.25 Z" />
    </svg>
  );
}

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
  // Matrix subscriber ($18/mo personal sub) — the hollow matrix-green seal,
  // same silhouette family as the nav's org checkmark but stroke-only so it
  // reads distinctly "green tier" next to the solid gold VerifiedCheck.
  if (badge.kind === "GREEN_MATRIX") {
    return (
      <span
        title="Matrix subscriber"
        className="inline-flex items-center align-middle text-green-400 shrink-0"
      >
        <HollowCheckSeal size={size} strokeWidth={2.5} />
      </span>
    );
  }
  // Δ team seat ($9/seat member of an ACTIVE org) — amber triangle outline,
  // composed exactly like the goldCheck+image pair below: glyph first, then
  // the org's custom image tile (retained for members) when one exists.
  if (badge.kind === "DELTA") {
    const deltaTitle = `${badge.orgName} team`;
    if (!badge.badgeUrl) return <DeltaGlyph size={size} title={deltaTitle} />;
    return (
      <span className="inline-flex items-center gap-0.5 align-middle">
        <DeltaGlyph size={size} title={deltaTitle} />
        <span
          title={badge.orgName}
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
  // Canonical order + dedupe, applied HERE because BadgeRow is the single
  // render path for badges app-wide (per the badge contract), so fixing it
  // once fixes every surface.
  //
  // Was: raw array order from getBadgesForUsers — FOUNDER, ORG, DELTA. For a
  // founder who owns the org and holds a seat that painted
  // "Δ · gold · Δ": the founder's custom image (a Δ), then the gold check,
  // then the team Δ. Two deltas, and a delta BEFORE the gold check.
  //
  // Rule: the gold check always leads, then exactly one Δ, then anything
  // else. At most one of each.
  const ordered = (() => {
    const gold = badges.filter((b) => b.goldCheck);
    const deltas = badges.filter((b) => !b.goldCheck && b.kind === "DELTA");
    const rest = badges.filter((b) => !b.goldCheck && b.kind !== "DELTA");
    return [
      ...(gold.length ? [gold[0]] : []),
      ...(deltas.length ? [deltas[0]] : []),
      ...rest,
    ];
  })();

  const shown = ordered.slice(0, max);
  if (shown.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 align-middle ml-1">
      {shown.map((b) => (
        <BadgeIcon key={`${b.kind ?? "ORG"}:${b.orgSlug}`} badge={b} size={size} />
      ))}
    </span>
  );
}
