"use client";

// The viewer's demo switch on the CLIENT. TEMPORARY beta control
// (2026-10-19): delete this folder, src/lib/demoModeServer.ts and the call
// sites pinned by scripts/verify-beta-controls.ts to remove it.
//
// The (app) layout reads the cookie on the server and hands it in as a prop,
// so server-rendered client components and the hydrating client see the SAME
// value — no hydration mismatch, no flash of demo content.
//
// A flip applies with a FULL RELOAD, deliberately. The layout (and this
// provider) persist across soft navigation, the open room seeds its state
// once per mount, the live-chat store is module state and the dock poller
// holds its last fetch; router.refresh() would leave all of those stale.

import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from "react";
import {
  DEMO_COOKIE,
  DEMO_COOKIE_MAX_AGE_S,
  DEMO_MODE,
} from "@/lib/demoMode";

interface DemoModeValue {
  /** Demo content ON for this viewer (build ceiling AND cookie). */
  on: boolean;
  /** Render the beta header controls (demo switch + feedback pad). */
  controls: boolean;
}

const Ctx = createContext<DemoModeValue | null>(null);

export function DemoModeProvider({
  on,
  controls,
  children,
}: {
  on: boolean;
  controls: boolean;
  children: ReactNode;
}) {
  // A second tab that flipped the switch: when this tab comes back into view
  // with a cookie that no longer matches what it rendered, reload so it does
  // not keep showing the other mode.
  useEffect(() => {
    if (!DEMO_MODE) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (readDemoCookieClient() !== on) window.location.reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [on]);

  return <Ctx.Provider value={{ on, controls }}>{children}</Ctx.Provider>;
}

/** Is demo content ON for this viewer? Outside the (app) layout (dev
 *  previews, benches, cue-card review) there is no provider and the build
 *  flag decides, exactly as before. */
export function useDemoMode(): boolean {
  const c = useContext(Ctx);
  return c ? c.on : DEMO_MODE;
}

/** Non-null only where the beta header controls may render: a beta build,
 *  inside the (app) layout, signed in. */
export function useBetaControls(): { demoOn: boolean } | null {
  const c = useContext(Ctx);
  if (!c || !c.controls || !DEMO_MODE) return null;
  return { demoOn: c.on };
}

export function readDemoCookieClient(): boolean {
  try {
    return document.cookie
      .split(";")
      .some((part) => part.trim() === `${DEMO_COOKIE}=1`);
  } catch {
    return false;
  }
}

/** Flip the switch and reload. A no-op on a build without the demo flag. */
export function setDemoModeAndReload(on: boolean): void {
  if (!DEMO_MODE) return;
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${DEMO_COOKIE}=${on ? "1" : ""}; Path=/; Max-Age=${
      on ? DEMO_COOKIE_MAX_AGE_S : 0
    }; SameSite=Lax${secure}`;
  } catch {
    return;
  }
  window.location.reload();
}
