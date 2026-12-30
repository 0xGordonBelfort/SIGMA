// Anybody's drawer, from anywhere in the app. Founder, 2026-12-30: "that is the click flow when
// clicking on anyone's profile and any times open drawer, view positions, aka view profile and
// the option to click on whatever they see in the profile."
//
// What is open is a pile: somebody's drawer, a position of theirs over it, its chart over that,
// and so on. It is kept here, beside React, so that whatever draws a person can open them.
// PersonDrawerHost, in the app's layout, draws the pile.

import { useSyncExternalStore } from "react";
import type { Held, Position } from "./book";

export type Layer =
  | { id: number; kind: "person"; username: string }
  | { id: number; kind: "position"; username: string; position: Position; open: boolean }
  | { id: number; kind: "chart"; on: Held }
  | { id: number; kind: "tag"; ticker: string };

const NONE: readonly Layer[] = [];
let pile: readonly Layer[] = NONE;
let last = 0;
const listeners = new Set<() => void>();

function put(next: readonly Layer[]) {
  pile = next;
  for (const l of listeners) l();
}

export const bareName = (username: string): string => username.trim().replace(/^@/, "");

/** Their drawer. The one that is up already stays the one. */
export function openPerson(username: string): void {
  const name = bareName(username);
  const top = pile[pile.length - 1];
  if (!name || (top?.kind === "person" && top.username.toLowerCase() === name.toLowerCase())) return;
  put([...pile, { id: ++last, kind: "person", username: name }]);
}

export function openPosition(username: string, position: Position, open: boolean): void {
  put([...pile, { id: ++last, kind: "position", username: bareName(username), position, open }]);
}

/** The chart of what a position is on, over it: leaving it is back at the position. */
export function openChart(on: Held): void {
  put([...pile, { id: ++last, kind: "chart", on }]);
}

/** The chart a "$TICKER" in somebody's words is on (token/phone/tagIndex). */
export function openTag(ticker: string): void {
  put([...pile, { id: ++last, kind: "tag", ticker }]);
}

/** That one, and what was opened from it. */
export function closeLayer(id: number): void {
  const at = pile.findIndex((l) => l.id === id);
  if (at >= 0) put(at === 0 ? NONE : pile.slice(0, at));
}

export function closeLayers(): void {
  if (pile.length > 0) put(NONE);
}

export function useLayers(): readonly Layer[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => pile,
    () => NONE
  );
}
