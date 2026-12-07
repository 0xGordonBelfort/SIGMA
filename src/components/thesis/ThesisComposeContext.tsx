"use client";

// Create Thesis, app-wide: anything in the shell can open the modal without
// prop-drilling. Two doors:
//   • openThesis()          — an empty modal (the left-nav Create menu's
//                             "Create Thesis" item, both of its mounts);
//   • openFromFill(fill)    — the modal pre-filled from a perps fill
//                             (PerpsTicket's trade(), after the venue filled
//                             an order that opened or added to a position).
// And one way to wait for it:
//   • whenClosed(fn)        — runs fn once the modal is not on screen: now
//                             when it is closed, otherwise when it next
//                             closes. For an effect that would otherwise
//                             play UNDERNEATH it: the diamond burst's layer
//                             sits under every modal, and a fill's burst
//                             (features/perps/FillDiamondFx.tsx) comes a
//                             moment after the fill has opened this one.
//
// THE OPEN STATE LIVES HERE, NOT IN AppShell. The shell re-renders the whole
// feed whenever its own state changes (see the context-identity note in
// AppShell.tsx), so the modal's open/close must not be shell state. Here a
// change re-renders this provider alone: its `children` element is the same
// object between those renders, so React bails out of the subtree, and the
// context value below never changes identity (both callbacks are stable), so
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
import { warmableLazy } from "@/components/dock/warmableLazy";
import { toast } from "@/lib/ui/toast";
import type { ThesisFill } from "@/lib/thesis/types";

const createThesis = warmableLazy(
  () => import("@/components/thesis/CreateThesisModal"),
  (m) => m.CreateThesisModal
);
const CreateThesisModal = createThesis.Component;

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
  /** Run `fn` once Create Thesis is not on screen: at once when it is
   *  closed, otherwise after it next closes. Opens and changes nothing. */
  whenClosed: (fn: () => void) => void;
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

  const open = useCallback((fill: ThesisFill | null) => {
    if (openRef.current) return;
    openRef.current = true;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    seq.current += 1;
    setSession({ id: seq.current, fill });
  }, []);

  const openThesis = useCallback(() => open(null), [open]);
  const openFromFill = useCallback((fill: ThesisFill) => open(fill), [open]);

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

  // What is waiting for the modal to be gone (whenClosed). Held in a ref and
  // run from an effect after the render that removed the modal, so nothing
  // here re-renders a consumer and the waiting work starts with the modal
  // already off the screen, however it closed (X, Escape, Post, a failure).
  const waiting = useRef<Array<() => void>>([]);
  const whenClosed = useCallback((fn: () => void) => {
    if (openRef.current) waiting.current.push(fn);
    else fn();
  }, []);
  useEffect(() => {
    if (session || waiting.current.length === 0) return;
    const run = waiting.current;
    waiting.current = [];
    for (const fn of run) {
      try {
        fn();
      } catch {
        // One waiter failing must not keep the others from running.
      }
    }
  }, [session]);

  const value = useMemo<ThesisCompose>(() => ({ openThesis, openFromFill, whenClosed }), [openThesis, openFromFill, whenClosed]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {session && (
        <ModalBoundary key={session.id} onError={failed}>
          <CreateThesisModal fill={session.fill} onClose={close} />
        </ModalBoundary>
      )}
    </Ctx.Provider>
  );
}
