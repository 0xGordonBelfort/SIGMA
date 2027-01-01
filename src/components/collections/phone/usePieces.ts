"use client";

// The pieces of a collection, a page at a time as they are scrolled to: what has been minted,
// the newest first, or for whoever made it, before anything is, what there will be.

import { useCallback, useEffect, useRef, useState } from "react";
import type { Piece } from "@/components/diamonds/phone/types";
import type { Made } from "./made";
import { joined, pieceIn, type PieceRow } from "./pieces";

const PAGE = 24;

export interface PieceList {
  rows: readonly Piece[];
  /** How many there are in all. Null until the first answer. */
  total: number | null;
  /** The page that was asked for last did not come. */
  failed: boolean;
  /** Asks for the next page, or once more for one that did not come. */
  more: () => void;
}

const NOTHING = { rows: [] as readonly Piece[], total: null as number | null, failed: false };

/** `url`: where they are read, null for nowhere. Another `turn` reads them from the start
 *  again, and what is shown stays until that is here. `made` answers for the server. */
export function usePieces(url: string | null, turn: number, made: Made | null): PieceList {
  const [state, setState] = useState(NOTHING);
  const asking = useRef<AbortController | null>(null);

  const read = useCallback(
    (from: number) => {
      if (made) {
        const { total, items } = made.pieces(from, PAGE);
        setState((was) => ({ ...joined(from === 0 ? [] : was.rows, items.map(pieceIn), total), failed: false }));
        return;
      }
      if (!url) return;
      asking.current?.abort();
      const ask = new AbortController();
      asking.current = ask;
      fetch(`${url}?skip=${from}&take=${PAGE}`, { signal: ask.signal, headers: { accept: "application/json" } })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          return (await res.json()) as { total: number; items: PieceRow[] };
        })
        .then(
          ({ total, items }) => {
            if (!ask.signal.aborted) setState((was) => ({ ...joined(from === 0 ? [] : was.rows, items.map(pieceIn), total), failed: false }));
          },
          () => {
            if (!ask.signal.aborted) setState((was) => ({ ...was, failed: true }));
          }
        )
        .finally(() => {
          if (asking.current === ask) asking.current = null;
        });
    },
    [url, made]
  );

  useEffect(() => {
    read(0);
    return () => asking.current?.abort();
  }, [read, turn]);

  const { rows, total, failed } = state;
  const more = useCallback(() => {
    if (!asking.current && (failed || total === null || rows.length < total)) read(rows.length);
  }, [read, rows.length, total, failed]);
  return { rows, total, failed, more };
}
