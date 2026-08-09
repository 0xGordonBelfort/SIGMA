"use client";

// EmbeddedWalletLinker — mounts the embedded-wallet backfill app-wide.
//
// WHY THIS EXISTS
// ---------------
// Every signup is supposed to end up with a wallet on the User row: a Privy
// embedded wallet when the user doesn't bring their own. Nothing on the server
// enforces that. `embeddedWalletAddress` has exactly one write path —
// PATCH /api/me — and it is driven entirely from the client, so the column is
// only ever filled if a client that HAS a Privy address gets around to sending
// it.
//
// Onboarding does try: submitProfileSetup posts the address to
// /api/me/bootstrap. But Privy provisions asynchronously, so at the moment
// onboarding submits, `payload.embeddedWalletAddress` is frequently still
// empty — the account is created with no wallet and nothing retries.
//
// The repair effect inside useSigmaWallet() is the backstop, and it works, but
// it only runs where that hook is already used: settings, trading views, super
// chat, badges, the stream composer. A user who signs up and then browses the
// feed never mounts any of them, so the column stays empty indefinitely. Its
// own comment spells out the cost — such an account "earns ZERO trading
// diamonds forever, silently, and it drops out of every wallet-to-user lookup
// (bounty payouts, super chats, whitelist checks, referral attribution)".
//
// Mounting this in the root layout makes the repair run on ANY authenticated
// page instead, which is the closest thing to an invariant available without
// server-side provisioning (that needs PRIVY_APP_SECRET and a custody
// decision; only NEXT_PUBLIC_PRIVY_APP_ID is configured today).
//
// This component renders nothing and adds no request of its own. It relies on
// the guards already inside useSigmaWallet: the PATCH fires only when the
// server has ANSWERED and reported no address, only when Privy actually has
// one, and at most once per address per page load. With the Privy SDK absent
// or unconfigured the hook no-ops, so this is safe to mount unconditionally.
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";

export function EmbeddedWalletLinker() {
  useSigmaWallet();
  return null;
}
