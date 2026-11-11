"use client";

// DockSurfaceDriver — the one owner of the Docking Station surface cycler.
//
// Design: docs/dock-marketplace-pass-2026-11-10.md §1.3–1.4 (Phase 1).
//
// AppShell mounts this ONCE around the dock column's contents (≥1200px
// only). It provides DockCyclerContext to everything rendered in the column
// (DockStation's module view and whatever override is docked), and it owns:
//
//   • the OPENERS — one useOpenTokenSemi, one useOpenNftSemi, one
//     useOpenMarketSemi, and a plain useDockOrModal for the empty cards.
//     They must live HERE, outside the rail: useDockOrModal releases its
//     surface when its owner unmounts, and a rail drawn inside surface A
//     unmounts the moment B replaces A.
//   • the per-kind LISTS — fetched lazily the first time a kind is needed,
//     cached for LIST_TTL_MS. Fixture fallbacks follow the viewer's demo
//     switch exactly as the dock modules do; thesis markets have NO
//     fixtures, so an empty DB shows the empty card either way.
//   • the session's LAST ITEM per kind (module scope, like DockUxContext's
//     sessionDockExtended — survives remounts, not a reload).
//   • the KEYS: ] / [ step items, } / { step kinds, Esc → module view.
//
// What it deliberately does NOT do in Phase 1 (design note §1.4):
//   • rewrite any existing writer of the override slot — page owners keep
//     their own effects. Their unguarded clears can still evict a surface
//     the driver opened; that is Phase 3 (onReplaced + owner-guarded
//     clears), a known limitation rather than a blocker;
//   • deep links, back/forward history, shell panels or live rooms.
//
// ── CLOSE, THEN OPEN ────────────────────────────────────────────────────
// Stepping away from a surface goes through that surface's OWN close
// first, and the new surface opens only once the slot is empty. Page
// owners (the Terminal's Q-tab ticket, the thesis board) derive their
// override from page state with `return () => setDockOverride(null)`
// cleanups; opening over them directly would let that cleanup evict the
// new surface on the very next commit. Closing first makes the owner
// deselect the way its own ✕ does, so its effect settles on "nothing"
// before anything new lands.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useDockUx } from "@/components/dock/DockUxContext";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { useOpenNftSemi } from "@/components/dock/useOpenNftSemi";
import { useOpenMarketSemi } from "@/components/dock/useOpenMarketSemi";
import {
  DockTakeoverFrame,
  useDockOrModal,
} from "@/components/dock/useDockOrModal";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import {
  DockCyclerContext,
  EMPTY_SURFACE_ID,
  KIND_LABEL,
  type DockCycler,
  type DockSurfaceKind,
  type DockSurfaceRef,
} from "./context";

const KINDS: readonly DockSurfaceKind[] = [
  "token",
  ...(PRESALES_SURFACED ? (["presale"] as DockSurfaceKind[]) : []),
  "market",
  "nft",
];

/** How long a fetched list is trusted before the next need refetches it. */
const LIST_TTL_MS = 30_000;
/** Cap on how many collections the NFT list walks. */
const NFT_COLLECTIONS_TAKE = 48;
/** Concurrent item probes while the NFT list loads. */
const NFT_PROBE_BATCH = 12;
/** If an owner's close never empties the slot, open anyway after this. */
const CLOSE_SETTLE_MS = 300;

type Item =
  | { kind: "token" | "presale"; id: string; launch: FakeSigmaLaunch }
  | { kind: "market"; id: string; market: LivePredictionCardData }
  | { kind: "nft"; id: string; collectionKey: string; itemIndex: number };

type Lists = Partial<Record<DockSurfaceKind, { items: Item[]; at: number }>>;

/** The session's last item id per kind (module scope — see header). */
const sessionLastId: Partial<Record<DockSurfaceKind, string>> = {};

export function nftSurfaceId(collectionKey: string, itemIndex: number): string {
  return `${collectionKey}#${itemIndex}`;
}

/* ── list loaders ───────────────────────────────────────────────────── */

async function loadLaunches(
  kind: "token" | "presale",
  demo: boolean
): Promise<Item[]> {
  let rows: FakeSigmaLaunch[] = [];
  try {
    const res = await fetch(
      `/api/launchpad/live?kind=${kind === "presale" ? "presale" : "fair"}`,
      { headers: { accept: "application/json" } }
    );
    if (res.ok) {
      const body = (await res.json()) as { launches?: unknown };
      // The same cast TokensModule makes: the live API's card rows carry the
      // launch fields the ticket conversion reads.
      if (Array.isArray(body.launches)) rows = body.launches as FakeSigmaLaunch[];
    }
  } catch {
    /* fall through to the fixture rule */
  }
  if (rows.length === 0) {
    // Fixture fallback, gated on the viewer's demo switch (returns [] with
    // the switch off) — TokensModule / PresalesModule's own rule.
    const fx = await import("@/components/launchpad/fakeLaunches");
    rows = kind === "presale" ? fx.activePresales(demo) : fx.liveFairLaunches(demo);
  }
  return rows
    .filter((l) => typeof l?.mint === "string" && l.mint.length > 0)
    .map((launch) => ({ kind, id: launch.mint, launch }));
}

async function loadMarkets(): Promise<Item[]> {
  try {
    const res = await fetch("/api/thesis-markets?limit=50", {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return [];
    const body = (await res.json()) as { markets?: LivePredictionCardData[] };
    return (Array.isArray(body.markets) ? body.markets : []).map((market) => ({
      kind: "market" as const,
      id: market.id,
      market,
    }));
  } catch {
    return [];
  }
}

async function loadNfts(onPartial: (items: Item[]) => void): Promise<Item[]> {
  try {
    const res = await fetch(
      `/api/marketplace/collections?take=${NFT_COLLECTIONS_TAKE}`,
      { headers: { accept: "application/json" } }
    );
    if (!res.ok) return [];
    const body = (await res.json()) as {
      collections?: { slug?: string; items?: number; minted?: number }[];
    };
    const candidates = (Array.isArray(body.collections) ? body.collections : [])
      .filter(
        (c) =>
          typeof c.slug === "string" &&
          ((c.minted ?? 0) > 0 || (c.items ?? 0) > 0)
      )
      .map((c) => ({
        kind: "nft" as const,
        id: nftSurfaceId(c.slug as string, 0),
        collectionKey: c.slug as string,
        itemIndex: 0,
      }));
    // `items` on a collection card is its declared SUPPLY, not what exists:
    // the item route 404s until art is generated. Probe every candidate
    // ONCE, in parallel batches, when the list loads, so the counter only
    // counts openable items and a step never lands on a 404. Each batch
    // publishes the list so far (`onPartial`) so a cold summon opens the
    // first openable item without waiting for the whole walk (a probe is
    // ~1.3s against the remote DB, and the local dev DB runs
    // connection_limit=1, which serialises every one of them).
    const ok: boolean[] = [];
    for (let i = 0; i < candidates.length; i += NFT_PROBE_BATCH) {
      const batch = candidates.slice(i, i + NFT_PROBE_BATCH);
      ok.push(
        ...(await Promise.all(
          batch.map((c) => nftExists(c.collectionKey, c.itemIndex))
        ))
      );
      onPartial(candidates.slice(0, ok.length).filter((_, j) => ok[j]));
    }
    return candidates.filter((_, i) => ok[i]);
  } catch {
    return [];
  }
}

/** One item-route probe (see loadNfts). */
async function nftExists(collectionKey: string, itemIndex: number): Promise<boolean> {
  try {
    const res = await fetch(
      `/api/marketplace/collections/${encodeURIComponent(collectionKey)}/items/${itemIndex}`,
      { headers: { accept: "application/json" } }
    );
    return res.ok;
  } catch {
    return false;
  }
}

/** True while a dialog is actually OPEN — the dock keys must not fire under
 *  a modal. "In the DOM" is not "open": the mobile nav drawer is an
 *  `aside[role=dialog]` that stays mounted, translated off-canvas, on every
 *  (app) page, so a bare querySelector disabled the keys everywhere. Count
 *  only dialogs that render and intersect the viewport. */
function anyDialogOnScreen(): boolean {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (const el of document.querySelectorAll<HTMLElement>(
    '[role="dialog"], [aria-modal="true"]'
  )) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || cs.opacity === "0") continue;
    return true;
  }
  return false;
}

/* ── the driver ─────────────────────────────────────────────────────── */

export function DockSurfaceDriver({ children }: { children: ReactNode }) {
  const demo = useDemoMode();
  const { dockOverride, dockExtended } = useDockUx();
  const { openTokenSemi, portal: tokenPortal } = useOpenTokenSemi();
  const { openNftSemi, portal: nftPortal } = useOpenNftSemi();
  const { openMarketSemi } = useOpenMarketSemi();
  const emptyDock = useDockOrModal();

  /* The surface a mounted rail registered. State drives the counter and the
     active chip; the ref is what async callbacks read. */
  const [current, setCurrent] = useState<DockSurfaceRef | null>(null);
  const currentRef = useRef<{ ref: DockSurfaceRef; close: () => void; token: object } | null>(null);

  const register = useCallback((ref: DockSurfaceRef, close: () => void) => {
    const token = {};
    currentRef.current = { ref, close, token };
    if (ref.id !== EMPTY_SURFACE_ID) sessionLastId[ref.kind] = ref.id;
    setCurrent(ref);
    return () => {
      // Identity-guarded: a rail unmounting AFTER its successor registered
      // must not wipe the successor.
      if (currentRef.current?.token === token) {
        currentRef.current = null;
        setCurrent(null);
      }
    };
  }, []);

  /* Lists — state for the counter, ref + in-flight map for async readers. */
  const [lists, setLists] = useState<Lists>({});
  const listsRef = useRef<Lists>({});
  const inflight = useRef<Partial<Record<DockSurfaceKind, Promise<Item[]>>>>({});
  /** Resolves with the NFT list as soon as it holds ONE openable item (or
   *  with the full list if none does) — what a cold summon waits on. */
  const nftFirst = useRef<Promise<Item[]> | null>(null);
  const demoRef = useRef(demo);
  demoRef.current = demo;

  const ensureList = useCallback((kind: DockSurfaceKind): Promise<Item[]> => {
    const have = listsRef.current[kind];
    if (have && Date.now() - have.at < LIST_TTL_MS) return Promise.resolve(have.items);
    const running = inflight.current[kind];
    if (running) return running;
    let resolveFirst: (items: Item[]) => void = () => {};
    if (kind === "nft") {
      nftFirst.current = new Promise<Item[]>((r) => (resolveFirst = r));
    }
    const onPartial = (items: Item[]) => {
      // at: 0 — a partial list is never "fresh"; the in-flight promise
      // stays the one ensureList hands out until the walk finishes.
      listsRef.current = { ...listsRef.current, nft: { items, at: 0 } };
      setLists(listsRef.current);
      if (items.length > 0) resolveFirst(items);
    };
    const p = (
      kind === "market"
        ? loadMarkets()
        : kind === "nft"
          ? loadNfts(onPartial)
          : loadLaunches(kind, demoRef.current)
    ).then((items) => {
      resolveFirst(items);
      listsRef.current = { ...listsRef.current, [kind]: { items, at: Date.now() } };
      setLists(listsRef.current);
      delete inflight.current[kind];
      return items;
    });
    inflight.current[kind] = p;
    return p;
  }, []);

  // The demo switch changes what the token lists contain — drop them.
  useEffect(() => {
    listsRef.current = {};
    setLists({});
  }, [demo]);

  // A rail on a surface whose list is not loaded yet asks for it, so the
  // counter fills in (e.g. a ticket opened from a feed card).
  useEffect(() => {
    if (current && current.id !== EMPTY_SURFACE_ID) void ensureList(current.kind);
  }, [current, ensureList]);

  /* Close-then-open (see header). */
  const pending = useRef<(() => void) | null>(null);
  const dockOverrideRef = useRef(dockOverride);
  dockOverrideRef.current = dockOverride;
  const runAfterClose = useCallback((fn: () => void) => {
    const cur = currentRef.current;
    if (dockOverrideRef.current == null || !cur) {
      fn();
      return;
    }
    pending.current = fn;
    cur.close();
    window.setTimeout(() => {
      if (pending.current === fn) {
        pending.current = null;
        fn();
      }
    }, CLOSE_SETTLE_MS);
  }, []);
  useEffect(() => {
    if (dockOverride == null && pending.current) {
      const fn = pending.current;
      pending.current = null;
      fn();
    }
  }, [dockOverride]);

  const openEmpty = useCallback(
    (kind: DockSurfaceKind) => {
      const close = emptyDock.close;
      close();
      emptyDock.openInDock(
        <DockTakeoverFrame
          key={`empty-${kind}`}
          label={KIND_LABEL[kind]}
          onClose={close}
          surface={{ kind, id: EMPTY_SURFACE_ID } as DockSurfaceRef}
        >
          <EmptyKindCard kind={kind} />
        </DockTakeoverFrame>
      );
    },
    [emptyDock]
  );

  /** Open the item at `index` (wrapped). Lists are pre-validated, so
   *  every entry is openable. */
  const openItem = useCallback(
    (items: Item[], index: number): boolean => {
      if (items.length === 0) return false;
      const item = items[((index % items.length) + items.length) % items.length];
      if (item.kind === "nft") {
        runAfterClose(() =>
          openNftSemi({ collectionKey: item.collectionKey, itemIndex: item.itemIndex })
        );
      } else if (item.kind === "market") {
        runAfterClose(() => openMarketSemi(item.market));
      } else {
        runAfterClose(() => openTokenSemi(item.launch));
      }
      return true;
    },
    [runAfterClose, openNftSemi, openMarketSemi, openTokenSemi]
  );

  /* The kind whose list is loading for an open — the rail pulses its chip
     so a slow first fetch never reads as a dead click. */
  const [busyKind, setBusyKind] = useState<DockSurfaceKind | null>(null);

  const openKind = useCallback(
    (kind: DockSurfaceKind) => {
      // The active chip is already showing its kind — not a reopen.
      if (currentRef.current?.ref.kind === kind) return;
      setBusyKind(kind);
      void (async () => {
        // NFTs open on the first openable item; the rest of the walk keeps
        // filling the list (and the counter) behind it.
        const full = ensureList(kind);
        const items =
          kind === "nft" && nftFirst.current && inflight.current.nft
            ? await nftFirst.current
            : await full;
        setBusyKind((b) => (b === kind ? null : b));
        const lastId = sessionLastId[kind];
        const at = lastId ? items.findIndex((i) => i.id === lastId) : -1;
        if (!openItem(items, Math.max(0, at))) runAfterClose(() => openEmpty(kind));
      })();
    },
    [ensureList, openItem, runAfterClose, openEmpty]
  );

  const step = useCallback(
    (dir: 1 | -1) => {
      const cur = currentRef.current?.ref;
      if (!cur) return;
      void (async () => {
        const items = await ensureList(cur.kind);
        if (items.length === 0) return;
        const at = items.findIndex((i) => i.id === cur.id);
        const next = at < 0 ? (dir === 1 ? 0 : items.length - 1) : at + dir;
        openItem(items, next);
      })();
    },
    [ensureList, openItem]
  );

  const stepKind = useCallback(
    (dir: 1 | -1) => {
      const cur = currentRef.current?.ref;
      const at = cur ? KINDS.indexOf(cur.kind) : -1;
      const next =
        at < 0
          ? dir === 1
            ? 0
            : KINDS.length - 1
          : (at + dir + KINDS.length) % KINDS.length;
      openKind(KINDS[next]);
    },
    [openKind]
  );

  const home = useCallback(() => {
    pending.current = null;
    currentRef.current?.close();
  }, []);

  const position = useCallback(
    (ref: DockSurfaceRef) => {
      const list = lists[ref.kind];
      if (!list) return null;
      const at = list.items.findIndex((i) => i.id === ref.id);
      return { index: at < 0 ? null : at + 1, total: list.items.length };
    },
    [lists]
  );

  /* Keys — only while the dock is out, and only when the dock is showing
     either its module view or a REGISTERED surface (an untagged takeover
     such as Max or Go Live is not in the ring and keeps its own keys). */
  useEffect(() => {
    if (!dockExtended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!["[", "]", "{", "}", "Escape"].includes(e.key)) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))
      )
        return;
      if (anyDialogOnScreen()) return;
      const cur = currentRef.current?.ref ?? null;
      if (cur === null && dockOverrideRef.current != null) return;
      if (e.key === "Escape") {
        if (!cur) return;
        e.preventDefault();
        home();
      } else if (e.key === "}" || e.key === "{") {
        e.preventDefault();
        stepKind(e.key === "}" ? 1 : -1);
      } else if (cur && cur.id !== EMPTY_SURFACE_ID) {
        e.preventDefault();
        step(e.key === "]" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dockExtended, home, step, stepKind]);

  const cycler = useMemo<DockCycler>(
    () => ({ kinds: KINDS, current, busyKind, position, openKind, step, home, register }),
    [current, busyKind, position, openKind, step, home, register]
  );

  return (
    <DockCyclerContext.Provider value={cycler}>
      {children}
      {tokenPortal}
      {nftPortal}
    </DockCyclerContext.Provider>
  );
}

/* ── the empty card ─────────────────────────────────────────────────── */

const EMPTY_COPY: Record<DockSurfaceKind, { line: string; href: string; cta: string }> = {
  token: { line: "No live creator tokens right now.", href: "/launchpad?tab=creator", cta: "Open the Terminal" },
  presale: { line: "No pre-sales are open right now.", href: "/launchpad?tab=presale", cta: "Open the Terminal" },
  market: { line: "No open thesis markets right now.", href: "/launchpad?tab=thesis", cta: "Open Thesis Markets" },
  nft: { line: "No minted NFTs to show yet.", href: "/diamonds?tab=collections", cta: "Browse collections" },
};

function EmptyKindCard({ kind }: { kind: DockSurfaceKind }) {
  const copy = EMPTY_COPY[kind];
  return (
    <div
      data-testid="dock-surface-empty"
      className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center"
    >
      <p className="text-[13px] font-semibold text-white/70">{copy.line}</p>
      <Link
        href={copy.href}
        className="rounded-md border border-green-400/50 bg-green-400/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-green-400 transition-colors hover:bg-green-400/20"
      >
        {copy.cta}
      </Link>
    </div>
  );
}
