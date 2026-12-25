"use client";

// The phone's bottom bar. Desktop never sees it: the LeftSidebar is the nav
// from lg up.
//
// THREE PIECES, left to right (founder, 2026-12-22: "Redesign the bottom nav
// bar"), on the glass of the "Sign-in and onboarding flow" canvas's Home board
// (2026-12-20), whose sizes and wash these still are (bottomNav.module.css):
//
//   1. THE SIGMA BUTTON, alone on the left. "Left side gets a standalone …
//      button — the Sigma symbol — isolated with a gap like the plus button on
//      the right. [It] is the centerpiece. Tap once, it goes straight to the
//      [DEX] trading page. Hold it and a vertical stack of four opens above
//      it: [Sigma] at the base for [DEX], then perps, swap, thesis markets."
//      The button is the base and the bubbles stand above it. An update the
//      same day added the Marketplace and gave the order: "add the diamond
//      icon at the very top above perps — it represents the NFT marketplace.
//      The stack from top to bottom is diamond, perps, swap, thesis markets,
//      with [the Sigma] at the base."
//      A TAP OPENS WHAT THE BUTTON SHOWS. His first wording pulled two ways
//      ("… the … icon swaps to that symbol as the new one-tap shortcut, but
//      tapping it still routes to [DEX] so muscle memory stays consistent"),
//      and for a day a tap was always the DEX. He settled it from his phone
//      that night: "if I select a different option in that vertical menu,
//      say perps for example, the logic is you would now see the perps icon
//      in the bottom left and if I navigate away from that to say my profile
//      page and I tap that bottom left button it would snap back to whatever
//      that icon is at that time." So a pick's symbol trades places with the
//      button's, is remembered, and is where a tap goes. The Sigma mark then
//      stands in the stack, and picking it there puts the DEX back.
//      How the stack opens changed that evening ("Surgical edits"): "Hold and
//      swipe up on the [Sigma button] locks the menu open for tapping any
//      item, tap outside dismisses." Letting go no longer chooses anything.
//      The stack's symbols, as he last set them (2026-12-22): "Perps icon
//      becomes the lowercase sigma symbol. Swap icon becomes the teardrop."
//      (Perps had been squares, then a flame; Swap had been two arrows.)
//   2. THE MIDDLE ROW, a pill: home, leaderboards, notifications, profile.
//      Leaderboards was a diamond for an hour; the update moved the diamond to
//      the stack and asked here for "a star with feathers on each side, FOMO
//      leaderboard style, and that one routes to leaderboards." Then: "a
//      bigger star with feathers wrapping left and right sides, not a V at the
//      bottom."
//   3. THE PLUS, alone on the right, as on the board. A tap unfolds four
//      bubbles upward (from the plus: rocket, thesis, microphone, pencil) over
//      a black frosted wash, and so does the Sigma button's gesture: "Same
//      hold-and-swipe mechanic on the plus button." He kept the straight-up
//      stack when asked on 2026-12-22 ("Keep the stack").
//
// The bar and both buttons leave while the page scrolls and return when it is
// still or touched (2026-12-20: "appears … whenever the screen is still or
// touched").
//
// WHAT EACH ONE OPENS. Home is /feed, the laurel star is the Diamond
// Leaderboard (/leaderboard), the bell and the picture are /notifications and
// the member's own profile. The Sigma button's own tap, the DEX, is that same
// homepage: on a phone the landing page IS the DEX (dexView.ts has his
// words). The rest of its family is the DEX page's other three surfaces
// (Thesis Markets and Perps are its tabs, Swap is the view its Swap button
// opens) and the Marketplace (/diamonds, the diamond). The plus's four
// are the create console (/create), Create Thesis (the app-wide modal), Go
// live (/streams/new) and the post composer: the doors the side nav's Create
// menu and the Live page already use.
//
// Hidden inside the pages that own the bottom strip themselves (see
// `ownsBottomStrip` below), as the bar before it was.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Droplet, Rocket } from "lucide-react";
import {
  UnreadBadge,
  useUnreadNotifications,
} from "@/components/notifications/UnreadBadge";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";
import { DEX_HOME_EVENT, DEX_VIEW_EVENT, askHomeView, type DexView } from "@/components/nav/dexView";
import { SIGMA_DEX_NAV } from "@/components/nav/LeftSidebar";
import { useThesisCompose, warmPhoneThesis } from "@/components/thesis/ThesisComposeContext";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";
import s from "./bottomNav.module.css";

interface Props {
  username: string;
  /** The member's picture, for the Profile slot. */
  avatarUrl?: string | null;
  /** Open the post composer (the plus stack's pencil). Wired through AppShell. */
  onCompose: () => void;
}

/** A press held this long opens its stack without waiting for the finger to
 *  lift. */
const HOLD_MS = 350;
/** The bar comes back this long after the page stops scrolling. */
const STILL_MS = 650;
/** A press that travels this far upward has swiped up: its stack opens
 *  without waiting for the hold. This far any other way, it was a stray drag
 *  and neither a hold nor a tap. */
const SWIPE_PX = 14;

/** The Sigma button's family: the DEX page's four surfaces, and the
 *  Marketplace. */
type TradeKey = DexView | "market";

// From the base upward, which is the founder's order read from the bottom
// ("top to bottom is diamond, perps, swap, thesis markets, with [the Sigma] at
// the base"). Thesis Markets is a tab of the DEX page, which keeps the tab it is
// on when it is opened again without one, so its door names its tab. The
// Marketplace is the side nav's own Marketplace row.
//
// THE DEX DOOR IS THE HOMEPAGE (founder 2026-12-22, from his phone: "When I
// tap the sigma logo button on the bottom left it breaks the layout. That
// first landing page we have been working on is the Dex page itself."). It
// was /launchpad?tab=dex, the desktop DEX page, which has no phone layout.
// AND SO IS THE PERPS DOOR, on the homepage's Perps tab (askHomeView), since
// that was built (2026-12-25). The other two /launchpad doors are unchanged: he
// takes those pages one at a time.
const DEX_HOME = "/feed";
const TRADE: readonly { key: TradeKey; label: string; href: string }[] = [
  { key: "dex", label: SIGMA_DEX_NAV.label, href: DEX_HOME },
  { key: "thesis", label: "Thesis Markets", href: `${SIGMA_DEX_NAV.href}?tab=thesis` },
  { key: "swap", label: "Swap", href: `${SIGMA_DEX_NAV.href}?tab=dex&swap=1` },
  { key: "perps", label: "Perps", href: DEX_HOME },
  { key: "market", label: "Marketplace", href: "/diamonds" },
];
const isTradeKey = (v: unknown): v is TradeKey => TRADE.some((t) => t.key === v);

/** The remembered pick: the symbol the button shows AND where a tap on it
 *  goes (the header has his words). A `sigma:` key, so it goes with the
 *  account (clearUserLocalState). */
const PICK_KEY = "sigma:nav:tradePick";

// The board's mark is 26px tall. SigmaMark draws its blocks at 84% of the box
// it is given, so the box is that much larger.
const MARK_BOX = 30.3;

// circle-ok: the bar's Profile slot is the one round picture in the app. The
// founder asked for it in so many words (2026-12-20: "the user's graphic
// bleeds edge to edge in the circle, no border"); every other avatar stays the
// square <Avatar>.
const PICTURE: CSSProperties = { borderRadius: "50%", width: 30, height: 30 };

type Stack = "trade" | "create" | null;

// The two stacks' ids, for aria-controls. Fixed names, not generated ones:
// the shell mounts this bar once, and a generated id differs between the
// server's HTML and the browser's wherever the tree above it does.
const TRADE_STACK_ID = "mobile-nav-trade-stack";
const CREATE_STACK_ID = "mobile-nav-create-stack";

export function BottomMobileNav({ username, avatarUrl, onCompose }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const unread = useUnreadNotifications();
  const thesis = useThesisCompose();

  const [open, setOpen] = useState<Stack>(null);
  const [moving, setMoving] = useState(false);
  // What the Sigma button shows. "dex" is the mark itself.
  const [pick, setPick] = useState<TradeKey>("dex");

  const stillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A press that opened a stack, or that travelled, also ends in a click, and
  // that click must not act (close the plus's stack, or send the Sigma button
  // to the DEX): the press has already done its work, or was never a tap.
  const pressSpent = useRef(false);
  // The press on either button, while the finger is down.
  const press = useRef<{ id: number; x: number; y: number; which: "trade" | "create" } | null>(
    null
  );

  // Read after mount: the server cannot know it, and the first paint must
  // match the server's.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(PICK_KEY);
      if (isTradeKey(saved)) setPick(saved);
    } catch {
      // No storage here: the button stays the mark.
    }
  }, []);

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

  const close = useCallback(() => {
    setOpen(null);
  }, []);

  // A new page starts with both stacks closed.
  useEffect(() => {
    close();
  }, [pathname, close]);

  // Its thesis drawer is ready by the time it is tapped.
  useEffect(() => {
    if (open === "create") void warmPhoneThesis();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const cancelHold = useCallback(() => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }, []);
  useEffect(() => cancelHold, [cancelHold]);

  // ── Both buttons: hold, or swipe up, and the stack is locked open ──
  //
  // Founder, 2026-12-22: "Hold and swipe up on the [Sigma button] locks the
  // menu open for tapping any item, tap outside dismisses. Same hold-and-swipe
  // mechanic on the plus button." So a press opens its stack once it has been
  // held, or as soon as it travels upward, and the stack then stays up when
  // the finger lifts, wherever it lifts: letting go chooses nothing. A tap on
  // a bubble chooses; a tap on the dimmed page closes.

  const beginPress = (which: "trade" | "create", e: ReactPointerEvent<HTMLButtonElement>) => {
    pressSpent.current = false;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    cancelHold();
    // The finger leaves the button as it swipes up: keep its moves and its
    // lift coming here.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // No capture on this pointer: a touch is held by its target anyway.
    }
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, which };
    // Already up: this press is a tap on the button, unless it travels.
    if (open === which) return;
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      pressSpent.current = true;
      setOpen(which);
    }, HOLD_MS);
  };

  const movePress = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId || pressSpent.current) return;
    const dx = e.clientX - p.x;
    const up = p.y - e.clientY;
    const far = Math.hypot(dx, up) > SWIPE_PX;
    if (open !== p.which && up >= SWIPE_PX && up >= Math.abs(dx)) {
      // Swiped up: open now, and stay open.
      cancelHold();
      pressSpent.current = true;
      setOpen(p.which);
    } else if (far) {
      // Wandered off: not a hold, and not a tap on the button either.
      cancelHold();
      pressSpent.current = true;
    }
  };

  const endPress = () => {
    press.current = null;
    cancelHold();
  };

  // ── The Sigma button ──

  // One tap opens one page, however the browser reports it.
  const lastGo = useRef(0);

  /** Open one of the family. `remember` makes it the button's symbol. */
  const goTrade = useCallback(
    (key: TradeKey, remember: boolean) => {
      const door = TRADE.find((t) => t.key === key);
      if (!door) return;
      const now = Date.now();
      if (now - lastGo.current < 400) return;
      lastGo.current = now;
      if (remember) {
        setPick(key);
        try {
          localStorage.setItem(PICK_KEY, key);
        } catch {
          // Not remembered past this page; the pick still opens.
        }
      }
      close();
      // The page that is about to show, when it is already up, hears what was
      // asked for (dexView.ts). The DEX and Perps are the homepage, which may be
      // sitting on another of its surfaces or lists. Swap and Thesis Markets are
      // the DEX page's. The Marketplace is another page and has nothing to tell
      // it.
      if (key === "dex" || key === "perps") {
        askHomeView(key);
        window.dispatchEvent(new Event(DEX_HOME_EVENT));
      } else if (key !== "market") {
        window.dispatchEvent(new CustomEvent<DexView>(DEX_VIEW_EVENT, { detail: key }));
      }
      router.push(door.href);
    },
    [close, router]
  );

  const onTradeClick = () => {
    cancelHold();
    if (pressSpent.current) {
      pressSpent.current = false;
      return;
    }
    goTrade(pick, false);
  };

  const onTradeKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    // No finger to hold with: the up arrow opens the stack.
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen("trade");
    }
  };

  // ── The plus ──

  const onPlusClick = () => {
    cancelHold();
    if (pressSpent.current) {
      pressSpent.current = false;
      return;
    }
    setOpen((o) => (o === "create" ? null : "create"));
  };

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
  const hidden = moving && open === null;
  const tapDoor = TRADE.find((t) => t.key === pick) ?? TRADE[0];

  return (
    <div className={cn("lg:hidden", s.root)}>
      {open && (
        <>
          <div className={s.scrim} onClick={close} aria-hidden="true" />
          <span className={cn(s.wash, open === "trade" && s.washLeft)} aria-hidden="true" />
        </>
      )}

      <div className={cn(s.chrome, hidden && s.chromeHidden)}>
        <button
          type="button"
          aria-label={tapDoor.label}
          aria-haspopup="true"
          aria-expanded={open === "trade"}
          aria-controls={TRADE_STACK_ID}
          onClick={onTradeClick}
          onKeyDown={onTradeKey}
          onPointerDown={(e) => beginPress("trade", e)}
          onPointerMove={movePress}
          onPointerUp={endPress}
          onPointerCancel={endPress}
          onContextMenu={(e) => e.preventDefault()}
          className={cn(s.plus, s.glass, s.trade)}
        >
          <TradeIcon view={pick} />
        </button>

        {open === "trade" && (
          // From the button upward, in the founder's order, less the one the
          // button itself is showing.
          <div id={TRADE_STACK_ID} className={s.stackLeft}>
            {TRADE.filter((t) => t.key !== pick).map((t, i) => (
              <button
                key={t.key}
                type="button"
                data-trade={t.key}
                aria-label={t.label}
                onClick={() => goTrade(t.key, true)}
                className={cn(s.bubble, s.glass)}
                style={{ "--i": i } as CSSProperties}
              >
                <TradeIcon view={t.key} />
              </button>
            ))}
          </div>
        )}

        <nav aria-label="Mobile navigation" className={cn(s.pill, s.glass)}>
          <Link
            href="/feed"
            aria-label="Home"
            aria-current={here(pathname === "/feed")}
            className={s.item}
          >
            <HomeIcon />
          </Link>
          <Link
            href="/leaderboard"
            aria-label="Leaderboards"
            aria-current={here(pathname.startsWith("/leaderboard"))}
            className={s.item}
          >
            <LaurelStarIcon />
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

        <button
          type="button"
          aria-label="Create"
          aria-expanded={open === "create"}
          aria-controls={CREATE_STACK_ID}
          onClick={onPlusClick}
          onPointerDown={(e) => beginPress("create", e)}
          onPointerMove={movePress}
          onPointerUp={endPress}
          onPointerCancel={endPress}
          onContextMenu={(e) => e.preventDefault()}
          className={cn(s.plus, s.glass, open === "create" && s.plusOpen)}
        >
          <span className={s.plusMark}>
            <PlusIcon />
          </span>
        </button>

        {open === "create" && (
          // Top to bottom on the screen. The founder's order runs from the
          // plus upward: rocket, thesis, microphone, pencil (--i is that
          // order, for the unfold).
          <div id={CREATE_STACK_ID} className={s.stack}>
            <button
              type="button"
              aria-label="Create a post"
              onClick={() => {
                close();
                onCompose();
              }}
              className={cn(s.bubble, s.glass)}
              style={{ "--i": 3 } as CSSProperties}
            >
              <PencilIcon />
            </button>
            <Link
              href="/streams/new"
              aria-label="Go live"
              onClick={close}
              className={cn(s.bubble, s.glass)}
              style={{ "--i": 2 } as CSSProperties}
            >
              <MicIcon />
            </Link>
            {thesis && (
              <button
                type="button"
                aria-label="Create a thesis"
                onClick={() => {
                  close();
                  thesis.openThesis();
                }}
                className={cn(s.bubble, s.glass)}
                style={{ "--i": 1 } as CSSProperties}
              >
                <ThesisMarketGlyph size={24} strokeWidth={1.8} />
              </button>
            )}
            <Link
              href="/create"
              aria-label="Create a token, NFT or 404"
              onClick={close}
              className={cn(s.bubble, s.glass)}
              style={{ "--i": 0 } as CSSProperties}
            >
              {/* An outline, like its neighbours, not the emoji (founder,
                  2026-12-22: "a hollow white rocket icon matching the stroke
                  weight of the other menu icons. No fill, no emoji
                  rendering."). */}
              <Rocket size={24} strokeWidth={1.7} aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

/** One of the Sigma button's family, as the button and its bubbles draw it. */
function TradeIcon({ view }: { view: TradeKey }) {
  if (view === "market") return <DiamondGlyph size={24} glow={false} />;
  if (view === "perps") return <LowerSigmaIcon />;
  // The teardrop is the DEX's own liquidity droplet (LiquidityDroplet), which
  // opens the view Swap lives in; here an outline, like its neighbours.
  if (view === "swap") return <Droplet size={24} strokeWidth={1.7} aria-hidden="true" />;
  if (view === "thesis") return <ThesisMarketGlyph size={24} strokeWidth={1.8} />;
  return <SigmaMark size={MARK_BOX} title={SIGMA_DEX_NAV.label} />;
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

/** Leaderboards: a star between two laurel branches. The branches stand at its
 *  left and right like brackets and stay apart at the foot (founder,
 *  2026-12-22: "a bigger star with feathers wrapping left and right sides, not
 *  a V at the bottom"). One side is drawn; the other is its mirror. */
function LaurelStarIcon() {
  const side = (
    <>
      <path d="M9.35 22.77A11.90 11.90 0 0 1 9.35 3.03" fill="none" strokeWidth="1.35" strokeLinecap="round" />
      <ellipse cx="6.12" cy="21.8" rx="1.4" ry="2.5" transform="rotate(-72 6.12 21.8)" />
      <ellipse cx="3.35" cy="17.01" rx="1.4" ry="2.5" transform="rotate(-48 3.35 17.01)" />
      <ellipse cx="2.77" cy="11.51" rx="1.4" ry="2.5" transform="rotate(-24 2.77 11.51)" />
      <ellipse cx="4.48" cy="6.25" rx="1.4" ry="2.5" transform="rotate(0 4.48 6.25)" />
      <ellipse cx="9.23" cy="2.87" rx="1.29" ry="2.38" transform="rotate(50 9.23 2.87)" />
    </>
  );
  return (
    <svg
      width="32"
      height="26"
      viewBox="0 0 32 26"
      aria-hidden="true"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="0"
    >
      <path d="M16.00 4.90 L18.00 10.15 L23.61 10.43 L19.23 13.95 L20.70 19.37 L16.00 16.30 L11.30 19.37 L12.77 13.95 L8.39 10.43 L14.00 10.15z" strokeWidth="0.9" strokeLinejoin="round" />
      <g>{side}</g>
      <g transform="matrix(-1 0 0 1 32 0)">{side}</g>
    </svg>
  );
}

/** Perps: a lowercase sigma, drawn (a bowl and its bar) so that its line is
 *  the same weight as the icons beside it whatever font the page has. */
function LowerSigmaIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="9.9" cy="12.7" r="7.1" />
      <path d="M9.9 5.6H21.6" />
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

function PencilIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 20h4L19.2 8.8a2.1 2.1 0 0 0-3-3L5 17z" />
      <path d="M14.5 7.5l2 2" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21M9 21h6" />
    </svg>
  );
}
