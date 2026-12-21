"use client";

// Inside it, a click on a same-site link loads that page in full instead of
// letting Next swap it in place. The (app) layout wraps the public pages
// (/terms, /support) in it for an account its consent or onboarding gate is
// holding: a layout is not rendered again by an in-app navigation, so a link
// followed in place from there would reach the app without either gate
// running. A full load runs the layout, and both gates, again.
import type { MouseEvent, ReactNode } from "react";

export function FullPageLinks({ children }: { children: ReactNode }) {
  function onClickCapture(e: MouseEvent<HTMLDivElement>) {
    // New tabs and windows are full loads already.
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement)) return;
    if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const url = new URL(link.href, window.location.href);
    // mailto: and other sites leave the app anyway.
    if (url.origin !== window.location.origin) return;
    // A jump within this page stays a jump.
    const here = window.location;
    if (url.hash && url.pathname === here.pathname && url.search === here.search) return;
    e.preventDefault();
    e.stopPropagation();
    window.location.assign(url.href);
  }
  return (
    <div className="contents" onClickCapture={onClickCapture}>
      {children}
    </div>
  );
}
