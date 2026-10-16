"use client";

// ProfileCommunities — the x.com-style "promoted communities" row that sits
// directly under a profile's bio. Each card is a token-gated community the user
// wants to feature on their profile; tapping it opens the canonical community
// hub at /c/[mint].
//
// PRESENTATIONAL ONLY. The list is handed in as a prop. The real data source —
// which communities a user promotes on their profile — needs the communities
// workstream (Community model + a "promoted communities" relation or a
// created-launches/memberships read) wired server-side; until then the profile
// page seeds this from demo data under DEMO_MODE so the design is reviewable.
//
// There is deliberately NO owner "add" affordance yet: the promote picker
// doesn't exist, so the old dashed "+" dead-ended on the /communities
// directory and left owners staring at a section that could never fill.
// The whole block stays hidden until there's something real to show; the
// "+" comes back with the picker.

import { useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, Users } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";

export interface ProfileCommunity {
  /** SPL mint of the community's launch — the /c/[mint] route key. */
  mint: string;
  name: string;
  /** Square token art; falls back to a tinted letter tile when null. */
  imageUrl: string | null;
  ticker?: string | null;
  memberCount: number;
  /** The community creator's Sigma @handle — rendered in the house
   *  blue-handle style on the card (round 38, item 1). */
  creatorHandle: string;
  /** The creator's badges (Δ team seats, org tiles, gold checks) — rendered
   *  through the canonical BadgeRow so per-org Δ art stays data-driven. */
  creatorBadges?: UserBadge[];
}

/** Compact member count — "1,234", then "12.3K", then "1.2M". */
function compactCount(n: number): string {
  if (n < 10_000) return n.toLocaleString();
  if (n < 1_000_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
}

/** Deterministic tint for a letter-avatar so each community reads distinct
 *  without needing an uploaded image (keeps the demo dependency-free). */
const TINTS = [
  "bg-green-400/15 text-green-300",
  "bg-blue-400/15 text-blue-300",
  "bg-violet-400/15 text-violet-300",
  "bg-amber-400/15 text-amber-300",
  "bg-rose-400/15 text-rose-300",
  "bg-sky-400/15 text-sky-300",
] as const;
function tintFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length];
}

/** Round 38 (item 1, amendment 2): the community pfp — the sq-rounded
 *  avatar idiom at 40px, sized for the single-eyeline cards. */
function CommunityBubbleAvatar({ c }: { c: ProfileCommunity }) {
  if (c.imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={c.imageUrl}
        alt=""
        className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-inset ring-white/10 transition group-hover:ring-green-400/40"
      />
    );
  }
  const letter = (c.ticker ?? c.name).trim().charAt(0).toUpperCase() || "•";
  return (
    <span
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg text-[16px] font-extrabold ring-1 ring-inset ring-white/10 transition group-hover:ring-green-400/40 ${tintFor(
        c.mint
      )}`}
    >
      {letter}
    </span>
  );
}

export function ProfileCommunities({
  communities,
}: {
  communities: ProfileCommunity[];
}) {
  // Amendment 2's swap control — a pair-window offset into the list. The
  // ⇄ button advances the window by two (wrapping), so every promoted
  // community is reachable while the feature keeps ONE eyeline.
  const [offset, setOffset] = useState(0);

  // Nothing to show → render nothing, owner included: without a promote
  // picker the owner-only variant was a "Communities" label wrapped around
  // a single dead "+".
  if (communities.length === 0) return null;

  // Round 38 (item 1, amendment 2 — supersedes the 3-across grid): ONE
  // ROW, never wrapping. MAX TWO cards side by side — each ~35% shorter
  // than the grid build (40px sq-rounded pfp, p-1.5) but keeping the
  // pfp + name + blue @handle + canonical Δ/org badges — plus a compact
  // ⇄ swap button on the same eyeline that cycles which pair shows.
  const n = communities.length;
  const shown =
    n <= 2
      ? communities
      : [communities[offset % n], communities[(offset + 1) % n]];

  return (
    <div className="mt-3">
      <div className="mb-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">
        <Users size={12} />
        Communities
      </div>
      <div
        className="flex items-stretch gap-2"
        data-testid="profile-community-bubbles"
      >
        {shown.map((c) => (
          <Link
            key={c.mint}
            href={`/c/${c.mint}`}
            title={`${c.name} · ${compactCount(c.memberCount)} members · by @${c.creatorHandle}`}
            className="group flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-xl border border-white/10 bg-white/[0.03] p-1.5 transition hover:-translate-y-px hover:border-green-400/40 hover:bg-white/[0.06]"
          >
            <CommunityBubbleAvatar c={c} />
            <span className="min-w-0 flex-1">
              {/* Ticker left, member count right on the same line. The count
                  was previously only in the `title` tooltip, which meant the
                  size of a community was invisible until you hovered it. */}
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-extrabold leading-tight text-white">
                  {c.ticker ? `$${c.ticker}` : c.name}
                </span>
                <span className="shrink-0 inline-flex items-center gap-0.5 text-[10.5px] font-semibold tabular-nums leading-tight text-ink-400">
                  <Users size={9} aria-hidden />
                  {compactCount(c.memberCount)}
                </span>
              </span>
              {/* Creator row — blue @handle + canonical badges (Δ team
                  seats render the shared DeltaGlyph via BadgeIcon). */}
              <span className="mt-0.5 flex min-w-0 items-center">
                <span className="truncate text-[10.5px] font-semibold text-blue-400">
                  @{c.creatorHandle}
                </span>
                {c.creatorBadges && c.creatorBadges.length > 0 && (
                  <BadgeRow badges={c.creatorBadges} size={11} max={2} />
                )}
              </span>
            </span>
          </Link>
        ))}

        {/* ⇄ — swaps which pair of communities shows (wrapping window).
            Only meaningful when there are more than two to rotate to.
            FULL CARD HEIGHT (founder 2026-10-06): the row is items-stretch
            and the button takes its height from the cards beside it rather
            than sitting as a smaller square on their centre line. */}
        {n > 2 && (
          <button
            type="button"
            onClick={() => setOffset((o) => (o + 2) % n)}
            title={`Show other communities (${n} total)`}
            aria-label={`Show other communities (${n} total)`}
            data-testid="profile-community-swap"
            className="inline-flex w-9 shrink-0 items-center justify-center self-stretch rounded-xl border border-white/10 bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white active:border-green-300 active:bg-green-400/20 active:text-green-300"
          >
            <ArrowLeftRight size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
