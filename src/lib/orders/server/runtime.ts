// Spot orders: the service the routes use, with its real seams. The database
// store, the server's own records of what an asset is, the venues' prices, what
// the owner's wallet holds, the chains' proof of a trade, and the bell.
//
// ── ⚠️ WHAT IS NOT HERE, AND MUST NOT BE ──
// No key, no signer, and no second way to handle a reached level. The one
// executor is `notify`: the owner is told, and the owner fills the order with
// one slide signed in their own browser. Who signs while the owner is away is
// the founder's decision (docs/spot-orders-design-2026-12-23.md, section 8);
// until it is made nothing is wired here that could, and
// scripts/verify-orders.ts fails if this file is ever wired to anything else.
//
// Built once per process, on first use and not when this module loads, so
// that importing a route can never fail on a setting: a build that cannot be
// made is an error for the request that needed it, and the next one tries
// again.

import "server-only";
import { randomUUID } from "node:crypto";
import { broadcastNotification } from "@/lib/notifications";
import { notifyExecutor } from "../executor";
import { createOrderService, type OrderService } from "../service";
import { createAssetResolver, networkScope } from "./assets";
import { createFillEvidence } from "./evidence";
import { createPriceReader } from "./prices";
import { createPrismaOrderStore } from "./prismaStore";
import { createPurseReader } from "./purse";
import { orderSwitches } from "./switches";

let service: OrderService | null = null;

export function getOrderService(): OrderService {
  if (service) return service;
  service = createOrderService({
    store: createPrismaOrderStore(),
    assets: createAssetResolver(),
    prices: createPriceReader(),
    purses: createPurseReader(),
    evidence: createFillEvidence(),
    executor: notifyExecutor({ announce: broadcastNotification }),
    // Handed over as a function: the service reads the switches at each call.
    switches: orderSwitches,
    scope: networkScope(),
    now: Date.now,
    // A fill's claim: a random token nobody can guess.
    newToken: () => randomUUID(),
  });
  return service;
}
