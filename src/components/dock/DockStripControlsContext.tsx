"use client";

// Lets the dock's CURRENT VIEW put its own control into the dock strip —
// the line that carries the view name — instead of inside its panel.
//
// Why a context rather than a prop: the strip is DockStation's and the
// control's state belongs to the module (the swaps filter is the module's
// business, not the dock's). The module publishes a node on mount and clears
// it on unmount, exactly the way a page takes over the right rail through
// RightRailOverrideContext. DockStation renders whatever is published on the
// same eye line as the name; nothing published means nothing rendered.
//
// Usage from a module:
//   const setControls = useDockStripControls();
//   useEffect(() => {
//     setControls(<MyToggle … />);
//     return () => setControls(null);
//   }, [setControls, /* anything the control closes over */]);

import { createContext, useContext, type ReactNode } from "react";

type Setter = (node: ReactNode | null) => void;

const Ctx = createContext<Setter>(() => {});

export const DockStripControlsProvider = Ctx.Provider;

/** Stable setter. Outside a dock (a module rendered somewhere else) this is
 *  a no-op, so a module never has to ask where it is mounted. */
export function useDockStripControls(): Setter {
  return useContext(Ctx);
}
