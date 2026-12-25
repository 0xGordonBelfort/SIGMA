"use client";

// Create Thesis, app-wide: anything in the shell can open the modal without
// prop-drilling. Two doors:
//   • openThesis()          — an empty modal (the left-nav Create menu's
//                             "Create Thesis" item, both of its mounts);
//   • openFromFill(fill)    — the modal pre-filled from a perps fill
//                             (the post-trade prompt's "Add thesis" after
//                             PerpsTicket's trade() was filled on an order
//                             that opened or added to a position);
//   • openWithAsset(asset)  — the modal with an asset already picked (the
//                             post-trade prompt's "Add thesis" after a spot
//                             buy or an NFT buy or mint).
// ON A PHONE the first and the last open the phone's own drawer in place of the
// modal (token/phone/PhoneCreateThesis; founder, 2026-12-24: "Make the create
// thesis modal from the creat[e] flow a drawer like everything else"). Which one
// is decided as it opens, by the line the phone's pages switch on
// (usePhoneLayout), and stands until it closes.
// This provider also registers the post-trade prompt's host
// (src/lib/thesis/postTradePrompt.ts): the house toast with its two actions,
// "Add thesis" through the doors above, and "Add market", which opens the
// asset's token page with its thesis-market composer filled in.
// And one way to wait for it:
//   • whenClosed(fn)        — runs fn once this provider's modal is off the
//                             screen and nothing is held open (holdOpen,
//                             next): now when that is so, otherwise as soon
//                             as it becomes so. For an effect that would
//                             otherwise play UNDERNEATH Create Thesis: the
//                             diamond burst's layer sits under every modal,
//                             and a fill's burst
//                             (features/perps/FillDiamondFx.tsx) comes a
//                             moment after the fill has opened this one.
// And one way to be waited for:
//   • holdOpen()            — for a Create Thesis this provider did NOT
//                             open. The modal is a component, and a host
//                             other than this provider can mount an instance
//                             of its own. NO SUCH HOST IS IN THIS TREE, and
//                             nothing here calls holdOpen yet: it is the
//                             door for the post-trade prompt being built on
//                             another branch (2026-12-11), which keeps its
//                             own instance because it goes on updating what
//                             its modal was opened with. Such a host is to
//                             call holdOpen() when its modal mounts, and the
//                             function it gets back when the modal is gone;
//                             whenClosed then waits for that modal exactly
//                             as it waits for this provider's own. A host
//                             that mounts a Create Thesis and does NOT call
//                             it is not waited for: a burst that comes while
//                             its modal is open plays underneath it and is
//                             never seen.
//
// THE OPEN STATE LIVES HERE, NOT IN AppShell. The shell re-renders the whole
// feed whenever its own state changes (see the context-identity note in
// AppShell.tsx), so the modal's open/close must not be shell state. Here a
// change re-renders this provider alone: its `children` element is the same
// object between those renders, so React bails out of the subtree, and the
// context value below never changes identity (every callback is stable), so
// no consumer re-renders either.
//
// The modal module is loaded only once the modal is first opened (mount-gated,
// like AppShell's CreatePostModal), and every open mounts a FRESH instance
// (keyed per open), so nothing typed in one survives into the next.

import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { toast } from "@/lib/ui/toast";
import { registerPostTradeHost, setPendingMarket } from "@/lib/thesis/postTradePrompt";
import type { ThesisAsset, ThesisFill } from "@/lib/thesis/types";

const createThesis = warmableLazy(
  () => import("@/components/thesis/CreateThesisModal"),
  (m) => m.CreateThesisModal
);
const CreateThesisModal = createThesis.Component;
const phoneThesis = warmableLazy(
  () => import("@/components/token/phone/PhoneCreateThesis"),
  (m) => m.PhoneCreateThesis
);
const PhoneCreateThesis = phoneThesis.Component;
/** Fetches the phone's drawer ahead of the tap that opens it. */
export const warmPhoneThesis = phoneThesis.warm;

/** A modal chunk that fails to load (or a modal that throws) closes the modal
 *  with a toast instead of taking the whole shell — and the trade page the
 *  fill came from — down to the app's error page. */
class ModalBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface ThesisCompose {
  /** Open an empty Create Thesis. Ignored while it is already open. */
  openThesis: () => void;
  /** Open Create Thesis about a fill. Ignored while it is already open. */
  openFromFill: (fill: ThesisFill) => void;
  /** Open Create Thesis with `asset` already picked. Ignored while it is
   *  already open. */
  openWithAsset: (asset: ThesisAsset) => void;
  /** Run `fn` once this provider's Create Thesis is closed and no other is
   *  held open (`holdOpen`): at once when that is so, otherwise as soon as
   *  it becomes so. Opens and changes nothing. */
  whenClosed: (fn: () => void) => void;
  /** Say that a Create Thesis this provider did not open is on screen: call
   *  it when that modal mounts, and call what it returns when the modal is
   *  gone, not before (calling that twice does nothing more). Until then
   *  `whenClosed` waits. Opens and changes nothing. */
  holdOpen: () => () => void;
}

const Ctx = createContext<ThesisCompose | null>(null);

/** The Create Thesis doors, or null outside the provider (a preview route
 *  that mounts a surface without the app shell): callers no-op on null. */
export function useThesisCompose(): ThesisCompose | null {
  return useContext(Ctx);
}

interface Session {
  id: number;
  fill: ThesisFill | null;
  asset: ThesisAsset | null;
  /** The phone's drawer, not the modal. */
  phone: boolean;
}

export function ThesisComposeProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  // Read synchronously by the doors, so a second open in the same tick (a
  // fill landing while the modal is opening) is refused before any render.
  const openRef = useRef(false);
  const seq = useRef(0);
  // Where focus was when the modal opened; it goes back there on close when
  // that element is still in the document.
  const openerRef = useRef<HTMLElement | null>(null);

  const open = useCallback((fill: ThesisFill | null, asset: ThesisAsset | null) => {
    if (openRef.current) return;
    openRef.current = true;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    seq.current += 1;
    setSession({ id: seq.current, fill, asset: fill ? null : asset, phone: fill === null && phoneLayoutNow() });
  }, []);

  const openThesis = useCallback(() => open(null, null), [open]);
  const openFromFill = useCallback((fill: ThesisFill) => open(fill, null), [open]);
  const openWithAsset = useCallback((asset: ThesisAsset) => open(null, asset), [open]);

  // The post-trade prompt's host, for as long as the shell is mounted.
  const router = useRouter();
  useEffect(
    () =>
      registerPostTradeHost({
        show: (text, actions) => toast(text, { actions }),
        addThesis: (trade) => (trade.fill ? openFromFill(trade.fill) : openWithAsset(trade.asset)),
        addMarket: (market) => {
          setPendingMarket(market);
          router.push(`/launchpad?v2=${encodeURIComponent(market.mint)}`);
        },
      }),
    [openFromFill, openWithAsset, router]
  );

  const close = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = false;
    setSession(null);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }, []);

  const failed = useCallback(() => {
    close();
    toast("Couldn't open Create Thesis. Reload the page and try again.");
  }, [close]);

  // What is waiting (whenClosed). Held in a ref and run only once this
  // provider's modal is off the screen and no other instance is held open,
  // so nothing here re-renders a consumer and the waiting work starts with
  // no Create Thesis this provider knows of covering it, however the last
  // one closed (X, Escape, Post, a failure).
  const waiting = useRef<Array<() => void>>([]);
  // How many Create Thesis modals other hosts have said are on screen
  // (holdOpen). A count, not a flag: two hosts are two modals.
  const held = useRef(0);
  const runWaiting = useCallback(() => {
    if (openRef.current || held.current > 0 || waiting.current.length === 0) return;
    const run = waiting.current;
    waiting.current = [];
    for (const fn of run) {
      try {
        fn();
      } catch {
        // One waiter failing must not keep the others from running.
      }
    }
  }, []);
  const whenClosed = useCallback((fn: () => void) => {
    if (openRef.current || held.current > 0) waiting.current.push(fn);
    else fn();
  }, []);
  // This provider's own modal: after the render that removed it.
  useEffect(() => {
    if (!session) runWaiting();
  }, [session, runWaiting]);
  const holdOpen = useCallback(() => {
    held.current += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      held.current -= 1;
      // On a later turn of the event loop, not inside the caller's unmount:
      // by then the other host's modal is out of the document whatever kind
      // of effect released it, as this provider's own is when its effect
      // runs. Whether to run is decided then, so a modal opened in between
      // is waited for too.
      setTimeout(runWaiting, 0);
    };
  }, [runWaiting]);

  const value = useMemo<ThesisCompose>(
    () => ({ openThesis, openFromFill, openWithAsset, whenClosed, holdOpen }),
    [openThesis, openFromFill, openWithAsset, whenClosed, holdOpen]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {session && (
        <ModalBoundary key={session.id} onError={failed}>
          {session.phone ? (
            <PhoneCreateThesis asset={session.asset} onClose={close} />
          ) : (
            <CreateThesisModal fill={session.fill} asset={session.asset} onClose={close} />
          )}
        </ModalBoundary>
      )}
    </Ctx.Provider>
  );
}
