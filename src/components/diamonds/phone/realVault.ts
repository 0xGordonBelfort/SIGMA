"use client";

// The Vault, for real: the reader's Green Diamonds, a scan through the one wiring every
// Vault of ours shares (useVaultScan), and what others have found.

import { useEffect, useMemo } from "react";
import { VaultScanError, useVaultScan } from "@/components/diamonds/useVaultScan";
import { once } from "@/components/pools/phone/oneAtATime";
import { useRead } from "@/components/token/phone/useRead";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import type { Listed, MarketStart, ScanEnd } from "./desk";
import type { Find } from "./types";

const FINDS_MS = 30_000;
const AGAIN_MS = 3_000;
/** How often a find that is still being sent is asked about. */
const SENDING = 15;

const refused = (title: string, more = ""): ScanEnd => ({ title, text: `Nothing was spent.${more}` });

const REFUSED: Record<string, ScanEnd> = {
  UNAUTHORIZED: refused("Sign in again first"),
  NO_WALLET: refused("Your wallet isn\u2019t ready yet", " A find needs somewhere to go."),
  INSUFFICIENT_DIAMONDS: refused("Not enough Green Diamonds"),
  VAULT_NOT_CONFIGURED: refused("The Vault can\u2019t be opened right now"),
  RATE_LIMITED: refused("That\u2019s ten scans in ten minutes", " Give it a few minutes."),
};

const givenBack = (tier: DiamondTier | null): ScanEnd => ({
  title: "Your diamonds are back",
  text: tier ? `You found a ${TIERS[tier].label}, but none could be sent.` : "It found one, but none could be sent.",
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Not `randomUUID` alone: a page that is not on https has none. */
const newNonce = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export function useRealVault(start: MarketStart, on: boolean, won: () => void): { greens: number | null; setGreens: (next: number | null) => void; scanCost: number; finds: Listed<Find>; scan: () => Promise<ScanEnd> } {
  const { balance, setBalance, cost, scan } = useVaultScan({ initialBalance: start.greens, initialCost: start.scanCost, initialTier: start.scanTier, onDelivered: won });
  useEffect(() => setBalance(start.greens), [start.greens, setBalance]);
  const read = useRead<{ reveals: { id: string; handle: string; tier: DiamondTier; settledAt: string }[] }>(on ? "/api/diamonds/vault/reveals" : null, FINDS_MS);
  const rows = useMemo(() => (read.data?.reveals ?? []).map((one) => ({ id: one.id, by: { username: one.handle, avatarUrl: null }, tier: one.tier, at: Date.parse(one.settledAt) })), [read.data]);

  /** One number for one scan, however often it is asked about: the Vault answers the same
   *  number with the same scan, and never charges for it again. */
  const run = async (): Promise<ScanEnd> => {
    const nonce = newNonce();
    for (let turned = 0, sending = 0; ; await sleep(AGAIN_MS)) {
      try {
        const { outcome, assetId, status } = await scan(nonce);
        if (outcome === "nothing" || assetId) return { found: outcome };
        if (status === "REFUNDED") return givenBack(outcome);
        if (++sending >= SENDING) return { title: `You found a ${TIERS[outcome].label}`, text: "It\u2019s still being sent. If it can\u2019t be, your Green Diamonds come back." };
      } catch (e) {
        const code = e instanceof VaultScanError ? e.code : null;
        if (code === "REFUNDED") return givenBack((e as VaultScanError).outcome);
        if (code && code in REFUSED) return REFUSED[code];
        // Turned away by name, before anything was spent: worth another try. Anything else
        // says nothing of the scan, so it is asked about until something does.
        if (code && ++turned >= 3) return refused("The scan didn\u2019t run", " Try again in a moment.");
      }
    }
  };
  return { greens: balance, setGreens: setBalance, scanCost: cost, finds: { rows, waiting: read.loading, failed: read.failed, again: read.reload }, scan: () => once("vault scan", run) };
}
