"use client";

// useTestFunds — the signed-in account's BETA FUNDS, in dollars: the value of
// its perps account on the venue's test network.
//
// Founder 2026-12-22: "Show the real beta funds in the Max account … roughly
// forty-eight dollars, plus whatever beta users received from the airdrop. A
// price displays for all accounts."
//
// WHERE BETA FUNDS LIVE. The test dollars a beta account trades with are in
// its perps account on the test network. That is where the airdrop paid the
// testers (their embedded wallet's account), and it is the "roughly
// forty-eight dollars" of the Max account ($47.60 the day this was written).
// The phone homepage's balance counted the Sigma Wallet's SOL and the USD
// balance only, so a tester holding nothing but the airdrop read "$0.00".
//
// THE READ is the app's own route, GET /api/perps/account?what=state, built so
// a browser that cannot reach the venue can still show its balance. WHOSE
// account is decided on the server from the session; the query names the read
// and nothing else, so this can never show another account's money. Read-only:
// nothing here signs, sends or approves.
//
// WHAT COUNTS AS KNOWN is homeBalance.ts's `testFundsAnswer`:
//   200, a well-formed state   the account's value
//   404                        ZERO, and known: this account has no perps
//                              account, or perps is not on in this build
//   401                        not known: signed out. Anything remembered is
//                              dropped, so one account's figure cannot outlive
//                              its session.
//   anything else              not known, UNLESS this page has already read
//                              the account once: then the last good figure
//                              stands. A failed read is not a zero balance,
//                              and one bad read should not blank a figure
//                              that was right seconds ago.
//
// ONE READ FOR EACH VISIT, NOT A POLL. The server reads the venue from one
// address with a shared allowance, and an account's state gets 60 of those
// reads a minute across every viewer (features/perps/server/venueAccount.ts).
// The Perps page's own fallback draws on the same 60. So this asks once when
// the header mounts and reuses that answer for a short while; it does not
// tick. Coming back to the homepage asks again.
//
// ⚠️ TEST NETWORK ONLY. The route reads the venue's TEST network whatever the
// build asks for, so this figure is test dollars. PERPS_NETWORK is pinned to
// "testnet" in code today; the day it is not, this must be re-pointed at the
// real account before it is counted again. Until then it counts nothing off
// the test network, so test dollars can never be added to real ones.

import { useEffect, useState } from "react";
import { accountReadQueryString } from "@/features/perps/accountReadQuery";
import { PERPS_NETWORK } from "@/features/perps/config";
import { testFundsAnswer } from "./homeBalance";

/** How long one answer serves every mount of the header on this page. */
const FRESH_MS = 20_000;

let inflight: Promise<number | null> | null = null;
let last: { at: number; usd: number } | null = null;

/** The account's test funds in dollars, or null when they are not known. */
async function readTestFunds(): Promise<number | null> {
  if (PERPS_NETWORK !== "testnet") return 0;
  if (last && Date.now() - last.at < FRESH_MS) return last.usd;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch(`/api/perps/account?${accountReadQueryString("state")}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        // A 404 from a build without perps has no body. The status decides.
      }
      const answer = testFundsAnswer(res.status, body);
      if (answer.kind === "known") {
        last = { at: Date.now(), usd: answer.usd };
        return answer.usd;
      }
      if (answer.kind === "signed-out") last = null;
      return last?.usd ?? null;
    } catch {
      return last?.usd ?? null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Dollars in the signed-in account's perps test account. Null: not known
 *  (yet). Zero is an answer: the account has none. */
export function useTestFunds(): number | null {
  const [usd, setUsd] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void readTestFunds().then((value) => {
      if (live) setUsd(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return usd;
}
