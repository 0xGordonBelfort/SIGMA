// Spot orders: what the server will and will not do RIGHT NOW, as every list
// says it. The service knows what the switches allow; this adds whether the
// watcher is really running.
//
// ── WHY THE SWITCH IS NOT ENOUGH ──
// A screen draws an order as armed only if it is being watched. With the
// switch on and the watcher's job not running (not deployed, failing at every
// look, cut off), the switch still says "watching", and the page's own looks
// keep each order's last price fresh while the page is open. The owner would
// see an armed stop, close the page, and nothing would be looking at it: the
// worst case of the honest-actions rule. So `watching` is true only while the
// watcher itself has finished a look in the last few minutes, and "could not
// ask" is "no".
//
// The answer is kept for a few seconds per process, so that a screen that
// polls does not cost a query each time. Only a good answer is kept.

import "server-only";
import { WATCHER_SILENT_AFTER_MS } from "../constants";
import type { OrderService } from "../service";
import type { OrderSystemView } from "../types";
import { networkScope } from "./assets";
import { lastLooked } from "./lease";
import { lookedName } from "./sweepLoop";

const KEEP_MS = 10_000;
let kept: { at: number; lookedAt: number | null } | null = null;

async function watcherLookedAt(now: number): Promise<number | null> {
  if (kept && now - kept.at < KEEP_MS && now >= kept.at) return kept.lookedAt;
  try {
    const lookedAt = await lastLooked(lookedName(networkScope()));
    kept = { at: now, lookedAt };
    return lookedAt;
  } catch {
    return null;
  }
}

export async function systemNow(service: Pick<OrderService, "system">): Promise<OrderSystemView> {
  const system = service.system();
  if (!system.watching) return system;
  const now = Date.now();
  const lookedAt = await watcherLookedAt(now);
  return { ...system, watching: lookedAt !== null && now - lookedAt <= WATCHER_SILENT_AFTER_MS };
}
