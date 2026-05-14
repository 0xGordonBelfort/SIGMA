// Client-side hook for detecting which Platform a Sigma user is on.
//
// What this is for
// ----------------
// `src/lib/pricing.ts` exports a `Platform` enum ("web" | "ios" |
// "android") that we use to decide whether to surface the marked-up
// in-app-store pricing. This hook is the canonical way to read that
// platform at runtime in any client component.
//
// How detection works
// -------------------
// 1. Native wrapper signal (preferred): if our iOS / Android shell is
//    present, it injects a global `window.__SIGMA_NATIVE_PLATFORM__`
//    flag set to "ios" or "android" before the WebView loads the app.
//    This is the most reliable signal because it survives spoofed
//    user-agents and embedded browsers.
//
// 2. User-agent fallback: when the native flag is missing we sniff
//    `navigator.userAgent`. We deliberately treat mobile *web* (Safari
//    on iPhone, Chrome on Android) as Platform="web" — the only thing
//    that should trigger the higher pricing is the actual in-app
//    wrapper, since that's the only context where we're forced through
//    Apple Pay / Google Play Billing.
//
//    BUT — we still want a cheap way to test the mobile pricing surface
//    in the browser. So the hook respects a localStorage override
//    (`sigma_force_platform`) and a `?forcePlatform=ios` query param.
//    Both are dev-only escape hatches.
//
// Server-side note
// ----------------
// SSR and route handlers can't see `window`, so they default to "web".
// Pricing-aware components mount client-side and re-render once the
// platform is detected on the first effect — until then they show the
// web price, which is the safer default for new visitors.

"use client";

import { useEffect, useState } from "react";
import type { Platform } from "@/lib/pricing";

/**
 * Augment the global `Window` to make TypeScript happy when we read
 * the native bridge flag. The native shell sets this string before
 * loading the page; missing/undefined means we're in a normal browser.
 */
declare global {
  interface Window {
    __SIGMA_NATIVE_PLATFORM__?: "ios" | "android";
  }
}

const STORAGE_KEY = "sigma_force_platform";

/** Read the user-agent and best-guess the platform without the
 *  native bridge. Falls back to "web" for anything ambiguous. */
function detectFromUserAgent(): Platform {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent || "";
  // Native iOS / Android shells typically inject a "SigmaApp/<ver>"
  // token into the user-agent string. We check for that first because
  // it's the wrapper-specific signal — plain mobile Safari / Chrome
  // should NOT bump the price.
  if (/SigmaApp\/[\d.]+/.test(ua)) {
    if (/Android/.test(ua)) return "android";
    if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  }
  return "web";
}

/** Read a developer override from localStorage (`sigma_force_platform`)
 *  or the URL (`?forcePlatform=ios|android|web`). Returns null when
 *  no override is set. */
function readDevOverride(): Platform | null {
  if (typeof window === "undefined") return null;
  // URL takes precedence so a teammate can share a "force iOS pricing"
  // link without having to mess with localStorage on the other end.
  try {
    const url = new URL(window.location.href);
    const q = url.searchParams.get("forcePlatform");
    if (q === "ios" || q === "android" || q === "web") return q;
  } catch {
    // URL constructor can throw on weird hashes; fall through.
  }
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === "ios" || v === "android" || v === "web") return v;
  } catch {
    // localStorage can throw under privacy-mode quirks; ignore.
  }
  return null;
}

/**
 * React hook that returns the current Platform. Always returns "web"
 * on the very first render (SSR + initial mount) so we never flicker
 * a higher price for a split second on the web; the actual platform
 * is committed in the first effect.
 */
export function usePlatform(): Platform {
  const [platform, setPlatform] = useState<Platform>("web");

  useEffect(() => {
    // 1. Dev override wins so we can preview the mobile paywall in
    //    the browser without launching a native build.
    const override = readDevOverride();
    if (override) {
      setPlatform(override);
      return;
    }
    // 2. Native bridge — if it's set, trust it.
    if (typeof window !== "undefined" && window.__SIGMA_NATIVE_PLATFORM__) {
      setPlatform(window.__SIGMA_NATIVE_PLATFORM__);
      return;
    }
    // 3. Fall back to user-agent sniffing.
    setPlatform(detectFromUserAgent());
  }, []);

  return platform;
}
