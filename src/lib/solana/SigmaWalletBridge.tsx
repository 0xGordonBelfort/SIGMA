"use client";

// SigmaWalletBridge — invisible component that mirrors the currently
// active Privy embedded wallet onto a global ref so the imperative
// `useSigma` actions can sign transactions without each action having
// to call hooks (which is illegal inside an async callback).
//
// Mount once at the app root (inside <PrivyAppProvider>); zero DOM
// output. The wallets come from the snapshot context that the lazily
// loaded PrivySdkHost publishes — no Privy SDK import here. When
// Privy isn't configured, the snapshot stays empty and the bridge
// stays dormant — the useSigma actions then throw NoWalletError,
// which the UI surfaces as "connect wallet".
//
// ── THE SOLANA SIGNER COMES FROM linkedWallets (2026-11-05) ──
// `snapshot.wallets` is Privy's ROOT useWallets(), which in v3 is EVM-ONLY
// (PrivySdkHost tags every entry chainType "ethereum"). The Solana wallets
// live in `linkedWallets` (from the /solana useWallets()), and those entries
// carry an address but no signing method — signing goes through the snapshot's
// `signSolanaTransaction`. This bridge used to search `wallets` alone, so it
// never found a Solana signer: `__sigmaWalletSigner__` stayed null and every
// launch, buy and sell failed with "Sigma wallet not ready to sign" (seen live
// on sigma-beta: the Sigma Wallet BzqmuSEC… was linked, the signer was empty).
//
// Which wallet:
//  · The published `address` is the SAME wallet the app shows and pays from:
//    findDisplayWallet(linkedWallets, "solana"), the selector useSigmaWallet
//    uses. Bag Work, diamonds, badges and live rooms read `.address` as "the
//    user's wallet", and useSigma passes useSigmaWallet().address as payer.
//  · Each signature is made by the wallet the transaction itself names as fee
//    payer (legacy `feePayer`, v0 static key 0), and only if that is one of
//    this user's linked Solana wallets. The signer can therefore never drift
//    from the payer, even with two Solana wallets linked; anything else is
//    refused before Privy is asked.
//  · Both formats go through signSolanaTransaction (raw bytes in, signed bytes
//    out); co-signer signatures survive, and a wallet that rewrote the message
//    is refused. The signer itself is buildSolanaWindowSigner
//    (solanaWindowSigner.ts), pure so scripts/verify-wallet-bridge.ts can run it.
//
// The EVM path below is unchanged; it only runs when no Solana wallet is linked.
//
// ── AN ACTIVE LINKED WALLET (2026-12-11) ──
// When the person has made a linked Phantom or Backpack their trading wallet
// (lib/wallet/activeWallet.ts), its address joins `allowed`, and a
// transaction whose fee payer is that address is signed in that wallet's own
// extension (signSolanaWithLinkedWallet) instead of through Privy. Same bytes
// in, same checks out (fee payer, unchanged message). Only trades are built
// with it as payer (useSigma's trade calls, useSigmaDex). Everything else
// still names the Sigma wallet as payer, so this signer keeps signing those
// with Privy, and `.address` stays the Sigma wallet.

import { useEffect } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import { usePrivyMounted, usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findDisplayWallet } from "@/lib/privy/selectWallet";
import { useActiveWallets } from "@/lib/wallet/activeWallet";
import { signSolanaWithLinkedWallet } from "@/lib/wallet/externalWallets";
import { publishWindowSigner } from "./useSigma";
import { buildSolanaWindowSigner, routeSolanaSigning } from "./solanaWindowSigner";
import { SOLANA_NETWORK } from "@/lib/solanaConfig";

/** The Privy chain id for the app's Solana cluster. Privy's confirmation
 *  screen reads the transaction through this chain's RPC — a devnet v0 launch
 *  signed as mainnet can't be approved (its lookup table isn't on mainnet). */
const PRIVY_SOLANA_CHAIN =
  SOLANA_NETWORK === "mainnet-beta" ? "solana:mainnet" : SOLANA_NETWORK === "testnet" ? "solana:testnet" : "solana:devnet";

export function SigmaWalletBridge() {
  const mounted = usePrivyMounted();
  const { wallets, linkedWallets, signSolanaTransaction } = usePrivySnapshot();
  const activeSolana = useActiveWallets().solana;
  const linkedKind =
    activeSolana && (activeSolana.kind === "phantom" || activeSolana.kind === "backpack")
      ? activeSolana.kind
      : null;
  const linkedAddress = linkedKind ? activeSolana!.address : null;

  useEffect(() => {
    // t35u: VERSION-0 signing for the one-transaction launch (shared lookup
    // table). The legacy `signTransaction` above takes a web3 Transaction
    // only; Privy's Solana signer (PrivySdkHost.stableSignSolanaTransaction →
    // useSignTransaction from @privy-io/react-auth/solana) takes the RAW
    // serialized bytes of any transaction version, embedded or connected
    // external wallet alike — the same path useSignAndSubmit / deBridge use.
    // The caller (useSigma.sendInstructions) checks the returned message is
    // byte-identical to the one it built.
    const v0For = (address: string) => async (tx: VersionedTransaction) =>
      VersionedTransaction.deserialize(await signSolanaTransaction({ transaction: tx.serialize(), address }));
    if (!mounted) {
      publishWindowSigner(null);
      return;
    }

    // ── SOLANA: the user's Sigma Wallet, from linkedWallets ──
    const sigmaWallet = findDisplayWallet(linkedWallets, "solana");
    if (sigmaWallet) {
      const allowed = new Set(
        linkedWallets.filter((w) => w.chainType === "solana").map((w) => w.address)
      );
      if (linkedAddress) allowed.add(linkedAddress);
      publishWindowSigner(
        buildSolanaWindowSigner(
          sigmaWallet.address,
          allowed,
          routeSolanaSigning(
            linkedKind && linkedAddress ? { address: linkedAddress } : null,
            (args) => signSolanaTransaction({ ...args, chain: PRIVY_SOLANA_CHAIN }),
            (args) =>
              signSolanaWithLinkedWallet(linkedKind!, args.address, args.transaction, PRIVY_SOLANA_CHAIN)
          )
        )
      );
      return () => {
        publishWindowSigner(null);
      };
    }

    // ── Unchanged: the root useWallets() list (EVM-only in Privy v3) ──
    // Prefer the embedded Solana wallet — that's the one signed-in
    // users always have. Fall back to anything Solana-y.
    const embedded = wallets.find(
      (w) =>
        w.walletClientType === "privy" &&
        (w.type === "solana" || !w.type) &&
        typeof w.signTransaction === "function"
    );
    if (embedded && embedded.signTransaction) {
      publishWindowSigner({
        address: embedded.address,
        signTransaction: embedded.signTransaction,
        signVersionedTransaction: v0For(embedded.address),
      });
      return;
    }
    // Imported / external — any wallet that has a signTransaction.
    const imported = wallets.find(
      (w) => typeof w.signTransaction === "function"
    );
    if (imported && imported.signTransaction) {
      publishWindowSigner({
        address: imported.address,
        signTransaction: imported.signTransaction,
        signVersionedTransaction: v0For(imported.address),
      });
      return;
    }
    publishWindowSigner(null);
    return () => {
      publishWindowSigner(null);
    };
  }, [mounted, wallets, linkedWallets, signSolanaTransaction, linkedKind, linkedAddress]);

  return null;
}
