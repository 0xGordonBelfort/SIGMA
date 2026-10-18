"use client";

// AccountPicker — search real Sigma accounts by name or @handle, for the
// Managed lists box (the Pre-launch whitelist and slices, and the NFTs /
// Pre-sales lists). Moved out of CreatorRevenueSections' old Manage whitelist
// block when that box left the DEMO band (founder 2026-10-17), so both tabs
// add people through one control.
//
// GET /api/users/search returns real users ALREADY DECORATED with real badges
// and deliberately NO wallets (pairing a handle with an address is the
// enumeration surface the buy-gate had to stop exposing). The pre-launch
// routes resolve the picked account to the wallet it is paid at server-side,
// and the list shows that wallet beside the handle before anything is signed.

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { BadgeIcon, type UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";

/** One row of GET /api/users/search. */
export type SearchUser = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
};

const ROW_HOVER = "rounded-lg transition-colors duration-150 hover:bg-[#1e221e]";

/** Square with rounded corners — `.avatar-square` is the app-wide helper,
 *  never a bespoke radius (verify-square-branding). */
export function SquareAvatar({
  url,
  name,
  size = 28,
}: {
  url: string | null;
  name: string;
  size?: number;
}) {
  return url ? (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={url}
      alt=""
      aria-hidden
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="avatar-square shrink-0 bg-[#1e221e] object-cover"
    />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="avatar-square grid shrink-0 place-items-center bg-[#1e221e] text-[11px] font-bold uppercase text-ink-400"
    >
      {name.slice(0, 1) || "?"}
    </span>
  );
}

export function AccountPicker({
  onPick,
  isAdded,
  onDone,
  busy,
  placeholder = "Search by name or @handle",
}: {
  onPick: (u: SearchUser) => void;
  isAdded?: (u: SearchUser) => boolean;
  onDone: () => void;
  busy?: boolean;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const [results, setResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);

  /* Debounced because the route hits the database on every call. `cancelled`
     drops a stale answer so a slow early reply cannot overwrite a fast one. */
  useEffect(() => {
    const q = draft.trim().replace(/^@/, "");
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}&limit=8`);
        if (cancelled) return;
        const data = (await res.json()) as { users?: SearchUser[] };
        if (!cancelled) setResults(data.users ?? []);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [draft]);

  return (
    <div className="rounded-xl border border-[#232723] bg-[#1e221e] p-2.5">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
          />
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            aria-label="Search accounts to add"
            className="w-full rounded-lg border border-[#232723] bg-[#151815] py-2 pl-8 pr-3 text-[13px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setDraft("");
            setResults([]);
            onDone();
          }}
          className="shrink-0 rounded-lg px-2 text-[12.5px] font-bold text-ink-400 transition-colors hover:text-white"
        >
          Done
        </button>
      </div>

      <div className="mt-2">
        {searching ? (
          <p className="px-1 py-2 text-[12px] text-ink-500">Searching…</p>
        ) : draft.trim().length === 0 ? (
          <p className="px-1 py-2 text-[12px] text-ink-500">Type a name or handle.</p>
        ) : results.length === 0 ? (
          <p className="px-1 py-2 text-[12px] text-ink-500">
            Nobody matches &ldquo;{draft.trim()}&rdquo;.
          </p>
        ) : (
          <div className="space-y-1">
            {results.map((u) => {
              const already = isAdded?.(u) ?? false;
              return (
                <button
                  key={u.id}
                  type="button"
                  disabled={already || busy}
                  onClick={() => onPick(u)}
                  className={cn(
                    ROW_HOVER,
                    "flex w-full items-center gap-2.5 px-2 py-1.5 text-left disabled:cursor-default",
                    (already || busy) && "opacity-50"
                  )}
                >
                  <SquareAvatar url={u.avatarUrl} name={u.username} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="truncate text-[13px] font-bold text-white">
                        {u.displayName || u.username}
                      </span>
                      {/* The account's REAL badges, from the same resolver
                          the rest of the app uses. */}
                      {u.badges?.map((b, i) => (
                        <BadgeIcon key={i} badge={b} size={12} />
                      ))}
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-400">@{u.username}</span>
                  </span>
                  <span className="shrink-0 text-[11.5px] font-bold text-ink-400">
                    {already ? "Added" : "Add"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
