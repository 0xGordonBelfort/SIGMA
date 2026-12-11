"use client";

// Mounted ONCE, in the root layout inside PrivyAppProvider (the modal reads
// the Privy snapshot). Renders the wallet modal whenever any surface calls
// openWalletConnect() (walletConnect.ts). Root, not the (app) layout, so the
// trade panels on every route reach the same modal.

import { useSyncExternalStore } from "react";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";
import {
  closeWalletConnect,
  getWalletConnectServerState,
  getWalletConnectState,
  subscribeWalletConnect,
} from "@/components/wallet/walletConnect";

export function WalletConnectHost() {
  const { open, intent, chainTypes } = useSyncExternalStore(
    subscribeWalletConnect,
    getWalletConnectState,
    getWalletConnectServerState
  );
  if (!open) return null;
  return <WalletConnectModal intent={intent} chainTypes={chainTypes} onClose={closeWalletConnect} />;
}
