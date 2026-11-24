"use client";

/* ── Frats chat dropdown (top header) ────────────────────────────
 * Founder 2026-08-24: a green chat-bubble dropdown to the RIGHT of the
 * trending-carousel dropdown listing every Frat (community chat) the
 * current user has JOINED — graphic + name + member count per row;
 * clicking a row lands directly in that frat's chat room (/sq/<id>).
 *
 * "Joined" is the union the frat walls already write:
 *   • frats CREATED in this browser (lib/frats/store + the former
 *     Syndicates store — creating one makes you its founder), and
 *   • the `sigma:frat-joined:<id>` grants MarketChatAccess's join wall
 *     persists when the user joins from any chat surface.
 * The universe resolves exactly like FratRoom does (locals + demo
 * cohort, both eras) so every id a wall can grant resolves to a row.
 * Roster overlays (Manage Members) override the seeded member count.
 *
 * Chrome mirrors TopRailCategoryDropdown: h-10 ink-800 trigger with an
 * icon tile (icon-only — no chevron), right-anchored z-50 menu, outside-click
 * and Escape close. The bar is fixed, so no clip-portal is needed. */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { CommunityArt } from "@/components/communities/CommunityArt";
import {
  demoFrats,
  fratFromSyndicate,
  type FratVM,
} from "@/lib/frats/demo";
import {
  fetchServerFrats,
  loadFratMembers,
  loadLocalFrats,
} from "@/lib/frats/store";
import { demoSyndicates } from "@/lib/syndicates/demo";
import { loadLocalSyndicates } from "@/lib/syndicates/store";
import { useDemoMode } from "@/components/beta/DemoModeContext";

const JOIN_KEY_PREFIX = "sigma:frat-joined:";

/** The frats this browser's user is in: locals (created here) first,
 *  then joined demo-cohort rooms (only with the viewer's demo switch on) —
 *  deduped by id, locals winning. */
function readJoinedFrats(demo: boolean): FratVM[] {
  if (typeof window === "undefined") return [];
  const locals = [
    ...loadLocalFrats(),
    ...loadLocalSyndicates().map(fratFromSyndicate),
  ];
  const joined = new Set<string>();
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(JOIN_KEY_PREFIX)) {
        joined.add(k.slice(JOIN_KEY_PREFIX.length));
      }
    }
  } catch {
    // Storage unreadable (private mode) → locals still list.
  }
  const cohort = [
    ...demoFrats(demo),
    ...demoSyndicates(demo).map(fratFromSyndicate),
  ].filter((f) => joined.has(f.id));
  const out: FratVM[] = [];
  const seen = new Set<string>();
  for (const f of [...locals, ...cohort]) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    // Manage-Members roster edits override the seeded count.
    const overlay = loadFratMembers(f.id);
    out.push(overlay ? { ...f, members: overlay } : f);
  }
  return out;
}

export function FratsChatDropdown() {
  const router = useRouter();
  const demo = useDemoMode();
  const [open, setOpen] = useState(false);
  const [frats, setFrats] = useState<FratVM[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Re-read on every open — joins/creates elsewhere in the session must
  // show up without a reload. The server list (/api/frats?mine=1) merges
  // in when it lands: locals paint instantly, server rows dedupe by id
  // behind them (the local mirror carries any optimistic roster overlay),
  // and a failed/signed-out fetch changes nothing.
  const toggle = useCallback(() => {
    setOpen((v) => {
      if (!v) {
        setFrats(readJoinedFrats(demo));
        void fetchServerFrats({ mine: true }).then((rows) => {
          if (rows.length === 0) return;
          setFrats((cur) => {
            const seen = new Set(cur.map((f) => f.id));
            return [...cur, ...rows.filter((f) => !seen.has(f.id))];
          });
        });
      }
      return !v;
    });
  }, [demo]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Your frat chats"
        title="Your frat chats"
        data-testid="topbar-frats-dropdown"
        className={cn(
          // ONE bordered square tab, bare larger glyph (founder
          // 2026-08-24: the border belongs to the tab, not the icon).
          "flex h-10 w-10 items-center justify-center rounded-lg border bg-ink-800 transition-all duration-200 ease-out",
          open
            ? "border-green-400/50 text-green-300"
            : "border-ink-700 text-green-300 hover:border-ink-600"
        )}
      >
        <MessageCircle size={18} />
      </button>

      {open && (
        <div
          role="menu"
          data-testid="topbar-frats-menu"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-72 overflow-hidden rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]"
        >
          <div className="px-2.5 pb-1 pt-1.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-500">
            Your frats
          </div>
          {frats.length === 0 ? (
            <div className="px-2.5 pb-2 pt-1">
              <p className="text-[12px] leading-relaxed text-ink-400">
                You haven&apos;t joined any frat chats yet.
              </p>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  // The Frats board: a section of the DEX's Creators
                  // tab since the Communities page folded into it
                  // (founder 2026-11-23). Was a bare /communities, which
                  // opened the Communities section, not Frats.
                  router.push("/launchpad?tab=creator&section=frats");
                }}
                className="mt-2 inline-flex h-8 items-center rounded-lg bg-green-500/10 px-3 text-[12px] font-bold text-green-300 ring-1 ring-inset ring-green-400/30 transition hover:bg-green-500/20"
              >
                Browse the Frats board
              </button>
            </div>
          ) : (
            <div className="max-h-[min(420px,60vh)] overflow-y-auto">
              {frats.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="menuitem"
                  data-testid="topbar-frats-row"
                  onClick={() => {
                    setOpen(false);
                    router.push(`/sq/${f.id}`);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.06]"
                >
                  {/* The frat's graphic — the board row's exact art tile,
                      one size down. */}
                  <span className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-black ring-1 ring-ink-700">
                    <CommunityArt
                      ticker={f.artSeed}
                      motif={f.motif}
                      hue={f.hue}
                      imageUrl={f.imageUrl ?? null}
                      tag="frat-menu"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold text-white">
                      {f.name}
                    </span>
                    <span className="mt-px flex items-center gap-1 text-[11px] font-medium tabular-nums text-ink-400">
                      <Users size={11} />
                      {f.members.length}{" "}
                      {f.members.length === 1 ? "member" : "members"}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
