"use client";

// Where a drawer goes that is opened from another one. From a page it goes on the page's body.
// Somebody's drawer (PersonLayers) is a layer of its own over whatever it was opened from, and
// what is opened there has to stand inside it.

import { createContext, useContext } from "react";

const Root = createContext<HTMLElement | null>(null);

export const LayerRoot = Root.Provider;

/** For what is only ever drawn after a tap: the server has no body. */
export function usePortalRoot(): HTMLElement {
  return useContext(Root) ?? document.body;
}
