// ProfileCommunities — the x.com-style "promoted communities" row that sits
// directly under a profile's bio. Each chip is a token-gated community the user
// wants to feature on their profile; tapping it opens the canonical community
// hub at /c/[mint].
//
// PRESENTATIONAL ONLY. The list is handed in as a prop. The real data source —
// which communities a user promotes on their profile — needs the communities
// workstream (Community model + a "promoted communities" relation or a
// created-launches/memberships read) wired server-side; until then the profile
// page seeds this from demo data under DEMO_MODE so the design is reviewable.
// The owner gets a subtle "add" affordance that opens the (future) picker.

import Link from "next/link";
import { Plus, Users } from "lucide-react";

export interface ProfileCommunity {
  /** SPL mint of the community's launch — the /c/[mint] route key. */
  mint: string;
  name: string;
  /** Square token art; falls back to a tinted letter tile when null. */
  imageUrl: string | null;
  ticker?: string | null;
  memberCount: number;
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

function CommunityAvatar({ c }: { c: ProfileCommunity }) {
  if (c.imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={c.imageUrl}
        alt=""
        className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-inset ring-white/10"
      />
    );
  }
  const letter = (c.ticker ?? c.name).trim().charAt(0).toUpperCase() || "•";
  return (
    <span
      className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-extrabold ring-1 ring-inset ring-white/10 ${tintFor(
        c.mint
      )}`}
    >
      {letter}
    </span>
  );
}

export function ProfileCommunities({
  communities,
  isOwner,
}: {
  communities: ProfileCommunity[];
  isOwner: boolean;
}) {
  // Nothing to show and not the owner → render nothing (no empty chrome on a
  // visitor's view). The owner always sees the "add" affordance so they can
  // start promoting communities from their own profile.
  if (communities.length === 0 && !isOwner) return null;

  return (
    <div className="mt-3">
      <div className="mb-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">
        <Users size={12} />
        Communities
      </div>
      <div className="flex flex-wrap gap-2">
        {communities.map((c) => (
          <Link
            key={c.mint}
            href={`/c/${c.mint}`}
            title={`${c.name} · ${compactCount(c.memberCount)} members`}
            className="group inline-flex items-center gap-2 rounded-full bg-ink-900/60 py-1 pl-1 pr-3 ring-1 ring-inset ring-white/5 transition-transform transition-colors will-change-transform hover:-translate-y-px hover:bg-ink-800"
          >
            <CommunityAvatar c={c} />
            <span className="max-w-[9rem] truncate text-[13px] font-semibold text-white">
              {c.name}
            </span>
            <span className="tabular-nums text-[11px] font-semibold text-ink-400 group-hover:text-ink-300">
              {compactCount(c.memberCount)}
            </span>
          </Link>
        ))}

        {isOwner && (
          <Link
            href="/communities"
            title="Find communities to promote on your profile"
            // Round 32 (item 5): rounded-square corners — the house tile
            // idiom (matches the Edit button), not a pill.
            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-ink-600 bg-white/[0.03] px-3 py-1 text-[12px] font-semibold text-ink-400 transition-colors hover:border-ink-500 hover:bg-white/[0.06] hover:text-white"
          >
            <Plus size={13} />
            {communities.length === 0 ? "Add communities" : "Manage"}
          </Link>
        )}
      </div>
    </div>
  );
}
