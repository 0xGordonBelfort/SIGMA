// Spot orders: the two services the routes use, with their real seams. The
// orders' own (service.ts): the database store, the server's own records of what
// an asset is, the venues' prices, what the owner's wallet holds, the chains'
// proof of a trade, and the bell. And the permission's (permit/service.ts).
//
// ── WHO FILLS A READY ORDER ──
// Its owner: they are told, and fill it with one slide signed in their own
// browser. Or, for an order whose owner has allowed it, the hand (hand/hand.ts),
// and only where all three of these say yes (`fillsHere`):
//   the switch     SPOT_ORDERS_AUTOFILL_ENABLED, off unless it is "1" (switches.ts)
//   the tables     both are there (ready.ts)
//   the key        it is set up here, can sign, and is the one its id names, as far
//                  as Privy have said (signer.ts)
// While any of them says no, no permission is asked for and no trade is begun, and
// a ready order is its owner's to slide, whatever was allowed before.
//
// ── ⚠️ THE KEY IS NOT HERE ──
// signer.ts alone reads it, and hands on a door through which one transaction at a
// time is signed, under the list that the wallet's owner wrote. Nothing that is
// wired here can move anything but by a trade that this list holds.
// scripts/verify-orders.ts pins what this file is wired to.
//
// Built once per process, on first use and not when this module loads, so
// that importing a route can never fail on a setting: a build that cannot be
// made is an error for the request that needed it, and the next one tries
// again.

import "server-only";
import { randomUUID } from "node:crypto";
import { broadcastNotification } from "@/lib/notifications";
import { orderExecutor } from "../executor";
import type { Trader } from "../hand/ports";
import { placesOn } from "../permit/places";
import { createPermitService, type PermitService } from "../permit/service";
import { createOrderService, type OrderService } from "../service";
import { createAssetResolver, networkScope } from "./assets";
import { createCoinReader } from "./coins";
import { createFillEvidence } from "./evidence";
import { createPermitOwner } from "./permitOwner";
import { createPrismaPermitStore, createPrismaTryStore } from "./permitStore";
import { createPriceReader } from "./prices";
import { createPrismaOrderStore } from "./prismaStore";
import { createPurseReader } from "./purse";
import { fillsReady } from "./ready";
import { keyChecked, privyDoor } from "./signer";
import { autofillSwitch, orderSwitches } from "./switches";
import { createRobinhoodTrader } from "./tradeEvm";
import { createSolanaTrader } from "./tradeSolana";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Are orders filled here whose owner has allowed it? Asked at every use. */
const fillsHere = (): boolean => autofillSwitch().on && fillsReady() && privyDoor() !== null;

/** Waits until Privy have been asked whose key it is: that answer is part of
 *  `fillsHere`. Nothing is asked while nothing fills. */
export async function fillsKnown(): Promise<void> {
  if (fillsHere()) await keyChecked();
}

/**
 * What keeps orders from filling by themselves although the switch for that is set.
 * For the watcher's log: settings by their names, never what is in them. Null:
 * nothing does, or nobody asked for it.
 */
export function fillsNot(): string | null {
  const { on, asked, signerId } = autofillSwitch();
  if (!asked || fillsHere()) return null;
  if (!on) return 'SPOT_ORDERS_AUTOFILL_ENABLED counts where it is exactly "1", on the live deployment, with SPOT_ORDERS_ENABLED and SPOT_ORDERS_WATCH_ENABLED';
  if (!fillsReady()) return "the tables SpotOrderPermit and SpotOrderTry are not there";
  if (!signerId) return "SPOT_ORDERS_SIGNER_ID is not set";
  return "SPOT_ORDERS_SIGNER_KEY is not set, is not a key, or is not the one that SPOT_ORDERS_SIGNER_ID names";
}

interface Services {
  orders: OrderService;
  permits: PermitService;
}
let built: Services | null = null;

function services(): Services {
  if (built) return built;
  const store = createPrismaOrderStore();
  const permits = createPermitService({
    on: fillsHere,
    door: privyDoor,
    store: createPrismaPermitStore(),
    coins: createCoinReader(),
    owner: createPermitOwner(store, networkScope()),
    places: placesOn,
    now: Date.now,
    newId: randomUUID,
    sleep,
  });
  const traders = new Map<string, Trader>([
    ["solana", createSolanaTrader({ door: privyDoor })],
    ["robinhood", createRobinhoodTrader({ door: privyDoor })],
  ]);
  const tries = createPrismaTryStore();
  const orders = createOrderService({
    store,
    assets: createAssetResolver(),
    prices: createPriceReader(),
    purses: createPurseReader(),
    evidence: createFillEvidence(),
    executor: orderExecutor({ announce: broadcastNotification, away: fillsHere }),
    // (`witness`, others to ask about a stock's price: there are none yet.)
    // Handed over with the switch off as well: a trade that is out by then is seen
    // to its end, and one that came to nothing is known by its name. None is begun.
    // (Where its table is not there, none ever was.)
    hand: {
      on: fillsHere,
      permits: permits.book,
      trader: (chain) => traders.get(chain) ?? null,
      tries: { ...tries, of: async (ids) => (fillsReady() ? tries.of(ids) : new Map()) },
      sleep,
      random: Math.random,
    },
    // Handed over as a function: the service reads the switches at each call.
    switches: orderSwitches,
    scope: networkScope(),
    now: Date.now,
    // A fill's claim: a random token nobody can guess.
    newToken: () => randomUUID(),
  });
  built = { orders, permits };
  return built;
}

export const getOrderService = (): OrderService => services().orders;

/** Null where its tables are not there: nothing was ever allowed, and there is
 *  nothing to turn off. */
export const getPermitService = (): PermitService | null => (fillsReady() ? services().permits : null);
