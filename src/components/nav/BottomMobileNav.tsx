"use client";

// The phone's bottom bar. Desktop never sees it: the LeftSidebar is the nav
// from lg up.
//
// FOUR PIECES, on the glass of the "Sign-in and onboarding flow" canvas's Home
// board (founder, 2026-12-20 and 2026-12-22), whose sizes these still are
// (bottomNav.module.css):
//
//   1. THE SIGMA BUTTON, alone on the left, "isolated with a gap like the plus
//      button on the right". It opens a drawer: DEX, Marketplace, Liquidity
//      Pools (NavDrawers has the founder's words, 2026-12-30).
//   2. THE MIDDLE ROW, a pill: home, leaderboards, notifications, profile. For
//      the leaderboards, "a bigger star with feathers wrapping left and right
//      sides, not a V at the bottom."
//   3. THE PLUS, alone on the right: a drawer with everything that is made
//      here, a token, a thesis, a post, a live room.
//   4. THE SEARCH, over the plus: "move the search icon button to sit above
//      the plus button vertically" (2026-12-30). Its box opens at the top of
//      the page (search/phone/openSearch).
//
// All of it leaves while the page scrolls and returns when it is still or
// touched (2026-12-20: "appears … whenever the screen is still or touched").
//
// WHERE THE PILL LEADS. Home is the timeline (/feed?tab=foryou), the laurel
// star the leaderboards (/leaderboard), the bell and the picture
// /notifications and the member's own profile. The DEX is Home's page with its
// other face on: on a phone the landing page IS the DEX (dexView.ts has the
// founder's words for both).
//
// Hidden inside the pages that own the bottom strip themselves (see
// `ownsBottomStrip` below), as the bar before it was.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { flushSync } from "react-dom";
import { Search } from "lucide-react";
import { useIdleWarm, warmableLazy } from "@/components/dock/warmableLazy";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import {
  UnreadBadge,
  useUnreadNotifications,
} from "@/components/notifications/UnreadBadge";
import { HOME_PAGE, HOME_PAGE_EVENT, homeShown } from "@/components/nav/dexView";
import { openSearch, useSearchOpen } from "@/components/search/phone/openSearch";
import { SearchBubble } from "@/components/search/phone/SearchBubble";
import { warmPhoneThesis } from "@/components/thesis/ThesisComposeContext";
import { LaurelStar } from "@/components/ui/LaurelStar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";
import s from "./bottomNav.module.css";
import type { NavDrawer } from "./NavDrawers";

interface Props {
  username: string;
  /** The member's picture, for the Profile slot. */
  avatarUrl?: string | null;
  /** Open the post composer (the plus's Create Post). Wired through AppShell. */
  onCompose: () => void;
}

/** Fetched once the page is idle, so that they open on the tap. */
const Drawers = warmableLazy<typeof import("./NavDrawers"), { open: NavDrawer; onCompose: () => void; onClose: () => void }>(
  () => import("./NavDrawers"),
  (m) => m.NavDrawers
);

/** The bar comes back this long after the page stops scrolling. */
const STILL_MS = 650;

// The board's mark is 26px tall. SigmaMark draws its blocks at 84% of the box
// it is given, so the box is that much larger.
const MARK_BOX = 30.3;

// circle-ok: the bar's Profile slot is the one round picture in the app. The
// founder asked for it in so many words (2026-12-20: "the user's graphic
// bleeds edge to edge in the circle, no border"); every other avatar stays the
// square <Avatar>.
const PICTURE: CSSProperties = { borderRadius: "50%", width: 30, height: 30 };

export function BottomMobileNav({ username, avatarUrl, onCompose }: Props) {
  const pathname = usePathname();
  const unread = useUnreadNotifications();
  const home = useSyncExternalStore(homeShown.subscribe, homeShown.get, () => false);
  const searching = useSearchOpen();

  const [open, setOpen] = useState<NavDrawer | null>(null);
  const [moving, setMoving] = useState(false);
  const stillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Away while the page scrolls, back when it is still or touched. Only the
  // page's own scroll counts: a strip that moves by itself (the trending
  // ticker) never reaches the window.
  useEffect(() => {
    const clear = () => {
      if (stillTimer.current) {
        clearTimeout(stillTimer.current);
        stillTimer.current = null;
      }
    };
    const onScroll = () => {
      setMoving(true);
      clear();
      stillTimer.current = setTimeout(() => {
        stillTimer.current = null;
        setMoving(false);
      }, STILL_MS);
    };
    const onTouch = () => {
      clear();
      setMoving(false);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointerdown", onTouch, { passive: true, capture: true });
    return () => {
      clear();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointerdown", onTouch, { capture: true });
    };
  }, []);

  useIdleWarm([() => (phoneLayoutNow() ? Drawers.warm() : undefined)]);

  const close = useCallback(() => setOpen(null), []);
  const closeSearch = useCallback(() => openSearch(false), []);

  // A new page starts with neither.
  useEffect(() => {
    setOpen(null);
    openSearch(false);
  }, [pathname]);

  // Its thesis drawer is ready by the time it is tapped.
  useEffect(() => {
    if (open === "create") void warmPhoneThesis();
  }, [open]);

  // Full-screen /streams sub-routes that own the bottom strip themselves.
  // `/streams/<id>` USED to be the old room, whose in-room ActionBar took
  // this strip; it is now a resolver that opens the app-wide live room (an
  // overlay with its own bar) or shows a scheduled / replay / ended card, so
  // the nav stays. Still hidden: the admin audio harness, the Go Live
  // composer and a space's edit form — exactly the pages that hid it before.
  const seg = pathname.split("/");
  const ownsBottomStrip =
    seg[1] === "streams" &&
    seg.length > 2 &&
    (seg[2] === "test-audio-space" || seg[2] === "new" || seg.length > 3);
  if (ownsBottomStrip) return null;

  const here = (yes: boolean) => (yes ? ("page" as const) : undefined);

  return (
    <div className={cn("lg:hidden", s.root)}>
      <div className={cn(s.chrome, moving && open === null && s.chromeHidden)}>
        <button type="button" aria-label="Sigma" aria-haspopup="dialog" aria-expanded={open === "dex"} onClick={() => setOpen("dex")} className={cn(s.plus, s.glass, s.trade)}>
          <SigmaMark size={MARK_BOX} />
        </button>

        <nav aria-label="Mobile navigation" className={cn(s.pill, s.glass)}>
          <Link
            href={HOME_PAGE}
            aria-label="Home"
            aria-current={here(pathname === "/feed" && home)}
            className={s.item}
            onClick={(e) => {
              if (pathname !== "/feed" || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              // The same page is up: it turns to it by itself.
              if (!window.dispatchEvent(new Event(HOME_PAGE_EVENT, { cancelable: true }))) e.preventDefault();
            }}
          >
            <HomeIcon />
          </Link>
          <Link
            href="/leaderboard"
            aria-label="Leaderboards"
            aria-current={here(pathname.startsWith("/leaderboard"))}
            className={s.item}
          >
            <LaurelStar />
          </Link>
          <Link
            href="/notifications"
            aria-label="Notifications"
            aria-current={here(pathname.startsWith("/notifications"))}
            className={s.item}
          >
            <span className="relative inline-flex">
              <BellIcon />
              <UnreadBadge count={unread} />
            </span>
          </Link>
          <Link
            href={`/profile/${username}`}
            aria-label="Profile"
            aria-current={here(pathname.startsWith(`/profile/${username}`))}
            className={s.item}
          >
            <span
              className="block overflow-hidden bg-[linear-gradient(160deg,#75757e,#2b2b30)]"
              style={PICTURE}
            >
              {avatarUrl ? (
                <Image
                  src={avatarUrl}
                  alt=""
                  width={30}
                  height={30}
                  className="h-full w-full object-cover"
                />
              ) : (
                <PersonGlyph />
              )}
            </span>
          </Link>
        </nav>

        <button type="button" aria-label="Create" aria-haspopup="dialog" aria-expanded={open === "create"} onClick={() => setOpen("create")} className={cn(s.plus, s.glass)}>
          <PlusIcon />
        </button>

        {/* Now, so that the tap that opens it puts the reader in its box, keyboard up. */}
        <button type="button" aria-label="Search" onClick={() => flushSync(() => openSearch(true))} className={cn(s.search, s.glass, searching && "invisible")}>
          <Search size={21} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      {open ? <Drawers.Component open={open} onCompose={onCompose} onClose={close} /> : null}
      {searching ? <SearchBubble low onClose={closeSearch} /> : null}
    </div>
  );
}

// ── The board's own drawings. Stroke is currentColor, so the slot's colour
//    (white on the page you are on, #d4d4d8 otherwise) is the icon's. ──

function HomeIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 10.2L12 4.2l7.5 6V19a1.6 1.6 0 0 1-1.6 1.6H6.1A1.6 1.6 0 0 1 4.5 19z" />
      <path d="M9.8 20.6v-5.2h4.4v5.2" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="24" height="26" viewBox="0 0 24 26" aria-hidden="true" fill="none">
      <path
        d="M6 17.5V11a6 6 0 0 1 12 0v6.5l1.6 2H4.4z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M9.8 22a2.4 2.4 0 0 0 4.4 0"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The Profile slot before a member has a picture. */
function PersonGlyph() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <circle cx="15" cy="12" r="5.6" fill="#ffffff" fillOpacity="0.92" />
      <path
        d="M3.5 31.5c1.6-6.8 6.1-9.8 11.5-9.8s9.9 3 11.5 9.8z"
        fill="#ffffff"
        fillOpacity="0.92"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
