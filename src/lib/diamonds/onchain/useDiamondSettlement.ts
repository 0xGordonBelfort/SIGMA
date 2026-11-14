// React hook for the diamonds-settlement program — the client action layer over
// settlement.ts. Mirrors the house client pattern (src/lib/escrow/useEscrow.ts)
// in STYLE: a local `sendInstructions` pipeline (fresh blockhash → sign via the
// app's wallet-bridge global → send → confirm) + thin per-instruction actions.
//
// Self-contained per the diamonds rule: it reads the app's wallet signer from
// the runtime global `__sigmaWalletSigner__` (published by <SigmaWalletBridge/>)
// rather than importing any Fable 5 module.
import { useCallback, useMemo } from "react";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  buildBuyDiamondIx,
  buildCancelListingIx,
  buildInitializeConfigIx,
  buildListDiamondIx,
  buildSetPausedIx,
  buildUpdateAuthorityIx,
  buildUpdateConfigIx,
  isDiamondsSettlementConfigured,
  type BuyCnftAccounts,
  type TransferV2Args,
} from "./settlement";
import { fetchListArgs } from "./listFlow";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

// Network-aware (env override, else the active cluster's public endpoint), never
// a pinned devnet URL: a mainnet build without NEXT_PUBLIC_SOLANA_RPC_URL must
// not sign against devnet. DiamondAccountProvider reads balances from the same.
const SETTLEMENT_RPC_URL = SOLANA_RPC_URL;

// The wallet-bridge global, shaped by <SigmaWalletBridge/> (read-only here).
type WindowSigner = {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};
function readWindowSigner(): WindowSigner | null {
  if (typeof globalThis === "undefined") return null;
  return (
    (globalThis as { __sigmaWalletSigner__?: WindowSigner | null })
      .__sigmaWalletSigner__ ?? null
  );
}

export class SettlementNotConfiguredError extends Error {
  constructor() {
    super("Diamonds settlement program id is not configured");
    this.name = "SettlementNotConfiguredError";
  }
}
export class SettlementNoWalletError extends Error {
  constructor(msg = "Wallet not connected / not ready to sign") {
    super(msg);
    this.name = "SettlementNoWalletError";
  }
}
export class SettlementTxError extends Error {
  code: string;
  signature?: string;
  constructor(opts: { message: string; code: string; signature?: string }) {
    super(opts.message);
    this.name = "SettlementTxError";
    this.code = opts.code;
    this.signature = opts.signature;
  }
}

export interface SettlementResult {
  signature: string;
}

export function useDiamondSettlement() {
  const connection = useMemo(
    () => new Connection(SETTLEMENT_RPC_URL, "confirmed"),
    []
  );

  const sendInstructions = useCallback(
    async (
      instructions: TransactionInstruction[],
      payerAddress: string
    ): Promise<string> => {
      let bh: { blockhash: string; lastValidBlockHeight: number };
      try {
        bh = await connection.getLatestBlockhash("confirmed");
      } catch (e) {
        throw new SettlementTxError({
          message: `RPC unreachable: ${(e as Error).message}`,
          code: "RPC_FAILED",
        });
      }

      const tx = new Transaction({
        feePayer: new PublicKey(payerAddress),
        recentBlockhash: bh.blockhash,
      });
      tx.add(...instructions);

      const signer = readWindowSigner();
      if (!signer) throw new SettlementNoWalletError();

      let signed: Transaction;
      try {
        signed = await signer.signTransaction(tx);
      } catch (e) {
        throw new SettlementTxError({
          message: `Wallet refused to sign: ${(e as Error).message}`,
          code: "SIGN_REJECTED",
        });
      }

      let signature: string;
      try {
        signature = await connection.sendRawTransaction(signed.serialize(), {
          skipPreflight: false,
          preflightCommitment: "confirmed",
        });
      } catch (e) {
        throw new SettlementTxError({
          message: `Send failed: ${(e as Error).message}`,
          code: "SEND_FAILED",
        });
      }

      try {
        const conf = await connection.confirmTransaction(
          {
            signature,
            blockhash: bh.blockhash,
            lastValidBlockHeight: bh.lastValidBlockHeight,
          },
          "confirmed"
        );
        if (conf.value.err) {
          throw new SettlementTxError({
            message: `Tx errored on-chain: ${JSON.stringify(conf.value.err)}`,
            code: "TX_ERROR",
            signature,
          });
        }
      } catch (e) {
        if (e instanceof SettlementTxError) throw e;
        throw new SettlementTxError({
          message: `Confirm failed: ${(e as Error).message}`,
          code: "CONFIRM_FAILED",
          signature,
        });
      }

      return signature;
    },
    [connection]
  );

  function requireSigner(): PublicKey {
    if (!isDiamondsSettlementConfigured()) throw new SettlementNotConfiguredError();
    const signer = readWindowSigner();
    if (!signer?.address) throw new SettlementNoWalletError();
    return new PublicKey(signer.address);
  }

  /** Admin one-time: create the Config PDA. Authority = the signing wallet. */
  const initializeConfig = useCallback(
    async (args: {
      treasury: PublicKey;
      platformFeeBps: number;
    }): Promise<SettlementResult> => {
      const authority = requireSigner();
      const ix = buildInitializeConfigIx({ authority, ...args });
      const signature = await sendInstructions([ix], authority.toBase58());
      return { signature };
    },
    [sendInstructions]
  );

  /** Update the fee-recipient treasury. Signer must be the config authority (F7). */
  const updateConfig = useCallback(
    async (args: { newTreasury: PublicKey }): Promise<SettlementResult> => {
      const authority = requireSigner();
      const ix = buildUpdateConfigIx({ authority, newTreasury: args.newTreasury });
      const signature = await sendInstructions([ix], authority.toBase58());
      return { signature };
    },
    [sendInstructions]
  );

  /** Rotate the config authority. Signer must be the current authority (F6). */
  const updateAuthority = useCallback(
    async (args: { newAuthority: PublicKey }): Promise<SettlementResult> => {
      const authority = requireSigner();
      const ix = buildUpdateAuthorityIx({ authority, newAuthority: args.newAuthority });
      const signature = await sendInstructions([ix], authority.toBase58());
      return { signature };
    },
    [sendInstructions]
  );

  /** Admin kill-switch: pause/unpause list + buy. Signer must be the config authority. */
  const setPaused = useCallback(
    async (args: { paused: boolean }): Promise<SettlementResult> => {
      const authority = requireSigner();
      const ix = buildSetPausedIx({ authority, paused: args.paused });
      const signature = await sendInstructions([ix], authority.toBase58());
      return { signature };
    },
    [sendInstructions]
  );

  /** List a diamond for sale: ONE wallet-signed tx whose `list_diamond` instruction
   *  delegates the leaf to the Listing PDA via an in-program Bubblegum delegateV2 CPI
   *  (proving the seller owns it — a non-owner can't list) AND records the listing.
   *  Seller = the signing wallet. Needs DAS (the leaf proof comes from getAssetWithProof). */
  const listDiamond = useCallback(
    async (args: {
      assetId: PublicKey;
      priceLamports: bigint;
    }): Promise<SettlementResult> => {
      const seller = requireSigner();
      const { cnft, delegateArgs } = await fetchListArgs(args.assetId.toBase58());
      // The in-program delegateV2 CPI + proof verification needs more than the 200k
      // default compute, same as buy.
      const budgetIx = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
      const listIx = buildListDiamondIx({
        seller,
        assetId: args.assetId,
        priceLamports: args.priceLamports,
        cnft,
        delegateArgs,
      });
      const signature = await sendInstructions([budgetIx, listIx], seller.toBase58());
      return { signature };
    },
    [sendInstructions]
  );

  /** Cancel a listing. Seller = the signing wallet. */
  const cancelListing = useCallback(
    async (args: { assetId: PublicKey }): Promise<SettlementResult> => {
      const seller = requireSigner();
      const ix = buildCancelListingIx({ seller, assetId: args.assetId });
      const signature = await sendInstructions([ix], seller.toBase58());
      return { signature };
    },
    [sendInstructions]
  );

  /**
   * Buy a listed diamond. Buyer = the signing wallet. Atomic SOL split + cNFT
   * transferV2 + close — proven end-to-end on devnet. Needs the cNFT `cnft`
   * accounts + `transferArgs` from DAS `getAssetWithProof`; a 400k compute budget
   * is prepended for the proof verification.
   */
  const buyDiamond = useCallback(
    async (args: {
      assetId: PublicKey;
      maxPriceLamports: bigint;
      seller: PublicKey;
      treasury: PublicKey;
      cnft: BuyCnftAccounts;
      transferArgs: TransferV2Args;
    }): Promise<SettlementResult> => {
      const buyer = requireSigner();
      const budgetIx = ComputeBudgetProgram.setComputeUnitLimit({
        units: 400_000,
      });
      const ix = buildBuyDiamondIx({ buyer, ...args });
      const signature = await sendInstructions(
        [budgetIx, ix],
        buyer.toBase58()
      );
      return { signature };
    },
    [sendInstructions]
  );

  const ready =
    isDiamondsSettlementConfigured() && !!readWindowSigner()?.address;

  return {
    initializeConfig,
    updateConfig,
    updateAuthority,
    setPaused,
    listDiamond,
    cancelListing,
    buyDiamond,
    ready,
  };
}
