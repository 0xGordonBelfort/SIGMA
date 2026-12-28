"use client";

// LiveRoomController — the ONE app-wide controller for the v2 live room.
//
// It owns a SINGLE, persistent room instance and presents it in one of three
// surfaces without ever unmounting it:
//   • modal      — mid-screen phone-frame over a backdrop (the default; opened
//                  from anywhere that isn't the dock).
//   • dock       — fills the Docking Station column (opened from a dock card).
//   • minimized  — the room is PARKED (mounted but invisible, so audio/state
//                  keep running) and a small floating bubble is shown instead:
//                  top-right on desktop, bottom on mobile.
//
// The room element lives at ONE stable position in the tree the whole time it's
// open; only its wrapper's geometry/visibility changes between surfaces. That's
// what lets "minimize" keep audio alive — nothing remounts. (Today the room is
// a visual mock with no real audio; when LiveKit lands its connection lives on
// this same persistent instance and survives minimize for free.)
//
// Mounted once by AppShell (<LiveRoomHost/>), inside all app providers.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { X, Radio } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  LIVEROOM_CLOSED_EVENT,
  LIVEROOM_OPEN_ATTR,
  useDemoMode,
} from "@/components/beta/DemoModeContext";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { useRouter } from "next/navigation";
import { reloadLiveSpaces } from "@/lib/liveSpaces/liveSpacesFeed";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { phoneLayoutNow, usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { DEX_HOME_EVENT } from "@/components/nav/dexView";
import type { PreviewCurrentUser } from "./NewLiveRoomPreview";
import { firstDesk, roomAsOpened } from "./phone/firstDesk";
import { enterRoom, leaveRoom, roomNow, showUnder } from "./phone/openRoom";
import { openDesk } from "./phone/roomDesk";

// The heavy room graph stays out of the shared layout chunk — it only loads
// once a room is actually opened.
const NewLiveRoomPreview = dynamic(
  () => import("./NewLiveRoomPreview").then((m) => m.NewLiveRoomPreview),
  { ssr: false, loading: () => null }
);
// What a real room runs on, on a phone. Its screen is the front page's.
const PhoneRealRoom = dynamic(
  () => import("./phone/real/RealRoom").then((m) => m.RealRoom),
  { ssr: false, loading: () => null }
);

const overWords = () =>
  phoneLayoutNow() ? "That live room has ended" : "That space has ended.";

/** Where the room lives when it is NOT minimized. */
type HomeSurface = "modal" | "dock";
/** The surface actually being presented right now. */
export type LiveRoomSurface = HomeSurface | "minimized";

/** The opened room's identity — consumed by the minimized bubble, the surface
 *  title bar, AND the room itself (host identity / title / listener count /
 *  viewer role). Optional fields fall back to generic "Live Room" copy. */
export interface LiveRoomMeta {
  title?: string;
  hostName?: string;
  /** The host's @handle — the room's HostIdentity profile link + host tiles. */
  hostUsername?: string;
  /** The host's user id, when the opener knows it (feed cards do). Lets the
   *  room recognise the viewer's OWN room and grant host chrome without any
   *  caller having to assert viewerIsHost. */
  hostUserId?: string;
  hostAvatarUrl?: string | null;
  /** The graphic added in the Go Live flow (Stream.backgroundUrl). The room
   *  shows it at the top of the space until the host switches to chart or
   *  video (founder 2026-10-23, beta item 14). */
  backgroundUrl?: string | null;
  /** Live listener/viewer count the opener knew (card/drawer row count). */
  listenerCount?: number;
  /** True ONLY when the signed-in viewer is this room's creator (a Go Live /
   *  own-room path). Rooms JOINED from a card/drawer omit it — the room then
   *  runs as audience and every host/moderation control stays hidden. */
  viewerIsHost?: boolean;
}

interface OpenOpts {
  /** "dock" when launched from the Docking Station; "modal" (default) elsewhere. */
  surface?: HomeSurface;
  meta?: LiveRoomMeta;
  /** LAND WITH THE CHAT DRAWER OPEN (founder 2026-08-04).
   *
   *  A live space's REPLY SURFACE is the room's own Live Chat drawer — there
   *  is no second comment thread for a space anywhere in the app, and
   *  inventing one would be a fake. So the Discover space card's comment
   *  button opens the room exactly the way its body click already does
   *  (openRoom → LiveRoomController → NewLiveRoomPreview) and asks it to
   *  arrive with the chat already pulled up.
   *
   *  This is an INTENT, not state: the provider turns it into a monotonically
   *  increasing signal that the room reads ONCE (see `openChatSignal` below).
   *  A plain open (card body / dock card / drawer row) resets it to 0, so a
   *  room opened without the intent never inherits a stale one. */
  openChat?: boolean;
}

interface LiveRoomContextValue {
  /** Non-null while a room is open. */
  roomId: string | null;
  surface: LiveRoomSurface;
  meta: LiveRoomMeta | null;
  /** "Open the chat drawer" intent, as a one-shot signal.
   *
   *  0 → no intent. Any non-zero value means the LAST openRoom() asked for
   *  the chat; the value CHANGES on every such call so re-clicking comment on
   *  the room that is already open re-fires it (the room instance is keyed on
   *  roomId and does NOT remount in that case, so a boolean would be read
   *  once and never again). Consumed by LiveRoomHost → NewLiveRoomPreview. */
  openChatSignal: number;
  /** Open (or re-target) the single live room. */
  openRoom: (id: string, opts?: OpenOpts) => void;
  /** Collapse to the floating bubble (audio keeps playing). */
  minimize: () => void;
  /** Restore from the bubble back to its home surface (modal/dock). */
  restore: () => void;
  /** Fully leave the room (unmounts it). */
  close: () => void;
  /** The space itself is OVER (the host ended it, or it was found ended):
   *  close the room, refuse to reopen this id for the rest of the session,
   *  and refresh every live list so no stale "LIVE" card offers it again. */
  closeEnded: (id: string) => void;
  /** The Docking Station column registers its element so the dock surface can
   *  be positioned exactly over it. */
  registerDockSlot: (el: HTMLElement | null) => void;
  dockSlotEl: HTMLElement | null;
}

const Ctx = createContext<LiveRoomContextValue | null>(null);

export function LiveRoomProvider({ children }: { children: React.ReactNode }) {
  const [roomId, setRoomId] = useState<string | null>(null);
  const [homeSurface, setHomeSurface] = useState<HomeSurface>("modal");
  const [minimized, setMinimized] = useState(false);
  const [meta, setMeta] = useState<LiveRoomMeta | null>(null);
  const [dockSlotEl, setDockSlotEl] = useState<HTMLElement | null>(null);
  // One-shot "land with chat open" signal — see OpenOpts.openChat.
  const [openChatSignal, setOpenChatSignal] = useState(0);
  // The viewer's demo switch. THE ONE CHOKE POINT for demo rooms: with the
  // switch off, no demo id opens from ANY entry point — including one a list
  // audit missed, or a stale card rendered before the switch flipped.
  const demoOn = useDemoMode();

  // Spaces known to have ENDED in this session. A list can still show one as
  // LIVE for a moment (the dock polls every 20 s; server-rendered pages hold
  // their last render), and reopening it put the host back in a dead room
  // with a working End button — the second "end" the founder saw.
  const endedIdsRef = useRef(new Set<string>());
  const router = useRouter();

  // ON A PHONE the room is a part of the front page, in the phone's own design
  // (phone/PhoneRoom): its video in the carousel's place, its tabs under it.
  // Every door in the app still comes through openRoom, and from there the
  // reader is taken to that page instead of having the modal put over the one
  // they were on. LiveRoomHost then mounts what a real room runs on and no
  // screen (phone/real/RealRoom); a demo room runs on nothing. To whoever reads
  // this context such a room is minimized: it takes nobody's page away.
  const toFrontPage = () => {
    const { pathname } = window.location;
    if (pathname === "/feed") window.dispatchEvent(new Event(DEX_HOME_EVENT));
    // A room's own link, or the form that started it: Back must not open it again.
    else if (pathname.startsWith("/streams/")) router.replace("/feed");
    else router.push("/feed");
  };
  const onPhone = useRef<{
    open: (id: string, opts?: OpenOpts) => boolean;
    back: () => boolean;
  } | null>(null);
  onPhone.current = {
    open: (id, opts) => {
      if (!phoneLayoutNow()) return false;
      if (roomNow()?.room.id === id) showUnder("room");
      else {
        const mine = opts?.meta?.viewerIsHost === true;
        const room = roomAsOpened(id, opts?.meta);
        const real = !isDemoRoomId(id);
        enterRoom(room, mine);
        if (real) openDesk(firstDesk(room, mine));
        setRoomId(real ? id : null);
        setHomeSurface("modal");
        setMeta(opts?.meta ?? null);
        setMinimized(true);
      }
      toFrontPage();
      return true;
    },
    back: () => {
      if (!phoneLayoutNow() || !roomNow()) return false;
      showUnder("room");
      toFrontPage();
      return true;
    },
  };

  const openRoom = useCallback((id: string, opts?: OpenOpts) => {
    if (isDemoRoomId(id) && !demoOn) return;
    if (endedIdsRef.current.has(id)) {
      flashItemToast(overWords());
      return;
    }
    if (onPhone.current?.open(id, opts)) return;
    setRoomId(id);
    setHomeSurface(opts?.surface ?? "modal");
    setMeta(opts?.meta ?? null);
    setMinimized(false);
    // Bump on intent, RESET otherwise. The reset is what keeps a plain join
    // from inheriting the last comment-click's intent: without it, opening
    // room A from its comment (signal 1) and then room B from its card body
    // would mount B with a still-truthy signal and pop B's chat unasked.
    setOpenChatSignal((n) => (opts?.openChat ? n + 1 : 0));
  }, [demoOn]);
  const minimize = useCallback(() => setMinimized(true), []);
  const restore = useCallback(() => {
    if (!onPhone.current?.back()) setMinimized(false);
  }, []);
  const close = useCallback(() => {
    setRoomId(null);
    setMinimized(false);
    setMeta(null);
    leaveRoom();
  }, []);
  const closeEnded = useCallback(
    (id: string) => {
      endedIdsRef.current.add(id);
      close();
      // Every list drops it now: the shared live feed (dock + both header
      // drawers) and any server-rendered page (the Live page, For You).
      reloadLiveSpaces();
      router.refresh();
    },
    [close, router]
  );
  const registerDockSlot = useCallback(
    (el: HTMLElement | null) => setDockSlotEl(el),
    []
  );

  // THE OPEN-ROOM MARKER for the beta demo switch (DemoModeContext). That
  // provider sits above this one, so it reads the document instead of this
  // context: it never auto-reloads while the marker is on <html> (a reload
  // would end a host's LiveKit session and strand its listeners), and the
  // event below lets a reload that waited run once the room is closed.
  // Minimized counts as open — the room is still mounted and connected.
  const hadRoomRef = useRef(false);
  useEffect(() => {
    const root = document.documentElement;
    const open = roomId != null;
    root.toggleAttribute(LIVEROOM_OPEN_ATTR, open);
    if (hadRoomRef.current && !open) {
      window.dispatchEvent(new Event(LIVEROOM_CLOSED_EVENT));
    }
    hadRoomRef.current = open;
    return () => {
      if (open) root.removeAttribute(LIVEROOM_OPEN_ATTR);
    };
  }, [roomId]);

  // If the room's home is the dock but the dock isn't currently mounted (user
  // navigated off a dock page or shrank below the dock breakpoint), fall back
  // to the modal surface so the room is never stranded over a missing column.
  const effectiveHome: HomeSurface =
    homeSurface === "dock" && !dockSlotEl ? "modal" : homeSurface;
  const surface: LiveRoomSurface = minimized ? "minimized" : effectiveHome;

  const value = useMemo<LiveRoomContextValue>(
    () => ({
      roomId,
      surface,
      meta,
      openChatSignal,
      openRoom,
      minimize,
      restore,
      close,
      closeEnded,
      registerDockSlot,
      dockSlotEl,
    }),
    [
      roomId,
      surface,
      meta,
      openChatSignal,
      openRoom,
      minimize,
      restore,
      close,
      closeEnded,
      registerDockSlot,
      dockSlotEl,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Access the live-room controller. Falls back to a hard navigation to
 *  /streams/[id] if used outside the provider (shouldn't happen inside
 *  AppShell, but keeps stray call sites safe). That route is now a resolver
 *  that opens this same room, so the fallback never reaches the old room. */
export function useLiveRoom(): LiveRoomContextValue {
  const ctx = useContext(Ctx);
  if (ctx) return ctx;
  return {
    roomId: null,
    surface: "modal",
    meta: null,
    openChatSignal: 0,
    openRoom: (id) => {
      // No controller above → the legacy standalone room. It has its own chat,
      // so the openChat intent is satisfied by simply landing there; there is
      // no drawer to pre-open on a page we don't control.
      if (typeof window !== "undefined")
        window.location.href = `/streams/${id}`;
    },
    minimize: () => {},
    restore: () => {},
    close: () => {},
    closeEnded: () => {},
    registerDockSlot: () => {},
    dockSlotEl: null,
  };
}

/** The controller ONLY when a LiveRoomProvider is really mounted above —
 *  otherwise null.
 *
 *  `useLiveRoom()` deliberately hides that distinction behind a fallback whose
 *  openRoom hard-navigates to the legacy /streams/[id] page, which is right for
 *  a card that just wants "open this room, somehow". It is wrong for a caller
 *  that has to CHOOSE between the v2 room and its own legacy navigation — the
 *  Go Live composer, which must close its dock takeover and hand off to the
 *  controller when there is one, and fall back to `router.replace` when there
 *  isn't. Reading the context directly is the only way to see which world it is
 *  in; `roomId === null` can't tell them apart (a mounted controller with no
 *  room open reports exactly the same thing). */
export function useOptionalLiveRoom(): LiveRoomContextValue | null {
  return useContext(Ctx);
}

/** The persistent room mount + all three surfaces. Mounted once by AppShell. */
// The LOCKED room composition. The dock box IS the room — there is no chrome
// strip any more (founder 2026-08-10), so the box is exactly 520×910 scaled
// uniformly to fit. The column itself stays a constant 544px (founder
// 2026-08-09: joining from Live Spaces must not reflow the feed).
// THE AUTHORED COMPOSITION.
// Large screens keep the original 520 UNTOUCHED: there the column hosts the
// room at 1:1 (s = 1) and every element paints at its designed size.
const DOCK_ROOM_W = 520;
// SMALL SCREENS ONLY: +30 (founder 2026-08-10). When the column is too short
// for 910 the scale is height-driven (698/910 = 0.767 on a 13-inch), so the
// painted width is authoredW * s and a 520 composition painted just 399px
// into a 520px column. Authoring 30px wider turns that slack into real
// layout pixels — the 4-col grid, video panel and drawers all lay out at 550
// and the painted room grows 399 -> 422 — WITHOUT changing the scale, because
// 520/550 = 0.945 is still looser than the 0.767 the height imposes. So the
// type does not shrink; this only buys width. Keep this well under the
// column: once 520/W drops below availH/910 the width would start binding
// and shrink the type, which is what the rejected 600 did on tall columns.
const DOCK_ROOM_W_COMPACT = 550;
const DOCK_ROOM_H = 910;

export function LiveRoomHost({
  currentUser,
}: {
  currentUser: PreviewCurrentUser | null;
}) {
  const {
    roomId,
    surface,
    meta,
    openChatSignal,
    minimize,
    restore,
    close,
    closeEnded,
    dockSlotEl,
  } = useLiveRoom();
  const phone = usePhoneLayout();

  // Measure the dock column so the "dock" surface sits exactly over it.
  const [dockRect, setDockRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  // The room's fullscreen/theater state, reported upward. While true the dock
  // stage drops its scale transform — a transform ancestor would trap the
  // frame's `fixed inset-0` fullscreen inside the dock box.
  const [roomFullscreen, setRoomFullscreen] = useState(false);
  // CLICK ANYWHERE OFF THE ROOM → MINIMIZE (founder 2026-08-10). The modal
  // surface already had this via its backdrop; the dock has no backdrop, so
  // it needs a document listener. Guarded so the room's OWN portaled UI does
  // not count as "outside": menus/dialogs render to <body> (the ⋯ menu, Super
  // Chat, Decks, Ads…), and the app header owns its own click targets — the
  // room must not vanish when reaching for Live Spaces or Go Live.
  const dockWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (surface !== "dock" || !roomId) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t) return;
      if (dockWrapRef.current?.contains(t)) return;
      // Portaled room chrome + any app overlay.
      if (t.closest('[role="dialog"],[role="menu"],[role="alertdialog"],[role="listbox"]'))
        return;
      // The app header strip (its buttons open drawers the user expects to
      // use WITH the room still up).
      if (e.clientY < 60) return;
      minimize();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [surface, roomId, minimize]);
  // The header slot the minimized bubble flies to (SigmaTopBar renders it
  // immediately left of the gold Σ DEX Boost). Resolved while minimized;
  // several bars can be mounted at once (the shell's plus a page's own), so
  // take the one that is actually VISIBLE — a `display: contents` slot has no
  // box of its own, hence measuring its parent.
  const [bubbleSlot, setBubbleSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (surface !== "minimized") {
      setBubbleSlot(null);
      return;
    }
    const find = () => {
      const slots = [
        ...document.querySelectorAll<HTMLElement>("[data-liveroom-bubble-slot]"),
      ];
      const visible =
        slots.find((el) => {
          const p = el.parentElement;
          return !!p && p.getBoundingClientRect().width > 0;
        }) ?? null;
      setBubbleSlot(visible);
    };
    find();
    // The bar can mount a frame later (lazy chunks / route change), so retry
    // on the next frame rather than falling back forever.
    const raf = requestAnimationFrame(find);
    window.addEventListener("resize", find);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", find);
    };
  }, [surface]);
  // A closed-while-fullscreen room must not leave the NEXT room's stage
  // unscaled: the fresh instance only reports false after mount.
  useEffect(() => {
    setRoomFullscreen(false);
  }, [roomId]);
  useEffect(() => {
    if (surface !== "dock" || !dockSlotEl) {
      setDockRect(null);
      return;
    }
    const measure = () => {
      const r = dockSlotEl.getBoundingClientRect();
      // Bail out when the rect is unchanged so an idle observer/scroll/resize
      // tick never re-renders the heavy room tree — the setState only commits
      // when the column ACTUALLY moved (that identity guard is what makes the
      // capture-phase scroll listener below cheap: it re-measures on any scroll
      // but only re-positions the room when its rect really shifts).
      setDockRect((prev) =>
        prev &&
        prev.left === r.left &&
        prev.top === r.top &&
        prev.width === r.width &&
        prev.height === r.height
          ? prev
          : { left: r.left, top: r.top, width: r.width, height: r.height }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(dockSlotEl);
    window.addEventListener("resize", measure);
    // Capture-phase scroll: any ancestor/main-column scroll can shift the
    // sticky aside's viewport position (horizontally too), so re-measure — the
    // identity guard above makes this a no-op re-render unless it truly moved.
    window.addEventListener("scroll", measure, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [surface, dockSlotEl]);

  if (!roomId) return null;

  if (phone)
    return (
      <PhoneRealRoom
        key={roomId}
        roomId={roomId}
        meta={meta}
        currentUser={currentUser}
        onBack={restore}
        onClose={close}
        onEnded={() => closeEnded(roomId)}
      />
    );

  // Wrapper geometry per surface. The room element itself is identical across
  // all of them (same tree position) — only this wrapper changes — so switching
  // surfaces never unmounts the room.
  //
  // Center WITHOUT a CSS transform: a transform on this wrapper would make it
  // the containing block for the room's OWN `position: fixed` fullscreen /
  // theater mode, trapping it inside the 520px box instead of filling the
  // viewport. `inset:0 + margin:auto` centers a fixed, fixed-size box
  // transform-free, so the room's fullscreen still escapes to the viewport.
  const centeredBoxStyle: React.CSSProperties = {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    margin: "auto",
    width: "min(520px, calc(100vw - 2rem))",
    // dvh, NOT vh: on iOS Safari 92vh resolves against the LARGE viewport, so at
    // 375x812 the box runs ~56px under the browser toolbar and the LiveActionBar
    // (Super Chat / Chat / Mic / Plus / Decks) sits below the fold, untappable.
    // dvh == vh on desktop, so >=lg is unchanged.
    height: "min(880px, 92dvh)",
  };
  let wrapCls = "fixed flex flex-col";
  let wrapStyle: React.CSSProperties = centeredBoxStyle;
  // Dock scale-to-fit (see the dock branch below). 1 = no transform needed,
  // which also keeps the stage from becoming a containing block for the
  // room's own fixed-position descendants (fullscreen, backdrops).
  //
  // GEOMETRY (founder 2026-08-10).
  //   authored   = roomW x 910, where roomW is 520 on a column that can host
  //                the room at 1:1 and 550 on a SHORT column (+30).
  //   s          = min(1, availW/roomW, availH/910)  — one uniform scale
  //   stage      = roomW x max(910, availH/s)
  //   painted    = roomW*s x availH                  — fills header to footer
  //
  // The HEIGHT is 910 on every screen — only the width has the compact step.
  // On a 13-inch the height binds (698/910 = 0.767): the stage is exactly
  // 550x910 and the room paints 422x698, filling the column's height. The
  // scale is identical to the 520 authoring (0.767) because 520/550 = 0.945
  // never becomes the smaller ratio there, so the +30 is pure layout width —
  // no type shrinkage. The max(910, …) only engages on a column TALLER than
  // 910, where it lets the height grow so there is no dead space under the
  // room — that spare height goes to the speaker area (flex-1), which is what
  // the authored layout already does with extra room.
  let dockScale = 1;
  let dockStageH = DOCK_ROOM_H;
  let dockFillH = 0;
  let dockRoomW = DOCK_ROOM_W;
  if (surface === "dock" && dockRect) {
    const availW = Math.max(0, dockRect.width - 24);
    const availH = Math.max(0, dockRect.height - 32);
    // The compact authoring applies ONLY where the column cannot host the
    // room at 1:1 — i.e. exactly the screens that were wasting column width.
    dockRoomW = availH < DOCK_ROOM_H ? DOCK_ROOM_W_COMPACT : DOCK_ROOM_W;
    // Floor at 0.05: mid-tween the aside can measure a transient sliver, and
    // an unclamped ratio going negative renders the room mirrored for a frame.
    dockScale = Math.max(
      0.05,
      Math.min(1, availW / dockRoomW, availH / DOCK_ROOM_H)
    );
    dockStageH = Math.max(DOCK_ROOM_H, Math.round(availH / dockScale));
    dockFillH = availH;
  }
  if (surface === "modal") {
    // Box UNCHANGED (founder 2026-08-10: no width/scale edits on this
    // surface). The strip floats above it (see the header's class below), so
    // the room simply gets the 36px the strip used to take — that reclaim is
    // the ONLY change here.
    //
    // `top: 36` (with bottom:0 + margin:auto) centers the box 18px LOWER,
    // i.e. it centers the header+room BLOCK rather than the room alone. Same
    // width, same height — it only reserves the floating header's space so it
    // cannot land off-screen on a short window (measured: without it the
    // header sat at -8px at 1200x700). No transform, so the room's own
    // fixed-position fullscreen still escapes to the viewport.
    wrapCls = "fixed z-[119] flex flex-col";
    wrapStyle = centeredBoxStyle;
  } else if (surface === "dock") {
    // EXACTLY 520×910, NEVER SCALED (founder 2026-08-10, final).
    //
    // The room is pinned to its authored size on every viewport — no
    // transform, no clamping. Uniform scale-to-fit was rejected because it
    // shrinks the WIDTH along with the height: at a 900px-tall window the
    // room came out 462px wide, which is the "isn't 520 wide" report.
    //
    // ⚠️ The trade-off, stated plainly: 520×910 cannot fit inside a window
    // shorter than ~1002px (910 + the 60px shell bar + the column's 32px
    // padding). Below that the room keeps its exact size and its lower edge
    // runs past the bottom of the viewport instead of shrinking. That is the
    // deliberate consequence of "exact 520×910, full bleed".
    // Hidden until measured.
    wrapCls = "fixed z-[85] flex flex-col";
    if (dockRect) {
      // Wrapper hugs the painted composition: roomW*s wide by the column's
      // full inner height (the stage height was derived from that height, so
      // there is never dead space under the room).
      const scaledW = Math.round(dockRoomW * dockScale);
      wrapStyle = {
        left: dockRect.left + (dockRect.width - scaledW) / 2,
        top: dockRect.top + 16,
        width: scaledW,
        height: dockFillH || Math.round(dockStageH * dockScale),
      };
    } else {
      wrapStyle = {
        ...centeredBoxStyle,
        opacity: 0,
        // visibility:hidden is INHERITED, so (unlike pointer-events:none) a
        // descendant can't re-enable hit-testing — the parked box never
        // becomes an invisible click trap over the page.
        visibility: "hidden",
      };
    }
  } else {
    // minimized → park the room (mounted, but visibility:hidden so it's fully
    // non-interactive AND can't trap clicks) so audio and state survive; the
    // bubble below is what the user sees. `invisible` keeps layout (chart stays
    // sized) and lets media keep playing, unlike display:none.
    wrapCls =
      "fixed z-[1] flex flex-col invisible opacity-0 pointer-events-none";
    wrapStyle = centeredBoxStyle;
  }

  return (
    <>
      {/* Backdrop — only for the modal surface. Click to minimize (not close),
          matching the "X keeps it alive" behavior. Always rendered so its
          presence never shifts the room's tree position. */}
      <div
        aria-hidden
        onClick={minimize}
        className={cn(
          "fixed inset-0 z-[118] bg-black/70 backdrop-blur-sm transition-opacity duration-200",
          surface === "modal" ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
      />

      {/* The persistent room. NO surface chrome (founder 2026-08-10): the
          "Sigma Live Spaces" strip and its minimize / ✕ buttons are gone, so
          the room is the ENTIRE box — exactly 520×910, full bleed, with its
          own rounded frame as the only edge.
          ⚠️ Consequence: minimize-to-bubble now has NO trigger on the dock
          surface (the modal still minimizes on backdrop click). Leaving is
          still reachable from the room's own ⋯ menu (Leave / End Space). */}
      <div ref={dockWrapRef} className={wrapCls} style={wrapStyle}>
        <div className="flex-1 min-h-0">
          {/* Scale stage — ALWAYS in the tree (every surface), so the room's
              tree position never changes and surface switches never remount
              it. Only its style varies: on the dock surface the room lays out
              at its authored width × 910 and the stage transform-scales it
              composition to fit — full bleed, no internal reflow, nothing to
              scroll. Everywhere else (and while the room reports fullscreen,
              which must escape to the viewport) it is a plain 100% box. */}
          <div
            // The scale stage — ALWAYS in the tree (every surface) so the
            // room's tree position never changes and surface switches never
            // remount it; only its style varies.
            //
            // THE SCALE STAGE. Measures the authored dockRoomW × dockStageH
            // (520 wide at 1:1, 550 on a short column) and is
            // zoomed by one uniform scale(s), so every element keeps its
            // designed size and position relative to the others. dockStageH
            // is derived from the column height (availH / s, floored at 910)
            // so the painted room always fills the column vertically.
            //
            // The `dockScale < 1` guard is load-bearing: an IDENTITY
            // transform would still make this stage the containing block for
            // the room's fixed-position descendants (fullscreen, backdrops),
            // trapping them inside the box. Same reason fullscreen drops the
            // transform entirely.
            style={
              surface === "dock" && dockRect && !roomFullscreen && dockScale < 1
                ? {
                    width: dockRoomW,
                    height: dockStageH,
                    transform: `scale(${dockScale})`,
                    transformOrigin: "top left",
                  }
                : { width: "100%", height: "100%" }
            }
          >
            {/* key={roomId} forces a FRESH room instance only on a genuine room
                SWITCH (A → B). It deliberately does NOT include `surface`, so
                minimize / dock / modal transitions keep the SAME instance mounted
                — that's what preserves state (and, once wired, audio). */}
            <NewLiveRoomPreview
              key={roomId}
              currentUser={currentUser}
              embedded
              roomId={roomId}
              roomMeta={meta}
              openChatSignal={openChatSignal}
              paused={surface === "minimized"}
              onMinimize={minimize}
              onClose={close}
              onEnded={() => closeEnded(roomId)}
              onFullscreenChange={setRoomFullscreen}
            />
          </div>
        </div>
      </div>

      {/* Minimized bubble — desktop top-right, mobile bottom. Click to restore;
          the little ✕ fully closes. Only rendered while minimized (it is not an
          ancestor of the room, so mounting/unmounting it can't remount the
          room). */}
      {surface === "minimized" &&
        (bubbleSlot ? (
          // Docked INTO the app header, immediately left of the gold Σ.
          createPortal(
            <MinimizedBubble
              inHeader
              meta={meta}
              hostAvatarUrl={currentUser?.avatarUrl ?? null}
              onRestore={restore}
              onClose={close}
            />,
            bubbleSlot
          )
        ) : (
          // No header on this route (or not mounted yet) — keep the floating
          // fallback so a minimized room can never become unreachable.
          <MinimizedBubble
            meta={meta}
            hostAvatarUrl={currentUser?.avatarUrl ?? null}
            onRestore={restore}
            onClose={close}
          />
        ))}
    </>
  );
}

export function MinimizedBubble({
  meta,
  hostAvatarUrl,
  onRestore,
  onClose,
  inHeader = false,
}: {
  meta: LiveRoomMeta | null;
  hostAvatarUrl: string | null;
  onRestore: () => void;
  onClose: () => void;
  /** Rendered INSIDE the app header's right cluster (portaled into
   *  SigmaTopBar's slot, left of the gold Σ) — an inline h-10 pill instead of
   *  a floating card, so it sits on the bar's own baseline. */
  inHeader?: boolean;
}) {
  const title = meta?.title ?? "Live Room";
  const avatar = meta?.hostAvatarUrl ?? hostAvatarUrl;
  return (
    <div
      className={cn(
        inHeader
          ? // In-bar: a normal flex item, so the cluster's gap-2 spaces it
            // from the Σ exactly like every other control.
            "relative flex h-full items-center"
          : "fixed z-[120]",
        !inHeader && [
          // Mobile: a bottom bubble that clears the bottom nav (h-[3.5rem]+gap).
          "right-4 bottom-[calc(4.25rem_+_env(safe-area-inset-bottom))]",
          // Desktop (lg+): below the FIXED 60px shell bar (top-4 parked the
          // z-[120] bubble ON the bar's right cluster — Go Live / Live Spaces /
          // Wallet were unclickable while minimized) and left of MaxShellOrb's
          // top-[60px] right-3 slot so the orb stays reachable too.
          "lg:right-16 lg:top-[68px] lg:bottom-auto",
        ]
      )}
    >
      <button
        type="button"
        onClick={onRestore}
        aria-label="Restore live room"
        className={cn(
          "group flex items-center border border-green-400/40 bg-ink-900/95 transition hover:border-green-400/70",
          inHeader
            ? "h-10 gap-2 rounded-lg pl-1.5 pr-2.5"
            : "gap-2.5 rounded-2xl pl-2 pr-3 py-2 shadow-2xl shadow-black/60 backdrop-blur-md"
        )}
      >
        <span
          className={cn(
            "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-800 ring-1 ring-green-400/50",
            inHeader ? "h-7 w-7" : "h-9 w-9"
          )}
        >
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatar}
              alt=""
              aria-hidden
              className="h-full w-full object-cover"
            />
          ) : (
            <Radio size={16} className="text-green-300" />
          )}
          {/* pulsing live ring */}
          <span className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-green-400/60 animate-ping" />
        </span>
        <span className="flex flex-col items-start leading-tight">
          <span className="inline-flex items-center gap-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-green-300">
            <span className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" />
            Live
          </span>
          <span
            className={cn(
              "truncate text-[12px] font-bold text-white",
              inHeader ? "max-w-[104px]" : "max-w-[130px]"
            )}
          >
            {title}
          </span>
        </span>
        {/* animated equalizer — signals audio is still going in the background */}
        <span className="ml-0.5 flex items-end gap-[2px]" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="w-[3px] rounded-full bg-green-400/80"
              style={{
                height: 6 + i * 3,
                animation: `liveroom-eq 900ms ease-in-out ${i * 150}ms infinite`,
              }}
            />
          ))}
        </span>
      </button>
      {/* Close (fully leave). */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Leave live room"
        className={cn(
          "absolute h-5 w-5 inline-flex items-center justify-center rounded-full border border-ink-600 bg-ink-950 text-ink-300 hover:text-white hover:bg-rose-500/30 transition",
          // In-bar the pill is only 40px tall, so the badge tucks INSIDE the
          // top-right corner rather than hanging off it into the bar's edge.
          inHeader ? "-right-1 top-0" : "-right-1.5 -top-1.5"
        )}
      >
        <X size={11} />
      </button>
      <style>{`@keyframes liveroom-eq{0%,100%{transform:scaleY(0.5)}50%{transform:scaleY(1)}}`}</style>
    </div>
  );
}
