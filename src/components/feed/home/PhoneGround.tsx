"use client";

// PhoneGround — on a phone, the DEX page stands on the sign-in flow's black.
//
// Founder 2026-12-23, comparing pages on his phone: "I think we went darker
// with the sign in flow background. Let's match those pages as far as
// background color." The sign-in flow's ground is pure black
// (signin/front.module.css, signin/tokens.ts BASE_CLASS). The app's own
// ground is a green-black (#0e100e, the body's `bg-ink-900` as TwoToneTheme
// repaints it), which reads greyer beside it.
//
// Phones only, and only while the page that mounts this is up: the body's
// colour is set while this is mounted and put back when it leaves, so the
// desktop app and every page not yet redesigned for a phone keep the ground
// they have. The page's own content paints nothing behind itself, so the
// body's colour IS its ground (and the strip a phone shows when a page is
// pulled past its end, which is the root element's).
//
// ⚠️ IT HAS TO BE SET AS `!important`. TwoToneTheme repaints the ink scale
// with `!important` rules, and a plain inline colour loses to those: set
// without it, the body kept its #0e100e and only the root element changed.
//
// The token page (token/phone/PhoneTokenPage) stands on the same black.

import { useEffect } from "react";

/** The sign-in flow's ground. */
export const PHONE_GROUND = "#000000";

const PROP = "background-color";

export function PhoneGround() {
  useEffect(() => {
    const nodes = [document.body, document.documentElement];
    const before = nodes.map((n) => ({
      value: n.style.getPropertyValue(PROP),
      priority: n.style.getPropertyPriority(PROP),
    }));
    for (const n of nodes) n.style.setProperty(PROP, PHONE_GROUND, "important");
    return () => {
      nodes.forEach((n, i) => {
        if (before[i].value) n.style.setProperty(PROP, before[i].value, before[i].priority);
        else n.style.removeProperty(PROP);
      });
    };
  }, []);
  return null;
}
