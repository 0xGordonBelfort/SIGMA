// Handing a signed Solana order to /api/intents/[id]/submit, which broadcasts it.
//
// Pure: no React, no wallet. Kept out of useSignAndSubmit so it can be run
// against a server that loses its answers (postSignedOrder.check.ts).

import { onChainAlready, refusedByNode } from "@/lib/solana/landSigned";

/** Turned away before it was broadcast, by the server or by the node, with no
 *  earlier try that could have got through: the order is nowhere. */
export class NotBroadcast extends Error {}

/** What /submit answers ahead of the broadcast. */
const NEVER_BROADCAST = new Set([
  "UNAUTHENTICATED",
  "INVALID_BODY",
  "NOT_FOUND",
  "QUOTE_EXPIRED",
  "NOT_RESERVED",
  "SUBMIT_KIND_MISMATCH",
  "UNPARSEABLE_TX",
  "TX_DOES_NOT_MATCH_INTENT",
  "TX_NOT_SIGNED",
  "SIGNER_NOT_A_LINKED_WALLET",
  // Not one of its own: Jupiter's, for an order Jupiter lands.
  "RAIL_REFUSED",
]);

/** Longer than a quote lives (90 s): past that the server refuses the order
 *  whatever became of the earlier tries, so an answer always comes. */
const SUBMIT_FOR_MS = 3 * 60_000;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Send the SIGNED Solana transaction for broadcast, and return its id.
 *
 * ── A LOST ANSWER IS ASKED FOR AGAIN ──
 * The same signed bytes are the same order: the server takes an order out of
 * SIGNING once, and the chain takes a transaction once. So when no answer comes
 * back (the phone lost its connection, a gateway timed out, the server could
 * not reach the node), asking again is safe and is how to find out. WRONG_STATE
 * is then the news that an earlier try got through, and the order's own status
 * says how it ended.
 */
export async function postSigned(
  intentId: string,
  /** 0x-prefixed. */
  signedHex: string,
  /** The transaction's own id, read from those bytes. */
  signature: string | undefined,
  sleep: (ms: number) => Promise<void> = pause
): Promise<string> {
  const request = JSON.stringify({ signedTx: signedHex });
  const until = Date.now() + SUBMIT_FOR_MS;
  /** An earlier try may have got through with its answer lost. Whatever a later
   *  copy is refused for then says nothing about that one. */
  let maybeOut = false;
  for (let turn = 0; ; turn++) {
    if (turn > 0) await sleep(Math.min(1_000 * turn, 4_000));
    let status = 0;
    let body: { txId?: string; error?: string; detail?: string } | null = null;
    try {
      const res = await fetch(`/api/intents/${intentId}/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: request,
      });
      status = res.status;
      body = await res.json().catch(() => null);
      if (res.ok && body?.txId) return body.txId;
    } catch {
      // No connection: no answer.
    }
    const code = body?.error;
    const said = code === "BROADCAST_REJECTED" ? (body?.detail ?? "") : "";
    if (code && (NEVER_BROADCAST.has(code) || refusedByNode(said))) {
      throw maybeOut ? new Error(code) : new NotBroadcast(code);
    }
    if (code === "BROADCAST_REJECTED" && signature && onChainAlready(said)) {
      // An earlier try landed and its answer was lost on the way to the
      // server, which therefore still has the order as unsent. Name the
      // transaction to it; its status is read from the chain from then on.
      await recordSolanaSignature(intentId, signature);
      return signature;
    }
    if (code && code !== "BROADCAST_REJECTED") throw new Error(code);
    if (!code && status !== 0 && status < 500) throw new Error(`submit failed (${status})`);
    maybeOut = true;
    if (Date.now() > until) throw new Error(code ?? "NO_ANSWER");
  }
}

/** The transaction is already out (Privy sent it, or an earlier try landed):
 *  record its signature against the order. */
export async function recordSolanaSignature(intentId: string, txId: string): Promise<void> {
  const res = await fetch(`/api/intents/${intentId}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ solanaSignature: txId }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `submit failed (${res.status})`);
  }
}
