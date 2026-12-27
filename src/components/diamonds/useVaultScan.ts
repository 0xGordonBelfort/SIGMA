"use client";

// useVaultScan — the ONE piece of Vault wiring, shared by every surface that mounts
// <DiamondVault/>.
//
// It was extracted verbatim from DiamondsView (the /diamonds "The Vault" tab), which
// was the only mount until the Live Room's DEX drawer needed the same scanner. The
// money-adjacent parts — the POST to /api/diamonds/vault/scan, the optimistic debit
// and its restore-on-failure, the server-quoted price/tier adoption, the 429 copy and
// the SCAN_ERROR_COPY table — MUST NOT be duplicated per surface: a second copy would
// drift from the endpoint contract, and the endpoint spends real Green Diamonds and
// delivers a real cNFT.
//
// The draw and the SPEND stay server-authoritative. Nothing here decides an outcome,
// and `scan` REJECTS on any failure so DiamondVault shows its own real error panel
// instead of a reveal the server never authorised.
import { useCallback, useMemo, useRef, useState } from "react";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import {
  VAULT_COST_MAX,
  VAULT_COST_TIER_LABEL,
  type VaultCostTier,
  type VaultOutcome,
} from "@/lib/diamonds/vault";

const GREEN_RGB = "74,222,128";

// Friendly copy per known scan-endpoint error CODE. The Vault's error panel
// renders these verbatim (suffixed with "· your diamonds are safe"), so keep
// them short scanner-voice lines — never a raw code like NO_WALLET.
export const SCAN_ERROR_COPY: Record<string, string> = {
  UNAUTHORIZED: "Your session expired — sign in again to scan",
  NO_WALLET: "Link a wallet first so the Vault can deliver your collectible",
  INSUFFICIENT_DIAMONDS: "Not enough Green Diamonds — your balance may have just changed",
  VAULT_NOT_CONFIGURED: "The Vault is offline right now — try again later",
  SCAN_FAILED: "The scan couldn't complete — try again",
  NONCE_CONFLICT: "That scan was already submitted — start a fresh scan",
};

/** A scan that was refused or refunded. `message` is what the desktop's panel prints;
 *  `code` is the route's own ("" when it gave none), and `outcome` what a refunded one had
 *  found. */
export class VaultScanError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly outcome: DiamondTier | null = null
  ) {
    super(message);
  }
}

// Celebration burst per Vault outcome (null = no burst).
const WIN_BURST: Record<VaultOutcome, { color: string; intensity: number } | null> = {
  gold: { color: TIERS.gold.rgb, intensity: 1.9 },
  blue: { color: TIERS.blue.rgb, intensity: 1.5 },
  green: { color: TIERS.green.rgb, intensity: 1.2 },
  nothing: null,
};

export interface VaultScanWiring {
  /** Green Diamond balance, debited per scan. `null` = NOT KNOWN on this surface
   *  (e.g. the signed-out preview, where /api/me answers 401). Never render an
   *  unknown balance as 0 — pass `balanceKnown={false}` to DiamondVault instead. */
  balance: number | null;
  setBalance: (next: number | null) => void;
  /** The scan-in price. SEEDED from the server-resolved prop (or the most expensive
   *  tier where the viewer isn't known) and then kept honest by the server: every
   *  answer carries what it charged / would charge. */
  cost: number;
  tier: VaultCostTier;
  costTierLabel: string;
  /** Run one real scan. Resolves to the server's authoritative outcome (+ the
   *  delivered cNFT asset id on a win); REJECTS on any failure. `status` is where the
   *  scan stands when the same nonce is asked about again. */
  scan: (nonce: string) => Promise<{ outcome: VaultOutcome; assetId: string | null; status: string | null }>;
  /** DiamondVault's onResult — fires the tier-coloured celebration burst. */
  handleResult: (outcome: VaultOutcome) => void;
  /** Fire a burst directly (e.g. a confirmed Marketplace purchase). */
  fireBurst: (color: string, intensity: number) => void;
  burst: { trigger: number; colorRgb: string; intensity: number };
  /** The List modal — opened fresh from a header "List" button (null) or
   *  pre-selected to a just-won tier from DiamondVault's onSell. */
  listOpen: boolean;
  listTier: DiamondTier | null;
  /** The exact cNFT to preselect — set when the List modal is opened for the tier this
   *  surface's last scan actually delivered. null from the header "List" button. */
  listAssetId: string | null;
  openList: (tier: DiamondTier | null) => void;
  closeList: () => void;
}

export function useVaultScan({
  initialBalance = null,
  initialCost = VAULT_COST_MAX,
  initialTier = "FREE",
  onDelivered,
}: {
  /** The viewer's server-read Green balance, when the surface has one. */
  initialBalance?: number | null;
  /** Server-resolved scan price. Defaults to the most expensive (FREE) tier so a
   *  surface that can't know the viewer over-states rather than under-states it. */
  initialCost?: number;
  initialTier?: VaultCostTier;
  /** A win the server actually DELIVERED — the cNFT asset id. Surfaces that track
   *  ownership (the Marketplace) mark it owned so it reads as theirs at once. */
  onDelivered?: (assetId: string) => void;
} = {}): VaultScanWiring {
  const [balance, setBalance] = useState<number | null>(initialBalance);
  const [cost, setCost] = useState(initialCost);
  const [tier, setTier] = useState<VaultCostTier>(initialTier);
  const [listOpen, setListOpen] = useState(false);
  const [listTier, setListTier] = useState<DiamondTier | null>(null);
  const [listAssetId, setListAssetId] = useState<string | null>(null);
  // The last win this surface delivered — lets "List" after a reveal preselect the asset.
  const lastDelivered = useRef<{ tier: DiamondTier; assetId: string } | null>(null);
  // One explosion instance, driven by an ever-incrementing trigger + a colour/size.
  const [burstTrigger, setBurstTrigger] = useState(0);
  const [burstColor, setBurstColor] = useState(GREEN_RGB);
  const [burstIntensity, setBurstIntensity] = useState(1);

  const fireBurst = useCallback((color: string, intensity: number) => {
    setBurstColor(color);
    setBurstIntensity(intensity);
    setBurstTrigger((n) => n + 1);
  }, []);

  // Server-authoritative scan: POST to the Vault endpoint, which debits Green, rolls the
  // outcome, and (on a win) delivers a real cNFT to the viewer's wallet. Optimistic local
  // debit for snappy feedback; reconcile to the server's authoritative balance, restore on
  // error. On a delivered win, hand the awarded cNFT to `onDelivered`.
  const scan = useCallback(
    async (nonce: string): Promise<{ outcome: VaultOutcome; assetId: string | null; status: string | null }> => {
      // Snapshot the quoted price for this one scan, so debit and restore always agree even if a
      // server answer re-tiers `cost` mid-flight. The server's `newBalance` is authoritative
      // either way — this is only the optimistic display. An UNKNOWN balance stays unknown
      // (null): a surface that can't read the balance must not invent one to debit.
      const spend = cost;
      setBalance((b) => (b === null ? null : Math.max(0, b - spend)));
      let restored = false;
      const restore = () => {
        if (!restored) {
          restored = true;
          setBalance((b) => (b === null ? null : b + spend));
        }
      };
      try {
        const r = await fetch("/api/diamonds/vault/scan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ nonce }),
        });
        const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        // Adopt the server's price whenever it states one — on success (`cost`, what it charged)
        // or on an INSUFFICIENT_DIAMONDS rejection (`required`, what it would have charged). This
        // is the only writer of the displayed price other than the server-rendered seed.
        const quoted =
          typeof j.cost === "number" ? j.cost : typeof j.required === "number" ? j.required : null;
        if (quoted !== null) setCost(quoted);
        if (typeof j.tier === "string" && j.tier in VAULT_COST_TIER_LABEL) {
          setTier(j.tier as VaultCostTier);
        }
        if (!r.ok) {
          restore();
          // Surface a friendly line, never a raw error CODE. The scan
          // endpoint's 429 returns `{ error: "RATE_LIMITED" }` (no human
          // copy), so translate that to a scanner-voice message; every other
          // known code maps through SCAN_ERROR_COPY, and unknown failures
          // fall back to a generic line (never the raw server string). This
          // message renders in the Vault's error panel.
          if (r.status === 429) {
            throw new VaultScanError(
              "The Vault needs a moment — you're scanning too fast. Try again shortly.",
              "RATE_LIMITED"
            );
          }
          const code = typeof j.error === "string" ? j.error : "";
          throw new VaultScanError(SCAN_ERROR_COPY[code] ?? "Scan failed", code);
        }
        if (typeof j.newBalance === "number") setBalance(j.newBalance);
        // A refunded WIN (out of stock / transfer failed): the draw was a win the
        // dispenser couldn't deliver, and the server credited the spend back. It is
        // NOT a miss — rendering it as "no anomaly detected" would tell the winner
        // their account failed the scan. Surface it through the Vault's error panel
        // ("… · your diamonds are safe" / "DIAMONDS REFUNDED"), which is exactly
        // what happened. The server's newBalance is already the refunded figure, so
        // the optimistic restore must not add the spend a second time.
        if (j.refunded) {
          if (typeof j.newBalance === "number") restored = true;
          else restore();
          const tierWon =
            j.outcome === "gold" || j.outcome === "blue" || j.outcome === "green" ? j.outcome : null;
          const won = tierWon ? TIERS[tierWon].label : null;
          const why =
            j.reason === "OUT_OF_STOCK"
              ? "the Vault is out of stock"
              : "delivery to your wallet failed";
          throw new VaultScanError(
            `${won ? `You won a ${won}, but ` : ""}${why} — your ${(quoted ?? spend).toLocaleString()} Green Diamonds were refunded`,
            "REFUNDED",
            tierWon
          );
        }
        const delivered = j.outcome !== "nothing" && typeof j.assetId === "string";
        if (delivered) {
          if (j.outcome === "gold" || j.outcome === "blue" || j.outcome === "green") {
            lastDelivered.current = { tier: j.outcome, assetId: j.assetId as string };
          }
          onDelivered?.(j.assetId as string);
        }
        return {
          outcome: j.outcome as VaultOutcome,
          assetId: delivered ? (j.assetId as string) : null,
          status: typeof j.status === "string" ? j.status : null,
        };
      } catch (e) {
        restore();
        throw e;
      }
    },
    [cost, onDelivered]
  );

  const handleResult = useCallback(
    (outcome: VaultOutcome) => {
      const b = WIN_BURST[outcome];
      if (b) fireBurst(b.color, b.intensity);
    },
    [fireBurst]
  );

  const openList = useCallback((t: DiamondTier | null) => {
    setListTier(t);
    const won = lastDelivered.current;
    setListAssetId(t && won && won.tier === t ? won.assetId : null);
    setListOpen(true);
  }, []);
  const closeList = useCallback(() => setListOpen(false), []);

  const burst = useMemo(
    () => ({ trigger: burstTrigger, colorRgb: burstColor, intensity: burstIntensity }),
    [burstTrigger, burstColor, burstIntensity]
  );

  return {
    balance,
    setBalance,
    cost,
    tier,
    costTierLabel: VAULT_COST_TIER_LABEL[tier],
    scan,
    handleResult,
    fireBurst,
    burst,
    listOpen,
    listTier,
    listAssetId,
    openList,
    closeList,
  };
}
