"use client";

// clearUserLocalState — wipe every per-user browser-storage key.
//
// WHY THIS EXISTS
// No `sigma:*` storage key is scoped to a user id, and nothing used to clear
// them when the session changed. Because this app has a first-class account
// SWITCHER (not just sign-out), account B routinely inherited account A's
// browser state in the same browser:
//
//   sigma:quickbuy          armed one-click spend amount + autoApprove  ← money
//   sigma:tradePresets:v1   buy size, slippage, Sniper Mode
//   sigma:wallet            A's connected wallet shown as B's own
//   sigma:heart:<id>        filled hearts + the 1h lockout
//   sigma:dex-favorites     watchlist / stars
//   sigma:dex-boosts        the trending/boost carousel
//   sigma:liquidityReposts  A's authored posts injected into B's timeline
//   sigma:ref               referrer attribution (sessionStorage)
//   plus pending on-chain signature stashes, dock config and live-room
//   broadcast toggles.
//
// The quickbuy one is the reason this is a correctness fix and not a polish
// item: an armed one-click BUY amount carried into a different account.
//
// Design: prefix sweep rather than an explicit key list, so a key added later
// is cleared automatically instead of silently becoming the next leak. Only
// the `sigma:` namespace is touched — third-party storage (Privy, Supabase's
// own auth keys) is left alone, since Supabase manages its own lifecycle.
//
// DELIBERATELY NOT SWEPT: `sigmabeta.*` (beta feedback notes, their draft and
// the pad's open flag; src/lib/beta/feedbackNotes.ts). The prefix is a
// different string, not a sub-namespace, so `startsWith("sigma:")` never
// matches it. Notes typed during a tester or investor session must survive a
// mid-demo sign-out or account switch; each note records who typed it
// instead. Do not widen PREFIX to "sigma" without carving them out.
//
// NOR `sigma-payment:*` (lib/payments/keptPayment.ts): a payment that left the
// wallet and is not on the account yet. It is kept under that wallet's own
// address, and only the account that has the wallet can finish it.

import { clearAgents } from "@/features/perps/client/agentStore";

const PREFIX = "sigma:";

function sweep(store: Storage): number {
  const doomed: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(PREFIX)) doomed.push(k);
  }
  for (const k of doomed) store.removeItem(k);
  return doomed.length;
}

/**
 * Clear all per-user browser state. Call on sign-out AND on account switch —
 * a switch changes the acting user just as much as a sign-out does.
 *
 * Returns the number of keys removed (handy for logging/tests). Safe to call
 * during SSR (no-op) and never throws: storage can be unavailable in private
 * mode, and a failure here must not block the sign-out redirect.
 */
export function clearUserLocalState(): number {
  if (typeof window === "undefined") return 0;
  let removed = 0;
  try {
    removed += sweep(window.localStorage);
  } catch {
    /* private mode / quota — best effort */
  }
  try {
    removed += sweep(window.sessionStorage);
  } catch {
    /* ditto */
  }
  // Perps agent keys live in IndexedDB, not storage: a key left behind would
  // let the next person here trade the last tester's test account. Async and
  // best effort (the perps hook also clears its tester's key on sign-out).
  void clearAgents().catch(() => {});
  return removed;
}
