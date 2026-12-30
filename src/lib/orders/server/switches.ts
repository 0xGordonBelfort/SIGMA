// Spot orders: the switches, and what is kept back for the network fee
// (`feeKeptBack`, at the end). Each switch is OFF unless its environment variable
// is exactly "1", the house rule for a switch on anything near money: a typo,
// an empty value, "true" or a variable nobody set all leave it off.
//
//   SPOT_ORDERS_ENABLED        Off stops two things: placing a new order, and
//                              the slide that fills a ready one. Both are
//                              refused by name and nothing is written.
//   SPOT_ORDERS_WATCH_ENABLED  Off stops new orders being placed (an order is
//                              only kept where it can be watched) and stops
//                              the watcher judging orders against the price:
//                              no level is looked at, no price is read,
//                              nothing becomes ready and no bell rings.
//
// Watching counts only while BOTH are "1". An order that became ready while
// its slide was refused would ring the bell for something its owner cannot
// do, so nothing is allowed to become ready where it cannot be filled.
//
//   SPOT_ORDERS_AUTOFILL_ENABLED  On, an order whose owner has allowed it is
//                              filled by itself (hand/hand.ts). Off, no
//                              permission is asked of anybody and no trade is
//                              begun: a ready order rings, and its owner slides.
//                              On only where the watcher is: at Vercel that is the
//                              live deployment and no preview, whatever is set there
//                              (they may share one database, and so one wallet's list).
//   SPOT_ORDERS_SIGNER_ID      The id Privy give Sigma's trading key. An order can
//                              fill by itself only where it is set, and the key
//                              with it (`SPOT_ORDERS_SIGNER_KEY`, which signer.ts
//                              alone reads).
//
// Off by itself, filling is the one that may be switched off at any moment: a
// trade that is out already is seen to its end, and what waits goes back to its
// owner's own slide, with one ring for each that is ready.
//
// ── WHAT A PAUSE DOES TO THE ORDERS ALREADY PLACED ──
// EVERY WAITING AND EVERY READY ORDER IS KEPT EXACTLY AS IT IS, AND IS NOT
// WATCHED. NOTHING IS CANCELLED BY A PAUSE, AND NOTHING FIRES BECAUSE OF ONE:
// NOT WHEN IT STARTS, NOT WHILE IT LASTS AND NOT WHEN IT ENDS. CANCELLING
// ALWAYS WORKS, WHATEVER IS SWITCHED OFF.
// Listing always works too, and every list carries both switches, so a screen
// can say that an order is not being watched instead of drawing it as armed.
// When the watcher comes back each order is judged against the price THEN, on
// two sightings like any other (a first one made just before a short pause
// still counts, for as long as any first one does); the price it missed while
// paused is not replayed. The one thing a pause does not stop is settling a
// slide the owner already made: its trade may be on its way, so its proof is
// still looked for, and no order is left "filling" by a pause.
//
// Read when CALLED, never when this module loads. On a host that fixes a
// deployment's settings when it is made, a changed value still needs a new
// deployment to take effect: a few minutes, which is how long a pause takes to
// begin. Pure: the gate and the self-check run it with nothing else loaded.

import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { FEE_KEPT_BACK } from "../constants";
import type { OrderSwitches } from "../ports";

export function orderSwitches(): OrderSwitches {
  const placing = process.env.SPOT_ORDERS_ENABLED === "1";
  const watching = placing && process.env.SPOT_ORDERS_WATCH_ENABLED === "1";
  return { placing, watching };
}

/** A name or a key as it was pasted: with quotes round it, it is the same one. */
export const pasted = (setting: string | undefined): string | null => setting?.trim().replace(/^["']|["']$/g, "").trim() || null;

/** May orders fill by themselves here, as far as the settings go? It takes the
 *  key as well (signer.ts). `asked`: somebody set the switch, to whatever. */
export function autofillSwitch(): { on: boolean; asked: boolean; signerId: string | null } {
  const live = process.env.VERCEL_ENV === undefined || process.env.VERCEL_ENV === "production";
  return {
    on: live && orderSwitches().watching && process.env.SPOT_ORDERS_AUTOFILL_ENABLED === "1",
    asked: !!process.env.SPOT_ORDERS_AUTOFILL_ENABLED?.trim(),
    signerId: pasted(process.env.SPOT_ORDERS_SIGNER_ID),
  };
}

/**
 * How much of its chain's coin a wallet must keep beside a limit buy, for the
 * network fee. Who pays that fee changes with Sigma's margin, so it is the
 * operator's to say, and is never written into an order or a contract:
 *
 *   SPOT_ORDERS_FEE_SOL  in SOL, on Solana
 *   SPOT_ORDERS_FEE_ETH  in ETH, on Robinhood
 *
 * "0" where Sigma pays. Left out, or no amount from 0 to 1: nothing on Robinhood
 * while the app has its fees paid there (src/lib/gas/policy.ts), and otherwise
 * what the ticket's own MAX leaves behind.
 *
 * (A trade that Sigma makes by itself is paid for by its owner's wallet, also
 * where Sigma pays for a slide: `feeBesideOrders`.)
 */
export function feeKeptBack(chain: string): number {
  const solana = chain === "solana";
  const said = (solana ? process.env.SPOT_ORDERS_FEE_SOL : process.env.SPOT_ORDERS_FEE_ETH)?.trim();
  const coins = said ? Number(said) : NaN;
  if (coins >= 0 && coins <= 1) return coins;
  if (solana) return FEE_KEPT_BACK.solana;
  return evmSponsorshipEnabled() ? 0 : FEE_KEPT_BACK.robinhood;
}

/** Solana lets no wallet keep fewer lamports than this, but none at all. */
export const WALLET_KEEPS = 890_880;

/** ... beside the orders that wait: never nothing where they fill by themselves. */
export const feeBesideOrders = (chain: keyof typeof FEE_KEPT_BACK): number => feeKeptBack(chain) || (autofillSwitch().on ? FEE_KEPT_BACK[chain] : 0);
