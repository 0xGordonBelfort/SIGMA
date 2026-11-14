"use client";

// MembersPanel — the admin's in-chat roster manager (founder 2026-08-18):
// "a menu inside the Frat chat where the admin can add or manage
// registered verified members later." Dock-hosted (sheet fallback below
// 1200px), same shell grammar as the token picker. The verified banner
// tracks the payout rule live: every frat boards, payouts unlock at
// PAYOUT_MIN_VERIFIED members with the Verified Matrix Badge or higher.
//
// Demo layer: edits persist to the sigma:frat-members overlay
// (lib/frats/store.ts); the real PATCH /api/frats/:id/members must
// re-check the caller is the frat's admin AND re-derive the verified
// count server-side.

import { useMemo, useState } from "react";
import { BadgeCheck, Crown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { usePeopleSearch } from "@/components/messages/usePeoplePicker";
import { isSyndicateEligible } from "@/lib/syndicates/demo";
import {
  FRAT_MAX_MEMBERS,
  FRAT_MIN_MEMBERS,
  FRAT_POOL,
  type FratPickVM,
  PAYOUT_MIN_VERIFIED,
  isVerifiedHandleShown,
  verifiedMemberCount,
  type FratMemberVM,
} from "@/lib/frats/demo";

const poolByHandle = new Map(FRAT_POOL.map((u) => [u.handle, u]));
/** Plain `next dev` without the beta flag keeps the local cast; a beta
 *  build follows the viewer's switch alone (isVerifiedHandleShown's rule). */
const DEV_CAST = !DEMO_MODE && process.env.NODE_ENV === "development";
// The mock cast can only DECORATE for a viewer whose demo switch is on (or
// plain dev) — switch-off, roster rows carry no invented badges
// (isVerifiedHandleShown is gated the same way).
function demoPersonaFor(handle: string, demo: boolean) {
  if (!(demo || DEV_CAST)) return undefined;
  return poolByHandle.get(handle);
}

export function MembersPanel({
  fratName,
  members,
  isAdmin,
  payoutsOn = false,
  onChange,
  onClose,
  errorText,
}: {
  fratName: string;
  members: FratMemberVM[];
  isAdmin: boolean;
  /** Server frat with payouts ON: it passed the server's 3-Verified gate at
   *  registration, and the server still enforces it on every roster edit
   *  (FratProfile's same short-circuit) — the banner trusts that instead of
   *  the demo-cast count, which is 0 with the viewer's switch off. */
  payoutsOn?: boolean;
  onChange: (next: FratMemberVM[]) => void;
  onClose: () => void;
  /** Server-sync failure (PATCH /api/frats/[id]/members rejected — the
   *  host already reverted the roster); null/absent → no strip. */
  errorText?: string | null;
}) {
  const [q, setQ] = useState("");
  const demo = useDemoMode();
  const verified = verifiedMemberCount(members, demo);
  const unlocked = payoutsOn || verified >= PAYOUT_MIN_VERIFIED;

  // Real accounts come from the shared user search (/api/users/search,
  // badges included); the demo cast is added on top only with the viewer's
  // demo switch on (or plain dev). Switch-off used to offer nobody, so a
  // real frat could never add a real member.
  const demoCast = demo || DEV_CAST;
  const { results: searchResults, searching } = usePeopleSearch(q);
  const offerPool = useMemo(() => {
    const real: FratPickVM[] = searchResults.map((u) => ({
      handle: u.username,
      displayName: u.displayName ?? u.username,
      avatarUrl: u.avatarUrl,
      badges: (u as { badges?: UserBadge[] }).badges ?? [],
    }));
    const base = demoCast ? FRAT_POOL : [];
    const have = new Set(base.map((u) => u.handle));
    return [...base, ...real.filter((u) => !have.has(u.handle))];
  }, [demoCast, searchResults]);
  // '@alice' is how the placeholder invites a search; handles are stored
  // without the sigil (the server search strips it too), so strip it here
  // or every real result is filtered out locally.
  const norm = q.trim().toLowerCase().replace(/^[@$]+/, "");
  const candidates = useMemo(
    () =>
      offerPool.filter(
        (u) =>
          !members.some((m) => m.handle === u.handle) &&
          (!norm ||
            u.handle.toLowerCase().includes(norm) ||
            u.displayName.toLowerCase().includes(norm))
      ),
    [offerPool, members, norm]
  );
  const atCap = members.length >= FRAT_MAX_MEMBERS;

  const add = (handle: string) => {
    const u = offerPool.find((p) => p.handle === handle);
    if (!u || atCap) return;
    onChange([
      ...members,
      { handle: u.handle, displayName: u.displayName, avatarUrl: u.avatarUrl },
    ]);
  };
  const remove = (handle: string) => {
    onChange(members.filter((m) => m.handle !== handle));
  };

  return (
    <section
      aria-label={`${fratName} members`}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/85 backdrop-blur-md"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-ink-800 px-3.5 py-3">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-bold uppercase tracking-wide text-white">
          Registered Members
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close members panel"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
        >
          <X size={15} />
        </button>
      </div>

      {/* Payout-eligibility banner — the rule, tracked live. */}
      <div className="shrink-0 px-3.5 pt-3">
        <div
          className={cn(
            "flex items-center gap-2 rounded-xl border px-3.5 py-2.5",
            unlocked
              ? "border-green-400/30 bg-green-500/[0.07]"
              : "border-ink-700 bg-ink-900/60"
          )}
        >
          <BadgeCheck
            size={15}
            className={unlocked ? "text-green-400" : "text-ink-500"}
          />
          <span
            className={cn(
              "text-[11.5px] font-bold",
              unlocked ? "text-green-300" : "text-ink-400"
            )}
          >
            {payoutsOn && verified < PAYOUT_MIN_VERIFIED ? (
              "Payouts on — team verified at registration"
            ) : (
              <>
                {verified}/{PAYOUT_MIN_VERIFIED} Verified members —{" "}
                {unlocked ? "payouts unlocked" : "payouts locked"}
              </>
            )}
          </span>
        </div>
      </div>

      {errorText && (
        <div className="shrink-0 px-3.5 pt-2">
          <p className="rounded-xl border border-rose-400/30 bg-rose-500/[0.07] px-3.5 py-2 text-[11.5px] font-bold text-rose-300">
            {errorText}
          </p>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {/* Roster */}
        <div className="space-y-0.5">
          {members.map((m) => {
            const u = demoPersonaFor(m.handle, demo);
            const isYou = m.handle === "you";
            return (
              <div
                key={m.handle}
                className="flex items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] px-2.5 py-2"
              >
                <Avatar src={m.avatarUrl} alt={m.displayName} size={36} profileHandle={m.handle} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-[13.5px] font-bold text-white">
                    {m.displayName}
                    {m.founder && <Crown size={12} className="text-yellow-400" />}
                    {u && <BadgeRow badges={u.badges} size={13} max={2} />}
                  </span>
                  <span className="block truncate text-[12px] text-ink-400">
                    @{m.handle}
                  </span>
                </span>
                {isVerifiedHandleShown(m.handle, demo) && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-500/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/25">
                    Verified
                  </span>
                )}
                {isAdmin && !m.founder && !isYou && (
                  <button
                    type="button"
                    onClick={() => remove(m.handle)}
                    disabled={members.length <= FRAT_MIN_MEMBERS}
                    title={
                      members.length <= FRAT_MIN_MEMBERS
                        ? `A frat needs at least ${FRAT_MIN_MEMBERS} members`
                        : undefined
                    }
                    aria-label={`Remove @${m.handle}`}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-500 transition hover:bg-white/10 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Add — admin only. */}
        {isAdmin && (
          <div className="mt-3.5 space-y-2">
            <span className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-ink-400">
              Register more members
              <span className="font-semibold normal-case tracking-normal text-ink-500">
                {members.length}/{FRAT_MAX_MEMBERS}
              </span>
            </span>
            <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
              <Search size={15} className="shrink-0 text-ink-500" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by @handle…"
                aria-label="Search members to register"
                className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
              />
            </div>
            <div className="space-y-0.5">
              {candidates.slice(0, 20).map((u) => (
                <button
                  key={u.handle}
                  type="button"
                  onClick={() => add(u.handle)}
                  disabled={atCap}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-60"
                >
                  <Avatar src={u.avatarUrl} alt={u.displayName} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center truncate text-[13px] font-bold text-white">
                      {u.displayName}
                      <BadgeRow badges={u.badges} size={12} max={2} />
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-400">
                      @{u.handle}
                    </span>
                  </span>
                  {isSyndicateEligible(u.badges) && (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-green-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/25">
                      Verified
                    </span>
                  )}
                </button>
              ))}
              {candidates.length === 0 && (
                <p className="px-2.5 py-4 text-center text-[12px] text-ink-500">
                  {atCap
                    ? "Roster is at capacity."
                    : !norm && offerPool.length === 0
                      ? "Search for people by @handle or name."
                      : searching
                        ? "Searching…"
                        : `No candidate matches “${q.trim()}”.`}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
