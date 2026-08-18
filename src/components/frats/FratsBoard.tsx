"use client";

// FratsBoard — the Frats tab on /communities (founder 2026-08-18).
// Deliberately SIMPLER than the Syndicates leaderboard: frats are group
// chats, not ranked crews, so this is a clean charcoal list — logo, name,
// tagline, member stack, a LIVE dot when the founder is hosting, and a
// linked-token chip for frats one launch away from graduating.

import Link from "next/link";
import { Headphones, Link2, MessageCircle, Plus, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { formatCount } from "@/lib/streams/format";
import { DEMO_MARKET_ROWS, demoMintForTicker } from "@/lib/launchpad/demoLaunches";
import { DEMO_MODE } from "@/lib/demoMode";
import type { FratVM } from "@/lib/frats/demo";

// Demo-table resolution is demo/dev-gated (FratRoom's rule): a link
// written under DEMO_MODE degrades to the generic "linked" chip if the
// flag is later flipped off — never invented ticker metadata.
const glyphByMint = new Map(
  DEMO_MARKET_ROWS.map((r) => [demoMintForTicker(r.ticker), r])
);
function demoRowFor(mint: string | null | undefined) {
  if (!mint) return undefined;
  if (!DEMO_MODE && process.env.NODE_ENV !== "development") return undefined;
  return glyphByMint.get(mint);
}

export function FratsBoard({
  frats,
  onCreate,
}: {
  frats: FratVM[];
  onCreate: () => void;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="mb-4">
        <h2 className="text-[19px] font-extrabold tracking-tight text-white">
          Sigma Frats
        </h2>
        <p className="mt-0.5 text-[12.5px] text-ink-400">
          Group chats for your circle — link a token when you&apos;re ready
          to graduate into a Syndicate.
        </p>
      </div>

      {frats.length === 0 ? (
        <div className="rounded-2xl border border-ink-700/70 bg-ink-900/40 px-6 py-12 text-center">
          <span className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/10">
            <MessageCircle size={20} />
          </span>
          <p className="text-[14px] font-bold text-white">No frats yet</p>
          <p className="mx-auto mt-1 max-w-sm text-[12.5px] text-ink-400">
            Start the first one — a frat is just your group chat with a
            future.
          </p>
          <button
            type="button"
            onClick={onCreate}
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-green-500 px-4 text-[13px] font-bold text-black transition hover:bg-green-400"
          >
            <Plus size={14} strokeWidth={2.5} /> Create
          </button>
        </div>
      ) : (
        <ol className="space-y-2">
          {frats.map((s) => {
            const linked = demoRowFor(s.linkedMint) ?? null;
            return (
              <li key={s.id}>
                <Link
                  href={`/sq/${s.id}`}
                  className="flex items-center gap-3.5 rounded-xl border border-ink-800/70 bg-white/[0.02] py-3 pl-3 pr-4 transition-colors hover:border-ink-700 hover:bg-white/[0.05]"
                >
                  <span className="relative block h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-black ring-1 ring-ink-700">
                    <CommunityArt
                      ticker={s.artSeed}
                      motif={s.motif}
                      hue={s.hue}
                      imageUrl={s.imageUrl ?? null}
                      tag="frat-row"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[14.5px] font-bold text-white">
                        {s.name}
                      </span>
                      {s.isLive && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-500/12 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/30">
                          <span className="relative flex h-1.5 w-1.5">
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" />
                            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-green-400" />
                          </span>
                          Live
                        </span>
                      )}
                      {s.linkedMint && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-bold text-ink-200 ring-1 ring-inset ring-white/10">
                          {linked ? (
                            <>
                              <span aria-hidden>{linked.emoji}</span>$
                              {linked.ticker}
                            </>
                          ) : (
                            <>
                              <Link2 size={10} /> linked
                            </>
                          )}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-ink-400">
                      {s.tagline || "group chat"}
                    </span>
                  </span>
                  <span className="hidden shrink-0 items-center sm:flex">
                    <span className="flex -space-x-2">
                      {s.members.slice(0, 4).map((m) => (
                        <span
                          key={m.handle}
                          className="rounded-lg ring-2 ring-ink-900"
                        >
                          <Avatar
                            src={m.avatarUrl}
                            alt={m.displayName}
                            size={24}
                            className="!rounded-lg"
                          />
                        </span>
                      ))}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 text-[11.5px] font-bold tabular-nums text-ink-400"
                    )}
                  >
                    {s.isLive ? (
                      <Headphones size={12} className="text-green-400" />
                    ) : (
                      <Users size={12} />
                    )}
                    {formatCount(s.members.length)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
