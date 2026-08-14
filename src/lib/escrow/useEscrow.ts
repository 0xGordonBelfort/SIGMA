"use client";

// useEscrow — client hook for the parimutuel prediction-escrow program.
// Wraps create_market / place_bet / claim with the same wallet-signing path the
// launchpad uses: builds a Transaction, signs via the global Privy wallet signer
// published by <SigmaWalletBridge />, sends + confirms on the env RPC.
//
// Settlement is split by resolution kind, mirroring the program:
//   • PRICE_PYTH  → `resolve` (no outcome argument — the winner is READ from
//                   the Pyth update, so nobody gets to assert it).
//   • HOST /      → the optimistic oracle: `propose` an outcome, 4h challenge
//     COMMUNITY     window, then `finalize`. A challenger calls `dispute`,
//                   which escalates to `adjudicate` (Config authority only).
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
  Currency,
  decodeMarket,
  ESCROW_USDC_MINT,
  fetchConfig,
  fetchMarket,
  fetchPositionByMarketPda,
  isEscrowConfigured,
  ixAdjudicate,
  ixClaim,
  ixCreateMarket,
  ixDispute,
  ixFinalize,
  ixPlaceBet,
  ixPropose,
  ixResolve,
  MarketStatus,
  Resolution,
  type ConfigAccount,
  type CurrencyStr,
  type MarketAccount,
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

/** The caller names the currency (it drives which accounts the tx carries), but
 *  the ACCOUNT decides. A mismatch would build a SOL settlement for a USDC
 *  market — rejected on-chain after a pointless signature prompt. */
function assertCurrency(currency: CurrencyStr, market: MarketAccount): void {
  const onChain: CurrencyStr = market.currency === Currency.USDC ? "USDC" : "SOL";
  if (onChain !== currency) {
    throw new EscrowTxError({
      message: `Market settles in ${onChain}, not ${currency}.`,
      code: "WRONG_CURRENCY",
    });
  }
}

/** Fee-recipient accounts for every settlement path (resolve / finalize /
 *  adjudicate). Both identities come from CHAIN — the Config's platform wallet
 *  and the Market's creator — never from the caller, because the program
 *  fences them with `require_keys_eq!` and a caller-supplied pubkey would only
 *  ever produce a WrongFeeRecipient failure. USDC markets pay their cut into
 *  ATAs owned by those same two keys. */
function feeRecipients(
  currency: CurrencyStr,
  config: ConfigAccount,
  market: MarketAccount
): {
  platformWallet?: PublicKey;
  creator?: PublicKey;
  platformToken?: PublicKey;
  creatorToken?: PublicKey;
} {
  if (currency === "USDC") {
    return {
      platformToken: getAssociatedTokenAddressSync(
        ESCROW_USDC_MINT,
        config.platformWallet
      ),
      creatorToken: getAssociatedTokenAddressSync(
        ESCROW_USDC_MINT,
        market.creator
      ),
    };
  }
  return { platformWallet: config.platformWallet, creator: market.creator };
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

  /** Config + decoded Market for one PDA. Every settlement path needs both, and
   *  all of them read the same way: fee recipients, the proposer/disputer and
   *  the lifecycle status are taken from chain, never from the caller. */
  const loadState = useCallback(
    async (
      marketPda: PublicKey
    ): Promise<{ config: ConfigAccount; market: MarketAccount }> => {
      const [config, acc] = await Promise.all([
        fetchConfig(connection),
        connection.getAccountInfo(marketPda, "confirmed"),
      ]);
      if (!config || !acc) {
        throw new EscrowTxError({
          message: "Could not load market/config from chain.",
          code: "NO_STATE",
        });
      }
      const market = decodeMarket(acc.data);
      if (!market) {
        throw new EscrowTxError({ message: "Market decode failed.", code: "DECODE" });
      }
      return { config, market };
    },
    [connection]
  );

  /** resolve — PRICE_PYTH markets ONLY, and it takes NO outcome: the program
   *  reads the winner off the verified Pyth update, which is what makes it
   *  permissionless. HOST/COMMUNITY markets settle through propose → finalize.
   *  Reads config + market for the fee-recipient accounts. */
  const resolve = useCallback(
    async (args: {
      marketPda: string;
      currency: CurrencyStr;
      /** The PriceUpdateV2 account, posted fresh (≤90s) by the caller. */
      priceUpdate?: string;
    }): Promise<string> => {
      const signer = requireReady();
      const marketPda = new PublicKey(args.marketPda);
      const { config, market } = await loadState(marketPda);
      assertCurrency(args.currency, market);
      // Fail here rather than burning a signature on a tx the program will
      // reject with WrongResolutionKind.
      if (market.resolution !== Resolution.PRICE_PYTH) {
        throw new EscrowTxError({
          message:
            "This market settles through the optimistic oracle — propose an outcome instead of resolving it.",
          code: "WRONG_RESOLUTION_KIND",
        });
      }
      const ix = ixResolve({
        signer,
        market: marketPda,
        currency: args.currency,
        priceUpdate: args.priceUpdate
          ? new PublicKey(args.priceUpdate)
          : undefined,
        ...feeRecipients(args.currency, config, market),
      });
      return sendInstructions([ix], signer.toBase58());
    },
    [loadState, sendInstructions, wallet.address]
  );

  /** propose — assert the outcome of a HOST/COMMUNITY market once resolvesAt
   *  has passed. Permissionless (anyone, not just the host), and it posts
   *  PROPOSAL_BOND_LAMPORTS (0.05 SOL) from the signer's wallet: returned at
   *  finalize, forfeited to the disputer if adjudication finds it wrong. Needs
   *  no chain read — the program takes no fee or recipient accounts here. */
  const propose = useCallback(
    async (args: { marketPda: string; outcome: SideStr }): Promise<string> => {
      const proposer = requireReady();
      const ix = ixPropose({
        proposer,
        market: new PublicKey(args.marketPda),
        outcome: args.outcome,
      });
      return sendInstructions([ix], proposer.toBase58());
    },
    [sendInstructions, wallet.address]
  );

  /** dispute — challenge a proposal inside its 4h window, matching the
   *  proposer's bond. This is the safety valve the whole optimistic design
   *  rests on, so it is deliberately open to anyone who spots a bad assertion. */
  const dispute = useCallback(
    async (args: { marketPda: string }): Promise<string> => {
      const disputer = requireReady();
      const ix = ixDispute({
        disputer,
        market: new PublicKey(args.marketPda),
      });
      return sendInstructions([ix], disputer.toBase58());
    },
    [sendInstructions, wallet.address]
  );

  /** finalize — settle an unchallenged proposal after the window closes.
   *  Permissionless crank (the resolver cron does this automatically; this is
   *  the manual path). The proposer account MUST match the on-chain `proposer`
   *  or the program rejects it, so it is read from the Market account. */
  const finalize = useCallback(
    async (args: {
      marketPda: string;
      currency: CurrencyStr;
    }): Promise<string> => {
      const signer = requireReady();
      const marketPda = new PublicKey(args.marketPda);
      const { config, market } = await loadState(marketPda);
      assertCurrency(args.currency, market);
      if (market.status !== MarketStatus.PROPOSED) {
        throw new EscrowTxError({
          message: "Market has no live proposal to finalize.",
          code: "NOT_PROPOSED",
        });
      }
      const ix = ixFinalize({
        signer,
        market: marketPda,
        currency: args.currency,
        proposer: market.proposer,
        ...feeRecipients(args.currency, config, market),
      });
      return sendInstructions([ix], signer.toBase58());
    },
    [loadState, sendInstructions, wallet.address]
  );

  /** adjudicate — rule on a disputed market. Config authority ONLY: this is the
   *  single place a platform key decides an outcome, and it is reachable only
   *  after someone staked a bond to challenge. Omit `outcome` to void the
   *  market (both bonds returned) when the question turned out unanswerable. */
  const adjudicate = useCallback(
    async (args: {
      marketPda: string;
      currency: CurrencyStr;
      outcome?: SideStr;
    }): Promise<string> => {
      const authority = requireReady();
      const marketPda = new PublicKey(args.marketPda);
      const { config, market } = await loadState(marketPda);
      assertCurrency(args.currency, market);
      if (market.status !== MarketStatus.DISPUTED) {
        throw new EscrowTxError({
          message: "Market is not disputed.",
          code: "NOT_DISPUTED",
        });
      }
      if (!config.authority.equals(authority)) {
        throw new EscrowTxError({
          message:
            "Only the escrow Config authority can rule on a disputed market.",
          code: "NOT_AUTHORITY",
        });
      }
      const ix = ixAdjudicate({
        authority,
        market: marketPda,
        currency: args.currency,
        proposer: market.proposer,
        disputer: market.disputer,
        outcome: args.outcome,
        ...feeRecipients(args.currency, config, market),
      });
      return sendInstructions([ix], authority.toBase58());
    },
    [loadState, sendInstructions, wallet.address]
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
    propose,
    dispute,
    finalize,
    adjudicate,
    fetchPositions,
    fetchConfig: () => fetchConfig(connection),
    fetchMarket: (id: number | bigint) => fetchMarket(connection, id),
    fetchMarketByPda: async (marketPda: string) => {
      const acc = await connection.getAccountInfo(
        new PublicKey(marketPda),
        "confirmed"
      );
      if (!acc) return null;
      return decodeMarket(acc.data);
    },
  };
}
