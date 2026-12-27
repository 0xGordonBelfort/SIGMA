// Small square badge displayed next to a username.
// Renders a single badge with org name as tooltip.
import Image from "next/image";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";

export type BadgeKind =
  | "ORG"
  | "FOUNDER"
  | "DELTA"
  | "GREEN_MATRIX"
  /** MAXX AI's black check (founder, 2026-12-25). Nothing on the server gives it
   *  yet; the phone's live room wears it (liveroom/phone/marks.ts). */
  | "MAXX_AI"
  /** Founder-granted Δ for a fixed platform slot (Sigma itself / the second
   *  company). Δ FAMILY for ordering + capping purposes, but its own kind so
   *  it can render the platform mark instead of the amber paid-seat triangle. */
  | "PLATFORM_DELTA";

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
/** Slugs treated as the first-party platform org. Their badge renders the
 *  Sigma mark instead of a generated letter tile. `_founder` is the
 *  synthetic founder entry emitted when no ACTIVE org exists. */
const PLATFORM_ORG_SLUGS = new Set(["sigma", "_founder"]);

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
          Height-matched to the shield (stroked 1.5-22.5), then scaled to
          0.9 about the centre (12,12) — the exact-match version read ~10%
          too tall next to the check, because the triangle's flat base and
          apex fill their bounding box far more completely than the shield's
          rounded scallops do. Same factor on both axes, so proportions are
          unchanged:
            y 2.75->3.68, 21.25->20.33   x 2.25->3.23, 21.75->20.78 */}
      <path d="M12 3.68 20.78 20.33 H3.23 Z" />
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

/** X's proportions (founder 2026-10-06): the CHECK marks — the gold shield
 *  and the matrix seal — are the full `size`, which call sites set to one em
 *  of the name they sit beside (the glyphs carry their own padding, so their
 *  drawn mass lands on the text's cap height). Everything that renders as a
 *  TILE — the Δ family and org art — is a rounded square a notch smaller, so
 *  a square never out-weighs the check next to it. */
const TILE_RATIO = 0.86;
const tileSize = (size: number) => Math.round(size * TILE_RATIO);
/** Corner radius for those tiles: square-rounded, never a circle. */
// 0.17, was 0.26 (founder 2026-10-08 corner pass — see tailwind.config.ts).
const tileRadius = (px: number) => Math.max(2, Math.round(px * 0.17));

export function BadgeIcon({
  badge,
  size = 14,
}: {
  badge: UserBadge;
  size?: number;
}) {
  const tile = tileSize(size);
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
  if (badge.kind === "MAXX_AI") return <BlackCheck size={size} title={badge.orgName} />;
  // Δ team seat ($9/seat member of an ACTIVE org) — amber triangle outline,
  // composed exactly like the goldCheck+image pair below: glyph first, then
  // the org's custom image tile (retained for members) when one exists.
  if (badge.kind === "DELTA") {
    const deltaTitle = `${badge.orgName} team`;
    // The Δ sits IN a small rounded square (founder 2026-10-06) rather than
    // floating as a bare triangle: beside a check, a frameless glyph reads
    // as a different class of mark. The triangle inside keeps the extents
    // DeltaGlyph's own note tuned, so the two still agree.
    const deltaTile = (
      <span
        title={deltaTitle}
        className="inline-flex items-center justify-center align-middle bg-ink-800 ring-1 ring-white/10 shrink-0"
        style={{ width: tile, height: tile, borderRadius: tileRadius(tile) }}
      >
        <DeltaGlyph size={Math.round(tile * 0.82)} title={deltaTitle} />
      </span>
    );
    if (!badge.badgeUrl) return deltaTile;
    return (
      <span className="inline-flex items-center gap-0.5 align-middle">
        {deltaTile}
        <span
          title={badge.orgName}
          className="inline-flex items-center justify-center align-middle bg-ink-800 overflow-hidden ring-1 ring-white/10 shrink-0"
          style={{
            width: tile,
            height: tile,
            borderRadius: tileRadius(tile),
          }}
        >
          <Image
            src={badge.badgeUrl}
            alt={badge.orgName}
            width={tile}
            height={tile}
            className="object-cover w-full h-full"
          />
        </span>
      </span>
    );
  }
  // Platform Δ (founder-granted slot) — deliberately NOT the amber DeltaGlyph:
  // that triangle means "paid $9 team seat", and reusing it would make a
  // granted platform mark indistinguishable from a billed one. With no art
  // uploaded for the slot it renders the GREEN Σ marker (never the gold
  // variant — gold is the boosted-DEX meaning, and gold-check semantics are
  // owner-only); once the slot has art it renders that art in exactly the same
  // tile the Δ branch above uses, so the two sit on one size grid.
  if (badge.kind === "PLATFORM_DELTA") {
    if (!badge.badgeUrl) {
      // SigmaBadge already ships its own single ring + shrink-0 + inline-flex
      // alignment — never wrap it in another bordered box (see its docstring).
      return <SigmaBadge size={tile} title={badge.orgName} />;
    }
    return (
      <span
        title={badge.orgName}
        className="inline-flex items-center justify-center align-middle bg-ink-800 overflow-hidden ring-1 ring-white/10 shrink-0"
        style={{
          width: tile,
          height: tile,
          borderRadius: tileRadius(tile),
        }}
      >
        <Image
          src={badge.badgeUrl}
          alt={badge.orgName}
          width={tile}
          height={tile}
          className="object-cover w-full h-full"
        />
      </span>
    );
  }
  if (!badge.badgeUrl) {
    // Founder / paid-org gold check (no image needed) — render the
    // verified mark on its own.
    if (badge.goldCheck) {
      return <VerifiedCheck size={size} title={badge.orgName} />;
    }
    // The PLATFORM org renders the real Sigma mark — the Σ in its
    // rounded-square frame, the same component the landing bubbles and the
    // signup/login lockups use. Rendering the component (rather than
    // pointing badgeUrl at an exported PNG) keeps every surface on one
    // source, so the badge, the org header and the bubbles cannot drift.
    // Scoped to the platform slug ON PURPOSE: applying it to every
    // logo-less org would make third-party orgs look like Sigma.
    if (PLATFORM_ORG_SLUGS.has(badge.orgSlug)) {
      return (
        <span
          title={badge.orgName}
          className="inline-flex items-center align-middle shrink-0"
        >
          <SigmaMark size={tile} title={badge.orgName} />
        </span>
      );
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
          width: tile,
          height: tile,
          borderRadius: tileRadius(tile),
          fontSize: Math.max(8, Math.round(tile * 0.62)),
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
          width: tile,
          height: tile,
          borderRadius: tileRadius(tile),
        }}
      >
        <Image
          src={badge.badgeUrl}
          alt={badge.orgName}
          width={tile}
          height={tile}
          className="object-cover w-full h-full"
        />
      </span>
    </span>
  );
}

/** How many Δ-FAMILY badges (granted platform Δs + paid org-seat Δs, pooled)
 *  may render side by side. Two today; raising this constant is the only edit
 *  needed to allow more. It is a CAP, not a width guarantee — every call site's
 *  own `max` is applied after it (see `shown` below), so a tight row can never
 *  overflow because this number went up. */
const MAX_DELTAS = 2;

/** The Δ family shares one bucket and one cap in BadgeRow. */
function isDeltaFamily(badge: UserBadge): boolean {
  return badge.kind === "DELTA" || badge.kind === "PLATFORM_DELTA";
}

/** The identity BadgeIcon is keyed on. Shared by BadgeRow's dedupe and its
 *  render key so the two cannot drift — a badge that survives the dedupe is
 *  guaranteed to hold a unique React key. UserBadge has no id field. */
function badgeKey(badge: UserBadge): string {
  return `${badge.kind ?? "ORG"}:${badge.orgSlug}`;
}

function dedupeBadges(badges: UserBadge[]): UserBadge[] {
  const seen = new Set<string>();
  return badges.filter((b) => {
    const key = badgeKey(b);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
  // Rule: the CHECK badges lead — the gold check first, then the matrix
  // seal — and the Δ family always comes after them (founder 2026-08-19:
  // "delta badges always come second, placed after the green matrix badge
  // or the gold check badge"), then anything else. Still at most ONE gold
  // check — a founder who also owns an org can carry two goldCheck sources
  // and only the first may render. The Δ bucket is no longer one-only
  // (platform grants stack with a paid seat), but it stays a single ORDERED
  // bucket so a Δ can never jump ahead of the checks the way it did in that
  // regression.
  const ordered = (() => {
    const gold = badges.filter((b) => b.goldCheck);
    const maxx = badges.filter((b) => !b.goldCheck && b.kind === "MAXX_AI");
    const matrix = badges.filter(
      (b) => !b.goldCheck && b.kind === "GREEN_MATRIX"
    );
    const family = badges.filter((b) => !b.goldCheck && isDeltaFamily(b));
    // Granted platform Δs lead the family: when the cap (or a call site's
    // `max`) clips the row, the platform mark is the one worth keeping over a
    // third-party team seat. Dedupe BEFORE the cap so two same-slug entries
    // can't burn both slots and starve a legitimate second Δ.
    const deltas = dedupeBadges([
      ...family.filter((b) => b.kind === "PLATFORM_DELTA"),
      ...family.filter((b) => b.kind === "DELTA"),
    ]).slice(0, MAX_DELTAS);
    const rest = badges.filter(
      (b) =>
        !b.goldCheck &&
        !isDeltaFamily(b) &&
        b.kind !== "GREEN_MATRIX" &&
        b.kind !== "MAXX_AI"
    );
    return dedupeBadges([
      ...(gold.length ? [gold[0]] : []),
      ...maxx,
      ...matrix,
      ...deltas,
      ...rest,
    ]);
  })();

  // Per-call-site `max` is the final word — it still wins over MAX_DELTAS, so
  // the narrow surfaces that pass max={1} / max={2} keep their exact width.
  const shown = ordered.slice(0, max);
  if (shown.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 align-middle ml-1">
      {shown.map((b) => (
        <BadgeIcon key={badgeKey(b)} badge={b} size={size} />
      ))}
    </span>
  );
}
