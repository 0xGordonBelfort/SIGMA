"use client";

// The page a chat on the phone stands on: its head and what is pinned over the messages, the box
// to write in under them, and the room chat's doodles behind. A conversation (messages/phone) and
// a frat's room draw their own messages in it.
//
// The messages hang from the foot of the page (chat.module.css .scroll, `column-reverse`). So the
// newest is there from the first moment, it stays there as more is said, as a picture loads and as
// the keyboard comes up, and older ones go in over them without moving what is read. Safari keeps
// no place by itself when something on a page grows, and this it does.

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Loader2 } from "lucide-react";
import { SPACE_TILE_URI } from "@/components/chat/spaceTile";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useSeen } from "@/components/token/phone/useKeyboardRoom";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import s from "./chat.module.css";
import { useSwipeBack } from "./useSwipeBack";

export interface ChatShellHandle {
  /** To the newest message. */
  toEnd: () => void;
  /** To that message, which lights up once it is there. False: it is not among them. */
  jumpTo: (id: string) => boolean;
  /** A word about what was just done, for a moment ("Copied"). The app's own (lib/ui/toast) would
   *  stand on the box, or behind the keyboard. */
  say: (words: string) => void;
}

/** What there is of the chat over its first message. */
export interface ChatOlder {
  more: boolean;
  loading: boolean;
  /** The last page asked for did not come. */
  failed: boolean;
  load: () => void;
}

/** A keyboard is at least this much of a screen. */
const KEYBOARD_PX = 80;
/** This near the newest, the reader is at it. */
const AT_END_PX = 40;
const SAID_MS = 2_600;

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ChatShell({
  ref,
  label,
  head,
  pinned,
  foot,
  older,
  onBack,
  children,
}: {
  ref?: Ref<ChatShellHandle>;
  /** Whose chat it is, for a screen reader. */
  label: string;
  /** ChatHead. */
  head: ReactNode;
  /** PinnedBar. */
  pinned?: ReactNode;
  /** Composer, or what stands in its place. */
  foot: ReactNode;
  older?: ChatOlder;
  /** What a swipe from the left edge does: what the head's own button does. */
  onBack?: () => void;
  /** The messages, oldest first: DayLine, NoticeLine and Bubble. Or the one thing that stands in
   *  the middle while there are none (ChatMiddle). */
  children: ReactNode;
}) {
  const page = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const { room, top } = useSeen();
  const typing = room > KEYBOARD_PX;
  useSwipeBack(page, onBack);

  /** A message the reader has gone up to, and how far its top is from the newest's foot. */
  const held = useRef<{ row: HTMLElement; from: number } | null>(null);
  const hold = useCallback(() => {
    const box = scroller.current;
    const rows = list.current;
    held.current = null;
    if (!box || !rows || box.scrollTop > -AT_END_PX) return;
    // The lowest one whose top is in sight.
    const edge = rows.offsetHeight + box.scrollTop - (under.current?.offsetHeight ?? 0);
    let lo = 0;
    let hi = rows.children.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if ((rows.children[mid] as HTMLElement).offsetTop < edge) lo = mid;
      else hi = mid - 1;
    }
    const row = rows.children[lo] as HTMLElement | undefined;
    if (row) held.current = { row, from: rows.offsetHeight - row.offsetTop };
  }, []);

  const sliding = useRef<Animation | null>(null);
  /** The messages are in their new place already, and come there from `by` px further down. */
  const slide = useCallback((by: number, ms: number) => {
    const rows = list.current;
    if (!rows || by === 0 || calm()) return;
    const still = sliding.current?.playState === "running" ? new DOMMatrixReadOnly(getComputedStyle(rows).transform).m42 : 0;
    sliding.current?.cancel();
    sliding.current = rows.animate([{ transform: `translateY(${still + by}px)` }, { transform: "none" }], { duration: ms, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }, []);
  /** To another place in the chat. Not the browser's own smooth scrolling: that goes on to where
   *  the place was, while a message, a picture or an older page comes in. */
  const go = useCallback(
    (to: number) => {
      const box = scroller.current;
      if (!box) return;
      const was = box.scrollTop;
      box.scrollTop = to;
      const far = box.clientHeight;
      slide(Math.max(-far, Math.min(far, box.scrollTop - was)), 280);
      hold();
    },
    [hold, slide]
  );

  useLayoutEffect(() => {
    const at = page.current;
    const box = scroller.current;
    const rows = list.current;
    if (!at || !box || !rows || !over.current || !under.current) return;
    let tall = rows.offsetHeight;
    let newest = rows.lastElementChild;
    const read = () => {
      at.style.setProperty("--chat-over", `${over.current?.offsetHeight ?? 0}px`);
      at.style.setProperty("--chat-under", `${under.current?.offsetHeight ?? 0}px`);
      const grew = rows.offsetHeight - tall;
      const came = rows.lastElementChild !== newest && newest?.isConnected === true;
      tall = rows.offsetHeight;
      newest = rows.lastElementChild;
      const was = held.current;
      if (was?.row.isConnected) {
        const more = rows.offsetHeight - was.row.offsetTop - was.from;
        if (more !== 0) box.scrollTop -= more;
        was.from += more;
      } else if (came && grew > 0 && grew < box.clientHeight) {
        // Something was said: the rest makes room for it, and does not jump.
        slide(grew, 190);
      }
    };
    read();
    const ro = new ResizeObserver(read);
    for (const el of [rows, over.current, under.current]) ro.observe(el, { box: "border-box" });
    return () => ro.disconnect();
  }, [slide]);

  const [said, setSaid] = useState<string | null>(null);
  const quiet = useRef(0);
  useEffect(() => () => window.clearTimeout(quiet.current), []);

  useImperativeHandle(ref, () => ({
    toEnd: () => go(0),
    say: (words) => {
      window.clearTimeout(quiet.current);
      setSaid(words);
      quiet.current = window.setTimeout(() => setSaid(null), SAID_MS);
    },
    jumpTo: (id) => {
      const box = scroller.current;
      const rows = list.current;
      const row = [...(rows?.children ?? [])].find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.line === id);
      if (!box || !rows || !row) return false;
      // Its middle to the middle of what is seen of the messages, both from the foot.
      const middle = (box.clientHeight - (over.current?.offsetHeight ?? 0) + (under.current?.offsetHeight ?? 0)) / 2;
      go(middle - (rows.offsetHeight - row.offsetTop - row.offsetHeight / 2));
      const lit = "rgba(74, 222, 128, 0.17)";
      row.animate([{ background: "transparent" }, { background: lit, offset: 0.25 }, { background: lit, offset: 0.6 }, { background: "transparent" }], { duration: 1_700 });
      return true;
    },
  }));

  const { more = false, loading = false, failed = false, load } = older ?? {};
  const next = useRef(load);
  useEffect(() => {
    next.current = load;
  });
  useEffect(() => {
    const node = first.current;
    if (!node || !more || loading || failed) return;
    const io = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && next.current?.(), { root: scroller.current, rootMargin: "600px 0px 0px" });
    io.observe(node);
    return () => io.disconnect();
  }, [more, loading, failed]);

  return (
    <section ref={page} className={cn(inter.variable, s.page, typing && s.typing)} style={typing ? { top, bottom: room } : undefined} aria-label={label}>
      <PhoneGround />
      <div className={s.wall} style={{ backgroundImage: SPACE_TILE_URI }} aria-hidden="true" />
      <div ref={scroller} className={s.scroll} onScroll={hold}>
        <div ref={list} className={s.list} role="log" aria-label="Messages">
          {more ? (
            <div ref={first} className={s.older}>
              {failed ? (
                <button type="button" onClick={load}>
                  Couldn&rsquo;t load. Tap to try again
                </button>
              ) : loading ? (
                <Loader2 size={18} className="animate-spin" aria-label="Loading" />
              ) : null}
            </div>
          ) : null}
          {children}
        </div>
      </div>
      <div ref={over} className={s.over}>
        {head}
        {pinned}
      </div>
      <div ref={under} className={s.under}>
        <div className={s.say} role="status">
          {said ? <p>{said}</p> : null}
        </div>
        {foot}
      </div>
      <ScrollLock />
    </section>
  );
}

/** In the middle of the page while there are no messages: EmptyList, ReadAgain. */
export function ChatMiddle({ children }: { children: ReactNode }) {
  return <div className={s.middle}>{children}</div>;
}

const WAIT = [
  { mine: false, wide: 56 },
  { mine: false, wide: 40 },
  { mine: true, wide: 48 },
  { mine: false, wide: 64 },
  { mine: true, wide: 34 },
  { mine: true, wide: 52 },
  { mine: false, wide: 44 },
];

/** Messages still to come. */
export function ChatWaiting() {
  return (
    <div className={s.waiting} role="status" aria-label="Loading">
      {WAIT.map(({ mine, wide }, i) => (
        <span key={i} className={cn(s.waitLine, mine && s.waitMine)} style={{ width: `${wide}%` }} />
      ))}
    </div>
  );
}
