// Spot orders: the one door to Privy, and the only file that holds Sigma's
// trading key.
//
// ── WHAT THIS KEY IS ──
// It opens nothing by itself. A wallet takes its word only where the wallet's
// owner has put it on, and only for the trades on the list that they signed
// with it (permit/types.ts). It has no wallet and no money of its own.
//
//   SPOT_ORDERS_SIGNER_KEY   the key, as Privy's dashboard shows it once
//   SPOT_ORDERS_SIGNER_ID    its id there (switches.ts)
//
// Read when it is first needed and kept in this process. It is never written
// down, never logged and never part of an answer: what is said of a call that
// went wrong is Privy's own code, or a status.
//
// ── ⚠️ WHAT IS NOT HERE, AND MUST NOT BE ──
// Nothing that signs a message, a hash or typed data, nothing that sends for a
// wallet, and nothing that changes who may sign for one. An order needs one
// transaction signed and handed back, and these are all the calls that takes.
// Anything else would be signed past the list.

import "server-only";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { APIError, generateAuthorizationSignature, type PrivyClient } from "@privy-io/node";
import { getAddress } from "viem";
import { privyForOrders } from "@/lib/privy/server";
import type { PrivyDoor, PrivyWallet, Said } from "../permit/ports";
import { NOTHING } from "../permit/rules";
import { settleWithin } from "./pricesDecide";
import { autofillSwitch, pasted } from "./switches";

/** How long one call may take. */
const CALL_MS = 4_500;
/** A question or a signature that came to nothing this quickly is asked once
 *  more. (Never a list: sent twice, the second could land on top of a newer.) */
const AGAIN_WITHIN_MS = 1_500;
const AGAIN_AFTER_MS = 250;
/** How long the question whose key it is may take (a list waits for the answer),
 *  and when it is asked again where there was none. */
const WHOSE_MS = 1_500;
const WHOSE_AGAIN_MS = 60_000;
/** How long a request signed here can be used. */
const SIGNED_FOR_MS = 60_000;

/** Codes that say the key, or the owner's signature, is not taken for this. */
const NO_RIGHT = new Set([
  "missing_or_empty_authorization_header",
  "zero_correct_authorization_signatures",
  "insufficient_correct_authorization_signatures",
  "incorrect_quantity_of_authorization_signatures",
  "no_valid_user_session_keys",
  "user_session_keys_expired",
  "mfa_required",
]);
/** ... and that it is worth asking again. */
const LATER = new Set(["request_expired", "too_many_requests"]);

const CODE = /^[A-Za-z0-9_.-]{1,60}$/;

/** What an error of the kit's says of the call. */
export function troubleOf(e: unknown): Extract<Said<never>, { ok: false }> {
  const no = (trouble: Extract<Said<never>, { ok: false }>["trouble"], said: string) => ({ ok: false as const, trouble, said });
  if (!(e instanceof APIError) || e.status === undefined) {
    const name = (e as { name?: unknown } | null)?.name;
    return no("later", typeof name === "string" && CODE.test(name) ? name : "no answer");
  }
  const { status } = e as { status: number };
  const code = (e.error as { code?: unknown } | null | undefined)?.code;
  const its = typeof code === "string" && CODE.test(code) ? code : null;
  const said = its ?? `status ${status}`;
  if (its === "policy_violation") return no("refused", said);
  if (its !== null && NO_RIGHT.has(its)) return no("no-right", said);
  if ((its !== null && LATER.has(its)) || status === 408 || status === 429 || status >= 500) return no("later", said);
  // Without a word of theirs, a plain "not you" is one about the key.
  if (its === null && (status === 401 || status === 403)) return no("no-right", said);
  return no("wrong", said);
}

export interface DoorKey {
  signerId: string;
  /** PKCS8 in base64, with or without what Privy's dashboard puts in front. */
  key: string;
}

/** Can it sign at all? */
function works(key: string): boolean {
  try {
    return generateAuthorizationSignature({ authorizationPrivateKey: key, input: new Uint8Array([1, 2, 3]) }).length > 0;
  } catch {
    return false;
  }
}

/** The half of a key that is no secret, as Privy write it: base64, with nothing
 *  around it. (In front of the key itself is one of the two words that their kit
 *  takes away as well, or none.) */
function publicHalf(key: string): string {
  const its = createPrivateKey({ key: Buffer.from(key.replace(/^wallet-(auth|api):/, ""), "base64"), format: "der", type: "pkcs8" });
  return createPublicKey(its).export({ format: "der", type: "spki" }).toString("base64");
}
const bare = (written: string) => written.replace(/-----[A-Z ]+-----|\s/g, "");

/** The door, or null where the key is none. */
export function createPrivyDoor(client: PrivyClient, { signerId, key }: DoorKey, callMs = CALL_MS): PrivyDoor | null {
  if (!works(key)) return null;
  const itself = () => ({ authorization_context: { authorization_private_keys: [key] }, request_expiry: Date.now() + SIGNED_FOR_MS });

  async function once<T>(work: () => Promise<T>, ms = callMs): Promise<Said<T>> {
    const did = await settleWithin(async (): Promise<Said<T>> => {
      try {
        return { ok: true, value: await work() };
      } catch (e) {
        return troubleOf(e);
      }
    }, ms);
    return did.ok ? did.value : { ok: false, trouble: "later", said: did.kind };
  }
  /** For what may be asked twice. */
  async function ask<T>(work: () => Promise<T>): Promise<Said<T>> {
    const at = Date.now();
    const first = await once(work);
    if (first.ok || first.trouble !== "later" || first.said === "too_many_requests" || Date.now() - at > AGAIN_WITHIN_MS) return first;
    await new Promise((done) => setTimeout(done, AGAIN_AFTER_MS));
    return once(work);
  }
  /** Null where there is no such thing there. */
  const orNone = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof APIError && e.status === 404) return null;
      throw e;
    }
  };

  return {
    signerId,

    itsOwn: () =>
      once(async () => {
        const its = await orNone(() => client.keyQuorums().get(signerId));
        // (And enough by itself there: one that needs a second signature signs nothing.)
        return its && (its.authorization_threshold ?? 1) <= 1 && its.authorization_keys.some((k) => bare(k.public_key) === publicHalf(key));
      }, WHOSE_MS),

    walletAt: (address) =>
      ask(() =>
        orNone(async (): Promise<PrivyWallet> => {
          const w = await client.wallets().getWalletByAddress({ address: address.startsWith("0x") ? getAddress(address) : address });
          return {
            id: w.id,
            ownerId: w.owner_id ?? null,
            signers: (w.additional_signers ?? []).map((s) => ({ id: s.signer_id, lists: [...(s.override_policy_ids ?? [])] })),
          };
        })
      ),

    newList: (chain, ownerId, idempotencyKey) =>
      ask(async () => {
        const made = await client.policies().create({
          version: "1.0",
          name: "Sigma orders",
          chain_type: chain === "solana" ? "solana" : "ethereum",
          owner_id: ownerId,
          rules: [NOTHING] as never,
          idempotency_key: idempotencyKey,
        });
        return made.id;
      }),

    writeList: (listId, rules, signature, expiry) =>
      once(async () => {
        const kept = await client.policies().update(listId, {
          rules: rules as never,
          authorization_context: { signatures: [signature] },
          request_expiry: expiry,
        });
        return kept.rules as unknown;
      }),

    list: (listId) =>
      ask(() =>
        orNone(async () => {
          const its = await client.policies().get(listId);
          return { ownerId: its.owner_id ?? null, rules: its.rules as unknown };
        })
      ),

    signSolana: (walletId, transaction) =>
      ask(async () => {
        const { data } = await client.wallets().rpc(walletId, {
          method: "signTransaction",
          params: { transaction, encoding: "base64" },
          ...itself(),
        });
        return data.signed_transaction;
      }),

    signRobinhood: (walletId, tx) =>
      ask(async () => {
        const hex = (n: bigint | number) => `0x${n.toString(16)}`;
        const { data } = await client.wallets().rpc(walletId, {
          method: "eth_signTransaction",
          params: {
            transaction: {
              type: 2,
              chain_id: tx.chainId,
              to: tx.to,
              value: hex(tx.value),
              data: tx.data,
              nonce: tx.nonce,
              gas_limit: hex(tx.gas),
              max_fee_per_gas: hex(tx.maxFeePerGas),
              max_priority_fee_per_gas: hex(tx.maxPriorityFeePerGas),
            },
          },
          ...itself(),
        });
        return data.signed_transaction;
      }),
  };
}

/** What was made of the settings, so that a key that is none is tried once. */
let kept: { signerId: string; key: string; door: PrivyDoor | null; asking: Promise<void> | null; askAt: number } | null = null;

/** Null where the key, its id or Privy itself is not set up here, or the key is
 *  known to be another one's (`keyChecked`). */
export function privyDoor(): PrivyDoor | null {
  const { signerId } = autofillSwitch();
  const key = pasted(process.env.SPOT_ORDERS_SIGNER_KEY);
  const client = signerId && key ? privyForOrders() : null;
  if (!signerId || !key || !client) return null;
  if (kept?.signerId !== signerId || kept.key !== key) {
    const door = createPrivyDoor(client, { signerId, key });
    if (door === null) console.error("[orders] SPOT_ORDERS_SIGNER_KEY is not a key that can sign: no order fills by itself");
    kept = { signerId, key, door, asking: null, askAt: 0 };
  }
  return kept.door;
}

/**
 * Asks Privy, once in a process, whether the key is the one that its id names, and
 * shuts the door where it is another's: no wallet would take what that one signs,
 * and every order would say that it fills by itself until its price has come.
 * Without an answer the door stays as it is, and a minute later it is asked again.
 */
export async function keyChecked(): Promise<void> {
  const door = privyDoor();
  const its = kept;
  if (!door || !its) return;
  if (its.asking === null && Date.now() >= its.askAt) {
    its.asking = door.itsOwn().then((said) => {
      if (said.ok && said.value === false) {
        console.error("[orders] SPOT_ORDERS_SIGNER_KEY is not the key that SPOT_ORDERS_SIGNER_ID names, or is not enough by itself there: no order fills by itself");
        its.door = null;
      }
      if (said.ok && said.value === null) console.error("[orders] Privy know no key by what SPOT_ORDERS_SIGNER_ID says");
      its.askAt = said.ok ? Infinity : Date.now() + WHOSE_AGAIN_MS;
      its.asking = null;
    });
  }
  await its.asking;
}
