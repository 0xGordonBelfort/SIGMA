"use client";

// useRoomTrade — the room's trading surface state. SKELETON.
//
// WRAPS the P0-hardened real trade stack (NOTHING new is built here):
//   • fetchSigmaTradableTokens / useSigmaTradableTokens — the real launch
//     feed built for the mobile trade fix (currently module-scoped in
//     MobileLiveLayout.tsx; fill-in EXTRACTS it to src/lib/trade/ first).
//   • TradeSheet — the audited buy/sell sheet (double-spend-guarded,
//     curve/DEX routed, referral-attributed). Also extracted, not copied.
//   • useSigmaWallet for balance/ready state.
//
// The hook picks the ACTIVE token: pinned ticker > stream default token >
// user selection from the picker. TradeDrawer renders whatever this says.

export interface RoomTradeState {
  /** Mint the trade drawer is focused on (null = nothing tradable). */
  activeMint: string | null;
  /** True when the active mint is a real Sigma launch (LIVE/GRADUATED). */
  tradable: boolean;
  setActiveMint: (mint: string) => void;
  /** Wallet gate for the CTA ("Sign in to trade" when false). */
  walletReady: boolean;
}

export function useRoomTrade(): RoomTradeState {
  // TODO(fill-in 6): compose pinned ticker + RoomContext.defaultTokenMint +
  // the extracted tradable-tokens feed; TradeSheet mounts in TradeDrawer.
  throw new Error("SKELETON: useRoomTrade not implemented");
}
