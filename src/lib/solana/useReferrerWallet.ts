"use client";

// useReferrerWallet — resolves the SOL wallet that should earn the on-chain
// referral fee on this user's AMM swaps. A ?ref=<code> link (sticky for the
// session) takes precedence over the user's signup referrer; the server does
// the code→wallet resolution (GET /api/me/referrer-wallet). Returns null until
// resolved, or when there's no eligible referrer — the swap then leaves the
// slice with the CREATOR, whose leg it was carved from. Resolved once per
// mount (Affiliate attribution is immutable after signup).
//
// ⚠️ THIS SAID THE SLICE FOLDS TO HOUSE "exactly as before". It did under the
// retired four-leg model; sigma-dex now adds it to the creator leg on every
// non-`Payable` referrer state, so returning null costs Sigma nothing.
//
// Trust boundary: ?ref= attribution is ADVISORY, last-touch, and client-
// controlled — a later ?ref= overrides an earlier one (by design). It can only
// ever credit a REAL Sigma account's own payout wallet (the server never trusts
// a client-supplied address), so the worst case is fee MISattribution between
// real referrers, never fund redirection or loss.

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";

const REF_STORAGE_KEY = "sigma:ref";

export function useReferrerWallet(): PublicKey | null {
  const [referrer, setReferrer] = useState<PublicKey | null>(null);

  useEffect(() => {
    // Capture ?ref= from the URL and keep it for the session (referral links
    // should stick across in-app navigation). A live URL param wins over a
    // previously-stored one and overwrites it.
    let refCode: string | null = null;
    try {
      const fromUrl = new URLSearchParams(window.location.search)
        .get("ref")
        ?.trim();
      if (fromUrl) {
        refCode = fromUrl;
        sessionStorage.setItem(REF_STORAGE_KEY, fromUrl);
      } else {
        refCode = sessionStorage.getItem(REF_STORAGE_KEY);
      }
    } catch {
      // sessionStorage / URL unavailable — proceed with no ref code.
    }

    let cancelled = false;
    const qs = refCode ? `?ref=${encodeURIComponent(refCode)}` : "";
    fetch(`/api/me/referrer-wallet${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { referrerWallet?: string | null } | null) => {
        if (cancelled || !data?.referrerWallet) return;
        try {
          setReferrer(new PublicKey(data.referrerWallet));
        } catch {
          // Malformed address — leave null (the creator keeps the slice).
        }
      })
      .catch(() => {
        // Network/auth failure — leave null (the creator keeps the slice).
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return referrer;
}
