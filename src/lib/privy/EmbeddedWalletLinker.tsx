"use client";

// EmbeddedWalletLinker — mounts the wallet backfill app-wide.
//
// WHY THIS EXISTS
// ---------------
// Every signup is supposed to end up with wallets on the user. Nothing on the
// server enforces that: provisioning happens in the browser, and the write path
// is client-driven, so a column is only filled if a client that HAS an address
// gets around to sending it.
//
// Onboarding does try (submitProfileSetup → /api/me/bootstrap), but Privy
// provisions asynchronously and onboarding frequently submits before an address
// exists. The repair effect inside useSigmaWallet() is the backstop, but it only
// runs where that hook is already mounted — settings, trading views, super chat,
// badges, the stream composer. A user who signs up and then browses the feed
// never mounts any of them, so the account stays walletless: it earns ZERO
// trading diamonds, silently, and drops out of every wallet-to-user lookup
// (bounty payouts, super chats, whitelist checks, referral attribution).
//
// Mounting this in the root layout makes the repair run on ANY authenticated
// page, which is the closest thing to an invariant available without
// server-side provisioning.
//
// WHAT CHANGED FOR MULTI-CHAIN
// ----------------------------
// Two writes now happen, and they are deliberately kept separate:
//
//   1. useSigmaWallet() still PATCHes /api/me with the SOLANA address only.
//      That keeps User.embeddedWalletAddress — read in ~127 places across 58
//      files — correct and unchanged during the migration.
//   2. This component additionally asks /api/wallets/link to persist the
//      caller's Privy wallets, which is the new source of truth.
//
// NOTE what is sent: a Privy IDENTITY TOKEN, not an address list. The server
// resolves the wallet set from Privy itself. Sending addresses let any
// authenticated user claim any unclaimed address, which — combined with the
// deposit watcher — was a money-fabrication path. Do not "simplify" this back
// into posting `linkedWallets`.
//
// Dual-writing is what makes the migration reversible: until readers are moved
// onto resolveWallet(), the legacy column is still authoritative, and if the
// Wallet table has to be dropped nothing breaks.

import { useEffect, useRef } from "react";
import { useIdentityToken } from "@privy-io/react-auth";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";

export function EmbeddedWalletLinker() {
  // (1) Legacy Solana backfill — unchanged behaviour, Solana by default.
  useSigmaWallet();

  // (2) Multi-chain link.
  const { ready, linkedWallets } = usePrivySnapshot();
  // The token is what the server trusts. `linkedWallets` is used ONLY to
  // decide *when* to re-send (a new wallet appearing changes the fingerprint);
  // its addresses are never transmitted.
  const { identityToken } = useIdentityToken();

  // Fingerprint of the last successfully-sent set, so a re-render or a new
  // wallet arriving mid-session does not re-POST the same payload. Stored as a
  // string rather than a boolean so that a LATER wallet (the EVM one usually
  // lands after the Solana one) does trigger a fresh send.
  const sentRef = useRef<string | null>(null);
  // Cheap client-side backoff so a hard-failing server is not hammered once
  // per render for the life of the page.
  const failuresRef = useRef(0);

  // ── WHY THIS LOGS ──
  // Every gate below is a SILENT early return, and when the linker did nothing
  // there was no way to tell which one fired: the server saw no request at all,
  // so there was nothing to inspect server-side either. Diagnosing it cost
  // several round trips of guessing. One line, once per state change, makes the
  // reason self-evident.
  const gateRef = useRef<string | null>(null);
  useEffect(() => {
    const reason = !ready
      ? "privy not ready"
      : linkedWallets.length === 0
        ? "linkedWallets is EMPTY — Privy is not exposing wallets on user.linkedAccounts"
        : !identityToken
          ? "identityToken is null — enable 'Return user data in an identity token' in the Privy dashboard, then log OUT and back in"
          : null;
    if (reason !== gateRef.current) {
      gateRef.current = reason;
      if (reason) {
        console.warn(`[sigma-wallet] linker idle: ${reason}`, {
          ready,
          linkedWallets: linkedWallets.length,
          hasIdentityToken: !!identityToken,
        });
      } else {
        console.info("[sigma-wallet] linker: all gates open, linking…", {
          linkedWallets: linkedWallets.length,
        });
      }
    }
  }, [ready, linkedWallets, identityToken]);

  useEffect(() => {
    if (!ready || linkedWallets.length === 0) return;
    if (!identityToken) return; // not signed in to Privy yet
    if (failuresRef.current >= 3) return;

    const fingerprint = linkedWallets
      .map((w) => `${w.chainType}:${w.address}`)
      .sort()
      .join("|");
    if (sentRef.current === fingerprint) return;
    sentRef.current = fingerprint;

    let cancelled = false;
    void fetch("/api/wallets/link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ identityToken }),
    })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          failuresRef.current += 1;
          // A rejected link is the difference between an account that earns
          // and one that silently does not — it belongs in the console.
          console.warn(
            `[sigma-wallet] /api/wallets/link failed (${res.status})`,
            (await res.text().catch(() => "")).slice(0, 200)
          );
          // Clear the fingerprint so a genuinely transient 5xx can be retried
          // by the next render that changes `linkedWallets`. A 4xx is a real
          // refusal and stays latched until the wallet set changes.
          if (res.status >= 500) sentRef.current = null;
          return;
        }
        failuresRef.current = 0;
        const body = (await res.json().catch(() => null)) as {
          conflicted?: string[];
        } | null;
        if (body?.conflicted?.length) {
          // Another account already holds this address on this chain. Not
          // recoverable from here, but it must not be invisible.
          console.warn(
            "[sigma-wallet] some wallets are already linked to another account",
            body.conflicted
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        failuresRef.current += 1;
        sentRef.current = null;
      });

    return () => {
      cancelled = true;
    };
  }, [ready, linkedWallets, identityToken]);

  return null;
}
