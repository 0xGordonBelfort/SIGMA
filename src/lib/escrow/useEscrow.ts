"use client";

// useEscrow — client hook for the parimutuel prediction-escrow program.
// Wraps create_market / place_bet / claim with the same wallet-signing path the
// launchpad uses: builds a Transaction, signs via the global Privy wallet signer
// published by <SigmaWalletBridge />, sends + confirms on the env RPC.
//
// Read side: fetchConfig / fetchMarket decode on-chain accounts for fresh pools.

import { useCallback, useMemo } from "react";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import {
  ESCROW_USDC_MINT,
  fetchConfig,
  fetchMarket,
  fetchPositionByMarketPda,
  isEscrowConfigured,
  ixClaim,
  ixCreateMarket,
  ixPlaceBet,
  ixResolve,
  type CurrencyStr,
  type PositionAccount,
  type SideStr,
} from "./programs";

export class EscrowNoWalletError extends Error {
  constructor(msg = "Wallet not connected") {
    super(msg);
    this.name = "EscrowNoWalletError";
  }
}
export class EscrowNotConfiguredError extends Error {
  constructor() {
    super("Prediction escrow program isn't configured in this environment.");
    this.name = "EscrowNotConfiguredError";
  }
}
export class EscrowTxError extends Error {
  code: string;
  signature?: string;
  constructor(opts: { message: string; code: string; signature?: string }) {
    super(opts.message);
    this.name = "EscrowTxError";
    this.code = opts.code;
    this.signature = opts.signature;
  }
}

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

export interface CreateMarketResult {
  signature: string;
  market: string;
  marketId: number;
}
export interface BetResult {
  signature: string;
  market: string;
  position: string;
}

export function useEscrow() {
  const wallet = useSigmaWallet();
  // RPC comes from solanaConfig, never a local env read: its fallback is
  // NETWORK-AWARE, so a mainnet build without an explicit RPC override still
  // lands on mainnet. A hardcoded devnet default here would keep sending real
  // bets to devnet while the rest of the app moved clusters.
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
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
        throw new EscrowTxError({
          message: `RPC unreachable: ${(e as Error).message}`,
          code: "RPC_FAILED",
        });
      }
      const tx = new Transaction({
        feePayer: new PublicKey(payerAddress),
        recentBlockhash: bh.blockhash,
      });
      // Prepend the user's Transaction Priority Fee (ComputeBudget) so it's
      // applied to every escrow/prediction transaction.
      tx.add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: getComputeUnitPriceMicroLamports(),
        }),
        ...instructions
      );

      const wsigner = readWindowSigner();
      if (!wsigner) throw new EscrowNoWalletError("Wallet not ready to sign");
      let signed: Transaction;
      try {
        signed = await wsigner.signTransaction(tx);
      } catch (e) {
        throw new EscrowTxError({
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
        throw new EscrowTxError({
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
          throw new EscrowTxError({
            message: `Tx errored on-chain: ${JSON.stringify(conf.value.err)}`,
            code: "TX_ERROR",
            signature,
          });
        }
      } catch (e) {
        if (e instanceof EscrowTxError) throw e;
        throw new EscrowTxError({
          message: `Confirm failed: ${(e as Error).message}`,
          code: "CONFIRM_FAILED",
          signature,
        });
      }
      return signature;
    },
    [connection]
  );

  function requireReady(): PublicKey {
    if (!isEscrowConfigured()) throw new EscrowNotConfiguredError();
    if (!wallet.address) throw new EscrowNoWalletError();
    return new PublicKey(wallet.address);
  }

  /** create_market — reads Config first for market_count + platform_wallet. */
  const createMarket = useCallback(
    async (args: {
      currency: CurrencyStr;
      resolution: "PRICE_PYTH" | "HOST";
      feedId: string | Uint8Array;
      comparator: "GTE" | "LTE";
      thresholdE6: number | bigint;
      durationSecs: number;
    }): Promise<CreateMarketResult> => {
      const creator = requireReady();
      const config = await fetchConfig(connection);
      if (!config)
        throw new EscrowTxError({
          message: "Escrow Config not initialized on-chain yet.",
          code: "NO_CONFIG",
        });
      const { ix, market } = ixCreateMarket({
        creator,
        marketCount: config.marketCount,
        platformWallet: config.platformWallet,
        currency: args.currency,
        resolution: args.resolution,
        feedId: args.feedId,
        comparator: args.comparator,
        thresholdE6: args.thresholdE6,
        durationSecs: args.durationSecs,
      });
      const signature = await sendInstructions([ix], creator.toBase58());
      return {
        signature,
        market: market.toBase58(),
        marketId: Number(config.marketCount),
      };
    },
    [connection, sendInstructions, wallet.address]
  );

  /** place_bet on an existing market. */
  const placeBet = useCallback(
    async (args: {
      marketId?: number | bigint;
      marketPda?: string;
      side: SideStr;
      amount: number | bigint;
      currency: CurrencyStr;
    }): Promise<BetResult> => {
      const user = requireReady();
      const userToken =
        args.currency === "USDC"
          ? getAssociatedTokenAddressSync(ESCROW_USDC_MINT, user)
          : undefined;
      const { ix, market, position } = ixPlaceBet({
        user,
        marketId: args.marketId,
        market: args.marketPda ? new PublicKey(args.marketPda) : undefined,
        side: args.side,
        amount: args.amount,
        currency: args.currency,
        userToken,
      });
      const signature = await sendInstructions([ix], user.toBase58());
      return {
        signature,
        market: market.toBase58(),
        position: position.toBase58(),
      };
    },
    [sendInstructions, wallet.address]
  );

  /** claim winnings (or refund for voided markets). */
  const claim = useCallback(
    async (args: {
      marketId?: number | bigint;
      marketPda?: string;
      side: SideStr;
      currency: CurrencyStr;
      refund?: boolean;
    }): Promise<string> => {
      const user = requireReady();
      const userToken =
        args.currency === "USDC"
          ? getAssociatedTokenAddressSync(ESCROW_USDC_MINT, user)
          : undefined;
      const ix = ixClaim({
        user,
        marketId: args.marketId,
        market: args.marketPda ? new PublicKey(args.marketPda) : undefined,
        side: args.side,
        currency: args.currency,
        userToken,
        refund: args.refund,
      });
      return sendInstructions([ix], user.toBase58());
    },
    [sendInstructions, wallet.address]
  );

  /** resolve — HOST/LIVE_SOCIAL markets only (declare the winning side). The
   *  signer must be the market's resolver (its creator). Reads config + market
   *  for the fee-recipient accounts. */
  const resolve = useCallback(
    async (args: {
      marketPda: string;
      hostOutcome: SideStr;
      currency: CurrencyStr;
    }): Promise<string> => {
      const signer = requireReady();
      const marketPda = new PublicKey(args.marketPda);
      const config = await fetchConfig(connection);
      const acc = await connection.getAccountInfo(marketPda, "confirmed");
      if (!config || !acc) {
        throw new EscrowTxError({
          message: "Could not load market/config from chain.",
          code: "NO_STATE",
        });
      }
      const { decodeMarket } = await import("./programs");
      const market = decodeMarket(acc.data);
      if (!market) {
        throw new EscrowTxError({ message: "Market decode failed.", code: "DECODE" });
      }
      const ix = ixResolve({
        signer,
        market: marketPda,
        currency: args.currency,
        hostOutcome: args.hostOutcome,
        platformWallet: config.platformWallet,
        creator: market.creator,
      });
      return sendInstructions([ix], signer.toBase58());
    },
    [connection, sendInstructions, wallet.address]
  );

  /** Fetch the connected user's YES/NO positions for a market PDA. */
  const fetchPositions = useCallback(
    async (
      marketPda: string
    ): Promise<{ yes: PositionAccount | null; no: PositionAccount | null }> => {
      if (!wallet.address) return { yes: null, no: null };
      const user = new PublicKey(wallet.address);
      const pda = new PublicKey(marketPda);
      const [yes, no] = await Promise.all([
        fetchPositionByMarketPda(connection, pda, user, "YES"),
        fetchPositionByMarketPda(connection, pda, user, "NO"),
      ]);
      return { yes, no };
    },
    [connection, wallet.address]
  );

  return {
    configured: isEscrowConfigured(),
    walletAddress: wallet.address,
    createMarket,
    placeBet,
    claim,
    resolve,
    fetchPositions,
    fetchConfig: () => fetchConfig(connection),
    fetchMarket: (id: number | bigint) => fetchMarket(connection, id),
    fetchMarketByPda: async (marketPda: string) => {
      const acc = await connection.getAccountInfo(
        new PublicKey(marketPda),
        "confirmed"
      );
      if (!acc) return null;
      const { decodeMarket } = await import("./programs");
      return decodeMarket(acc.data);
    },
  };
}
