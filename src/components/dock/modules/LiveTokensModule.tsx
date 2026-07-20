"use client";

// LiveTokensModule — dock module: the most active fair-launch tokens as
// the v2 LIVE ROOM's DEX-drawer BUBBLES (round 30, item 2): the drawer's
// own TokenCard (5:3 motif art + spark + pill + bond LCD + title/⋮ + MC +
// creator chip + ◆/♥ CueStats), REUSED from the liveroom decks stack —
// not cloned — in the locked 2-up snap-band grammar (DockCueBands).
// Per-bubble extras: the standardized ⋮ menu (the locked six options) and
// a ♥ that reaches the app-wide DiamondRewards bus (DeckHeartContext →
// rewardFromHeart). Clicks keep the module's original destination (the
// token's community page).
//
// Data: /api/launchpad/live?kind=fair (volume-desc, createdAt-desc —
// same ordering /dex renders). Polled on a 45s interval through a
// module-level shared cache (the useSolUsd pattern): N mounted
// consumers produce at most ONE fetch per window, and one interval
// runs while ANY consumer is mounted.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import { DEMO_MODE } from "@/lib/demoMode";
import { terminalLinks } from "@/lib/terminal/source";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import {
  DeckHeartContext,
  TokenCard as DeckTokenCard,
} from "@/components/liveroom/decks/DecksDrawer";
import {
  flashItemToast,
  standardItemActions,
} from "@/components/launchpad/standardItemActions";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { DockCueBands } from "./DockCueBands";

const REFRESH_MS = 45_000;
// Round 30 (item 1): every dock module caps at 4 cards (2 snap bands).
const MAX_CARDS = 4;

/* ── shared module cache (one fetch per window across all mounts) ── */

interface CacheState {
  launches: LaunchCardData[] | null;
  /** True only when a load failed AND we have no previous good list —
   *  a failed refresh keeps serving the stale list instead. */
  failed: boolean;
}

let cache: CacheState = { launches: null, failed: false };
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(s: CacheState) => void>();

async function fetchLaunches(): Promise<LaunchCardData[] | null> {
  try {
    const res = await fetch("/api/launchpad/live?kind=fair", {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { launches?: LaunchCardData[] };
    return Array.isArray(body.launches) ? body.launches : null;
  } catch {
    return null;
  }
}

function refresh(): Promise<void> {
  if (!inflight) {
    inflight = fetchLaunches()
      .then((launches) => {
        if (launches !== null) {
          cache = { launches, failed: false };
          fetchedAt = Date.now();
        } else {
          cache = { launches: cache.launches, failed: cache.launches === null };
        }
        for (const notify of listeners) notify(cache);
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

function useLiveLaunches(): CacheState & { retry: () => void } {
  const [state, setState] = useState<CacheState>(cache);

  useEffect(() => {
    listeners.add(setState);
    setState(cache);
    if (timer === null) {
      timer = setInterval(() => void refresh(), REFRESH_MS);
    }
    if (cache.launches === null || Date.now() - fetchedAt >= REFRESH_MS) {
      void refresh();
    }
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0 && timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);

  return { ...state, retry: () => void refresh() };
}

/* ── rows ─────────────────────────────────────────────────────── */

export function LiveTokensModule() {
  const { launches, failed, retry } = useLiveLaunches();
  const router = useRouter();
  const rewards = useDiamondRewards();

  // Bubble data — FakeSigmaLaunch shape (serializeForCard rows satisfy it;
  // the demo path uses the fixture set directly).
  const cards = useMemo<FakeSigmaLaunch[] | null>(() => {
    if (launches === null) return null;
    if (launches.length === 0)
      return DEMO_MODE ? liveFairLaunches().slice(0, MAX_CARDS) : [];
    return (launches as unknown as FakeSigmaLaunch[]).slice(0, MAX_CARDS);
  }, [launches]);

  // ── ♥ bridge — DeckHeartContext → the app-wide DiamondRewards bus. The
  // drawer's CueStats fires the context callback with NO args, so a
  // capture-phase listener on the module root stashes the tapped heart
  // button's rect just before the callback runs; rewardFromHeart then
  // flies the reward from that exact spot.
  const rootRef = useRef<HTMLDivElement>(null);
  const lastHeartRectRef = useRef<DOMRect | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onDown = (e: Event) => {
      const btn = (e.target as HTMLElement).closest?.(
        'button[aria-label="Send a heart"]'
      );
      if (btn) lastHeartRectRef.current = btn.getBoundingClientRect();
    };
    el.addEventListener("click", onDown, true);
    return () => el.removeEventListener("click", onDown, true);
  }, []);
  const onHeart = () => {
    const heartRect = lastHeartRectRef.current;
    if (heartRect) rewards?.rewardFromHeart({ heartRect });
  };

  // ── standardized ⋮ menu (the locked six options) ──
  const [menu, setMenu] = useState<{
    rect: DOMRect;
    launch: FakeSigmaLaunch;
  } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  if (cards === null && failed) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          Couldn&apos;t load live tokens.
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  if (cards === null) {
    return (
      <div className="grid grid-cols-2 gap-3 p-3 animate-pulse" aria-hidden>
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i}>
            <div className="aspect-[5/3] rounded-[10px] bg-ink-800" />
            <div className="mt-2 h-2.5 w-20 rounded-full bg-ink-800" />
            <div className="mt-1.5 h-2 w-14 rounded-full bg-ink-800" />
          </div>
        ))}
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-[11px] text-ink-400">
        Nothing live right now.
      </p>
    );
  }

  return (
    <div ref={rootRef} className="p-3" data-testid="dock-live-tokens-bubbles">
      <DeckHeartContext.Provider value={onHeart}>
        <DockCueBands>
          {cards.map((l) => (
            <DeckTokenCard
              key={l.mint}
              launch={l}
              tone="green"
              // Clicks keep the module's original destination — the
              // token's community page.
              onOpen={() => router.push(terminalLinks.community(l.mint))}
              onMenu={(rect) => setMenu({ rect, launch: l })}
            />
          ))}
        </DockCueBands>
      </DeckHeartContext.Provider>

      {/* The standardized ⋮ menu — the locked six options, positioned at
          the tapped ⋮ (fixed = viewport coords; closes on outside click /
          Esc / scroll). Actions ack via the board's flashItemToast. */}
      {menu && (
        <>
          <div
            className="fixed inset-0 z-[90]"
            aria-hidden
            onClick={() => setMenu(null)}
          />
          <div
            role="menu"
            className="fixed z-[95] min-w-[196px] rounded-xl border border-ink-700 bg-ink-800 py-1 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]"
            style={{
              top: Math.min(menu.rect.bottom + 6, window.innerHeight - 250),
              left: Math.min(menu.rect.left - 150, window.innerWidth - 210),
            }}
          >
            {standardItemActions({
              onPost: () => flashItemToast(`Posted $${menu.launch.ticker}`),
              onQuotePost: () =>
                flashItemToast(`Quote post — $${menu.launch.ticker}`),
              onSendDM: () => flashItemToast(`Sent $${menu.launch.ticker} via DM`),
              onPinLiveRoom: () =>
                flashItemToast(`Pin to Live Room — coming soon`),
              onVideoOverlay: () =>
                flashItemToast("Video Overlay — coming to Live Rooms"),
              onReactVideo: () =>
                flashItemToast(`React with Video — $${menu.launch.ticker}`),
            }).map(({ label, icon: Icon, onClick }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                onClick={() => {
                  onClick?.();
                  setMenu(null);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-ink-100 transition hover:bg-white/10"
              >
                <Icon size={15} className="shrink-0 text-ink-300" />
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
