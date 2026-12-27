"use client";

import { useCallback, useEffect, useState } from "react";

export interface Answer<T> {
  data: T | null;
  failed: boolean;
  again: () => void;
}

/** How long after the first, the second and every later read that got nothing. */
const RETRY_MS = [4_000, 12_000, 30_000];

/** What `read` answers, again whenever it changes and, with `every`, that often while the
 *  page is in view. The last answer stands until there is another, or until it is about
 *  something else (`of`). */
export function useAnswer<T>(of: string, read: (() => Promise<T>) | null, every = 0): Answer<T> {
  const [state, setState] = useState<{ of: string; data: T | null; failed: boolean }>({ of, data: null, failed: false });
  const [turn, setTurn] = useState(0);
  const shown = state.of === of ? state : { of, data: null, failed: false };
  if (shown !== state) setState(shown);
  useEffect(() => {
    if (!read) return;
    let live = true;
    let timer = 0;
    let lost = 0;
    const askIn = (ms: number) => {
      timer = window.setTimeout(() => (document.hidden ? askIn(ms) : ask()), ms);
    };
    const ask = () => {
      read().then(
        (data) => {
          if (!live) return;
          lost = 0;
          setState({ of, data, failed: false });
          if (every > 0) askIn(every);
        },
        () => {
          if (!live) return;
          setState((was) => (was.of === of ? { ...was, failed: true } : was));
          askIn(RETRY_MS[Math.min(lost++, RETRY_MS.length - 1)]);
        }
      );
    };
    ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [of, read, every, turn]);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  return { data: shown.data, failed: shown.failed, again };
}
