// PrivySdkHost — the ONLY module that imports @privy-io/react-auth.
//
// Loaded via next/dynamic (ssr: false) from `PrivyAppProvider`, and
// only when NEXT_PUBLIC_PRIVY_APP_ID is set, so the Privy SDK ships
// as a post-hydration lazy chunk instead of in every page's initial
// JS. It renders the real PrivyProvider around an invisible publisher
// that mirrors SDK state into the snapshot context consumers read via
// `usePrivySnapshot()` / `useSigmaWallet()`.
//
// Privy config
// ------------
// • customAuth  — Privy authenticates with the SUPABASE session rather than
//   its own login (see the block in PrivySdkHost below). This is what makes
//   createOnLogin below actually fire; without it Privy is never signed in
//   and provisions nothing. Requires the Privy dashboard to carry Supabase's
//   JWKS endpoint + issuer.
// • loginMethods: ["email"]  — email + password is our auth surface.
// • embeddedWallets.solana.createOnLogin: "users-without-wallets" — every
//   user who doesn't already have a wallet at login gets a SOLANA one
//   created silently in the background. This is the key to the Pump.fun-
//   style "invisible crypto" experience. Solana only: the app settles in
//   SOL/USDC and the address column is validated as Solana base58. The EVM
//   `embeddedWallets.createOnLogin` was removed — see the block below.
// • appearance: walletList = ["phantom"]  — must be NON-EMPTY: with zero
//   connectors Privy never marks external connectors ready, so the Solana
//   useWallets() stays [] and no embedded Solana wallet or signer ever
//   reaches the app (e2e W1, 2026-11-15). Login is email-only, so the
//   modal still shows no wallet icons.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import * as PrivySdkModule from "@privy-io/react-auth";
// Smart wallets power the EVM signing path (Base / BNB / Robinhood): the
// embedded EOA owns a smart account whose paymaster sponsors gas, so those
// chains stay gasless without the backend holding any key.
import {
  SmartWalletsProvider,
  useSmartWallets,
} from "@privy-io/react-auth/smart-wallets";
// Solana wallets live ONLY behind this subpath — the root useWallets() is
// EVM-only. Requires @solana-program/memo, which the subpath imports statically.
//
// The two signing hooks are imported here, and ONLY here, on purpose: they
// read the Privy context, and this file is the only place in the codebase
// that renders inside PrivyProvider. Calling them from an app page throws.
import {
  useWallets as useSolanaWalletsHook,
  useSignTransaction as useSolanaSignTransactionHook,
  useSignAndSendTransaction as useSolanaSignAndSendTransactionHook,
  // The on-ramp for the Sigma Wallet, which is a SOLANA wallet. The root
  // useFundWallet is the EVM one, takes `{ address }` (not a bare string) and
  // carries the bsc/robinhood silent-mainnet-fallback caveat below.
  useFundWallet as useSolanaFundWalletHook,
  // One more wallet of the same person, for a model (modelWallets below).
  useCreateWallet as useSolanaCreateWalletHook,
} from "@privy-io/react-auth/solana";
// @solana/kit builds the Rpc objects PrivyClientConfig.solana.rpcs requires.
//
// NOT declared in our package.json on purpose: it is @privy-io/react-auth's
// own dependency (">=3.0.3"), npm hoists it, and the objects created here are
// handed straight back to Privy — declaring our own range risks resolving a
// SECOND copy whose types Privy would not recognise. The cost is that this
// import is undeclared, so `npm i @solana/kit` is the right follow-up if Privy
// ever drops it.
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { paymasterContext } from "@/lib/gas/policy";
import { createEvmSendWatch, type EvmSendReport } from "@/lib/privy/evmSendWatch";
import { networkAt, NotSent, sendQuietly, signQuietly, SIGN_MS, within, type Signed, type ToSign, type Wanted } from "@/lib/privy/quietSend";
import { findEmbeddedWallet, madeAs, ownWallets } from "@/lib/privy/selectWallet";
import { signMove, type MoveWay, type SignedMove } from "@/lib/max/agent/perps/send";
// npm i viem — not previously a dependency of this repo.
// hyperEvm and hyperliquid are BOTH exported by viem at id 999; importing
// hyperEvm keeps the name aligned with our own "hyperevm" slug, which
// exists precisely because Relay calls a DIFFERENT chain (1337)
// "hyperliquid". Verified: viem/chains.hyperEvm.id === 999.
import { arbitrum, arbitrumSepolia, base, bsc, mainnet, hyperEvm } from "viem/chains";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { ethereumChain } from "@/lib/wallets/evmChains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { CHAINS, ETHEREUM_IS_TESTNET, SIGMA_CHAINS } from "@/lib/wallets/chains";
import { SOLANA_NETWORK, SOLANA_RPC_URL, SOLANA_WS_URL } from "@/lib/solanaConfig";
import { createClient } from "@/lib/supabase/client";
import {
  assertTestnetApprovalTypedData,
  buildTestnetApproval,
  checkedSignature,
  type SignedTestnetApproval,
  type TestnetApprovalRequest,
} from "@/features/perps/hl/approvals";
import {
  assertTestnetWithdrawTypedData,
  buildTestnetWithdraw,
  readTestnetWithdrawable,
  type SignedTestnetWithdraw,
} from "@/features/perps/hl/withdraw";
import {
  DEPOSIT_SPONSORED,
  assertDepositCall,
  assertReceiveAuth,
  buildDepositCall,
  buildReceiveAuth,
  cctpRoute,
  depositMaxFee,
  fetchForwardFee,
  unitsToUsd,
  usdToUnits,
  verifyRouteOnChain,
  waitForDepositReceipt,
} from "@/features/perps/hl/deposit";
import { buildOnrampRequest } from "@/features/perps/hl/onramp";
import { PERPS_NETWORK } from "@/features/perps/config";
import type { PermitHands } from "@/lib/orders/permit/browser";
import { dueNow } from "@/lib/orders/permit/due";
import type { PermitWallet } from "@/lib/orders/permit/types";
import type {
  EvmEoaSendArgs,
  EvmEoaSignArgs,
  EvmSmartWalletSendArgs,
  PrivyLinkedWallet,
  PrivySnapshot,
  PrivyWalletEntry,
  SolanaSignArgs,
} from "./PrivyAppProvider";

// Same loose structural typing the old module-scope `require()` casts
// used — we deliberately don't lean on the SDK's own types so config
// fields it types differently across versions don't break tsc.
type PrivySdk = {
  PrivyProvider?: (props: {
    appId: string;
    config?: unknown;
    children: ReactNode;
  }) => ReactElement;
  usePrivy?: () => {
    ready: boolean;
    authenticated: boolean;
    user: {
      wallet?: { address: string };
      // Loosely typed on purpose, matching this stub's convention: the entries
      // are a discriminated union in the SDK, and we narrow on `type ===
      // "wallet"` at the use site rather than importing the union here.
      linkedAccounts?: Array<Record<string, unknown>>;
    } | null;
  };
  useWallets?: () => { wallets: PrivyWalletEntry[] };
  /** The ROOT (EVM) on-ramp. Reached ONLY through the perps on-ramp bridge
   *  (stableFundPerpsWallet), never generically: see the bsc/robinhood
   *  silent-mainnet-fallback caveat at supportedChains. */
  useFundWallet?: () => {
    fundWallet: (args: { address: string; options?: Record<string, unknown> }) => Promise<
      { status?: string; address?: string } | void
    >;
  };
  useConnectWallet?: () => { connectWallet: () => Promise<void> };
  useImportWallet?: () => { importWallet: () => Promise<void> };
  /** EVM send from the embedded EOA. Loose on purpose — see the note above. */
  useSendTransaction?: (events?: {
    onSuccess?: (sent: { hash: string }) => void;
    onError?: () => void;
  }) => {
    sendTransaction: (
      req: {
        to?: string;
        data?: string;
        value?: string | number | bigint;
        chainId?: number;
      },
      opts?: { sponsor?: boolean; address?: string }
    ) => Promise<{ hash: `0x${string}` }>;
  };
  /** Signs for the embedded EOA and sends nothing (quietSend.ts). */
  useSignTransaction?: () => {
    signTransaction: (req: ToSign, opts?: { address?: string }) => Promise<{ signature: string }>;
  };
  /** EIP-712 signing by the embedded wallet. Reached ONLY through the narrow
   *  perps test-network approval bridge below; never exported generically. */
  useSignTypedData?: () => {
    signTypedData: (
      input: unknown,
      opts?: { address?: string }
    ) => Promise<{ signature: string }>;
  };
  /** One more EVM wallet of the same person, for a model's perps account (modelWallets below). */
  useCreateWallet?: () => { createWallet: (opts?: { createAdditional?: boolean }) => Promise<unknown> };
  /** Other keys on the owner's wallets, and the owner's signature over a request
   *  to Privy. Both reached ONLY through the order-permission bridge below. */
  useSigners?: () => {
    addSigners: (input: { address: string; signers: { signerId: string; policyIds: string[] }[] }) => Promise<unknown>;
    removeSigners: (input: { address: string }) => Promise<unknown>;
  };
  useAuthorizationSignature?: () => {
    generateAuthorizationSignature: (input: unknown) => Promise<{ signature: string }>;
  };
  useUser?: () => { refreshUser: () => Promise<unknown> };
  /** Who they are, signed by Privy: what /api/wallets/link is given, too. */
  getIdentityToken?: () => Promise<string | null>;
};

const sdk = PrivySdkModule as unknown as PrivySdk;

/** What Privy's events say while it sends an EVM transaction itself. One per page. */
const evmSendWatch = createEvmSendWatch();

/** A signature that never comes: it is given up, and nothing was sent with it. With
 *  no screen there is nothing a person could close instead. */
const signed = <T,>(signing: Promise<T>) => within(signing, SIGN_MS, () => new Error("The wallet timed out before it signed."));
/** The same where Privy signs AND sends: after this, nobody can say it did not go out. */
const sent = <T,>(sending: Promise<T>) => within(sending, 120_000, () => new Error("The wallet timed out while it was sending."));

/** The node that a transaction on this network is read from and handed to. */
function nodeOf(evmChainId: number): string {
  const chain = SIGMA_CHAINS.find((c) => CHAINS[c].evmChainId === evmChainId);
  if (chain) return evmRpcUrl(chain);
  const deposit = cctpRoute();
  if (deposit.chainId === evmChainId) return deposit.rpc;
  throw new NotSent(`No network is known under ${evmChainId}.`);
}

const RealPrivyProvider =
  typeof sdk.PrivyProvider === "function" ? sdk.PrivyProvider : null;

// ── MAINNET, AND NOT NEXT_PUBLIC_SOLANA_RPC_URL ──
// That variable points at DEVNET for the app's own DEX, while the USD ledger,
// the USDC mint in src/lib/ledger/assets.ts and every deBridge route are
// MAINNET. Handing Privy the devnet endpoint would sign mainnet transactions
// against a devnet RPC config — the same silent cross-network mistake that
// already bit the deposit watcher and the submit route.
const SOLANA_MAINNET_RPC =
  process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL ??
  "https://api.mainnet-beta.solana.com";
const SOLANA_MAINNET_WS =
  process.env.NEXT_PUBLIC_SOLANA_MAINNET_WS_URL ??
  "wss://api.mainnet-beta.solana.com";
// The app's own Solana cluster (solanaConfig) signs through these when it is
// devnet/testnet: the launchpad, the DEX and the shared lookup table live
// there (see SolanaSignArgs.chain). The other one falls back to the public
// endpoint.
const SOLANA_DEVNET_RPC = SOLANA_NETWORK === "devnet" ? SOLANA_RPC_URL : "https://api.devnet.solana.com";
const SOLANA_DEVNET_WS = SOLANA_NETWORK === "devnet" ? SOLANA_WS_URL : "wss://api.devnet.solana.com";
const SOLANA_TESTNET_RPC = SOLANA_NETWORK === "testnet" ? SOLANA_RPC_URL : "https://api.testnet.solana.com";
const SOLANA_TESTNET_WS = SOLANA_NETWORK === "testnet" ? SOLANA_WS_URL : "wss://api.testnet.solana.com";
// The Privy chain id for the app's cluster (same mapping as SigmaWalletBridge).
// The Solana on-ramp needs it explicitly — it defaults to mainnet.
const PRIVY_SOLANA_FUND_CHAIN =
  SOLANA_NETWORK === "mainnet-beta"
    ? "solana:mainnet"
    : SOLANA_NETWORK === "testnet"
      ? "solana:testnet"
      : "solana:devnet";
// The viem chain objects the perps on-ramp may hand Privy, by id. Only the
// mainnet deposit's source chain; features/perps/hl/onramp.ts pins which one.
const ONRAMP_CHAINS: Record<number, typeof arbitrum> = { [arbitrum.id]: arbitrum };

/**
 * The provisioning contract, enforced instead of merely described.
 *
 * ── WHY THIS TYPE EXISTS ──
 * `embeddedWallets.ethereum` and `.solana` are SIBLING keys and each DEFAULTS
 * TO 'off'. The compiler catches a MIS-NESTED key (TS2353) but cannot catch an
 * OMITTED one, because every key in PrivyClientConfig is optional — so quietly
 * deleting `solana:` would type-check and silently stop provisioning Solana
 * wallets for every new user, with nothing failing anywhere.
 *
 * The comment below has claimed for some time that "SigmaPrivyConfig makes
 * both chains required, and PrivyProvisioningAssert checks at runtime".
 * Neither existed. This is that type; assertProvisioningConfig() below it is
 * that check.
 */
type CreateOnLogin = "all-users" | "users-without-wallets" | "off";
type SigmaPrivyConfig = {
  embeddedWallets: {
    ethereum: { createOnLogin: CreateOnLogin };
    solana: { createOnLogin: CreateOnLogin };
    /** Off, and nothing else fits here: see PRIVY_CONFIG. */
    showWalletUIs: false;
  };
};

const PRIVY_CONFIG = {
  // Auth surface — email-only matches our existing Supabase flow.
  loginMethods: ["email"],
  // Visual chrome: Sigma's charcoal and green (founder, 2026-11-22: "Style the
  // Privy popups green and charcoal to match Sigma"). `theme` as a hex is the
  // modal's background — the house card surface, #151815 — and Privy derives
  // a dark scheme from it; `accentColor` is Place Order's green (#4ade80,
  // columnTheme.ts PLACE_ORDER_GREEN), used for its primary buttons, links
  // and active borders. The rest of its palette (elevated surfaces, borders,
  // muted text, text on the green, focus) is Privy's own navy/violet set;
  // globals.css ("Privy modals") overrides those CSS variables with the house
  // tokens. Applies to every Privy popup that is left: login, funding, the
  // wallets of others. Its signing screens are switched off below.
  appearance: {
    theme: "#151815",
    accentColor: "#4ade80",
    logo: process.env.NEXT_PUBLIC_PRIVY_LOGO_URL ?? undefined,
    // NON-EMPTY on purpose: an empty list leaves Privy with zero connectors,
    // its external-connector ready gate never opens, and the Solana
    // useWallets() returns [] forever (no address, no signer). loginMethods
    // is email-only, so the auth modal still shows no wallet icons.
    walletList: ["phantom"],
  },
  // EMBEDDED WALLET PROVISIONING — BOTH CHAINS.
  //
  // `ethereum` and `solana` are SIBLING nested keys under `embeddedWallets`,
  // and each DEFAULTS TO 'off'. Verified against the installed 3.25.0 typings
  // (node_modules/@privy-io/react-auth/dist/dts/types-j5ABA33q.d.ts, the
  // `embeddedWallets` member of PrivyClientConfig). Both must be written
  // explicitly; omitting `ethereum` is what left every account Solana-only.
  //
  // ── ABOUT THE COMMENT THAT USED TO BE HERE ──
  // The previous note blamed the historical EVM-only provisioning on a
  // top-level `solana` key smuggled past tsc with an `as unknown as object`
  // cast. That cast no longer exists in code (`grep -rn "as unknown as object"
  // src/lib/privy/` finds only prose), and the `solana` key below has been
  // correctly nested for some time. The note described an ALREADY-FIXED bug;
  // it was removed so nobody debugs a ghost.
  //
  // Worth knowing, because it constrains how you may edit this object: a
  // MIS-NESTED `solana: { createOnLogin }` at the top level IS caught by the
  // compiler (TS2353) — PrivyClientConfig does have a top-level `solana?:` key,
  // but it is `{ rpcs?: … }`, the @solana/kit RPC config, with no
  // `createOnLogin` member. What the compiler CANNOT catch is an OMITTED key,
  // since every key is optional. That is why `SigmaPrivyConfig` below makes
  // both chains required, and why PrivyProvisioningAssert checks at runtime.
  //
  // 'all-users' on both chains, deliberately, rather than
  // 'users-without-wallets': that setting is satisfied by ANY linked wallet of
  // that chain type, so a user who connected Phantom would be starved of an
  // embedded Solana wallet — and a user with any wallet at all would never get
  // the EVM one they now need to receive tokens on Base/BNB.
  embeddedWallets: {
    ethereum: {
      createOnLogin: "all-users",
    },
    solana: {
      createOnLogin: "all-users",
    },
    // NO WALLET SCREEN, anywhere in the app (founder, 2026-12-29: "There should
    // never be a wallet transaction approval needed", and "No secondary asks
    // beyond the slide to buy or slide to sell"). Whatever moves money has its
    // own slide or button on our side, which is then the only look anybody gets:
    // nothing may ask the wallet for a signature that nobody pressed for. Unset,
    // Privy shows its screen; `false` here wins over its dashboard.
    showWalletUIs: false,
  },
  // Privy needs a chain declared here to sign/send on it.
  //
  // ⚠️ THE ON-RAMP CAVEAT NOW CUTS BOTH WAYS. Privy's card on-ramp does not
  // support chain 56 and SILENTLY FALLS BACK TO ETHEREUM MAINNET, so
  // `fundWallet({ chain: bsc })` must never be called (docs/multichain
  // -architecture.md §0.2). Ethereum mainnet is now a DECLARED chain, which
  // means that fallback would land somewhere we actually operate rather than
  // somewhere inert — a silent wrong-chain funding instead of a silent
  // no-op. The rule is unchanged and now matters more: do not call
  // fundWallet for bsc, and do not assume the fallback is harmless.
  //
  // 4663 (Robinhood) is now DECLARED. It has no viem export, so it is defined
  // once in src/lib/wallets/robinhoodChain.ts from the registry rather than
  // hand-typed here.
  //
  // This was one of the two independent blockers on Robinhood: without the
  // chain in this array Privy cannot sign or send on it, so a deployed ERC-721
  // and a written mint adapter would both still have been dead. Adding it does
  // NOT by itself make Robinhood transactions free — see src/lib/gas/policy.ts:
  // paymaster coverage for 4663 is unconfirmed and EVM sponsorship is off, so
  // the user pays their own ETH gas there today.
  //
  // The on-ramp caveat above applies here too: do NOT call fundWallet for
  // robinhood until Privy confirms on-ramp support for 4663, or it may take the
  // same silent mainnet fallback documented for bsc.
  //
  // arbitrumSepolia (421614): the perps TEST-network deposit (Circle CCTP into
  // the tester's own account, features/perps/hl/deposit.ts) signs and sends
  // there. Test network only; gas is the tester's own unless the runtime flag
  // NEXT_PUBLIC_SIGMA_PERPS_DEPOSIT_SPONSORED asks Privy to sponsor it.
  //
  // arbitrum (42161): the perps MAINNET deposit's source chain and the card /
  // Apple Pay on-ramp's chain (features/perps/hl/onramp.ts). Declared only
  // when config.ts PERPS_NETWORK is "mainnet" — pinned to "testnet" today, so
  // it is absent from this list until that pin is lifted.
  //
  // SEPOLIA (2026-11-10, the EVM NFT mint): declared ONLY when the registry's
  // `ethereum` slug points at it (NEXT_PUBLIC_ETHEREUM_NETWORK=sepolia,
  // src/lib/wallets/chains.ts), so a Preview can sign the Ethereum NFT path
  // on worthless ETH. Mainnet stays declared either way — production's list is
  // exactly what it was when the variable is unset.
  supportedChains: [
    base,
    bsc,
    mainnet,
    hyperEvm,
    robinhoodChain,
    arbitrumSepolia,
    ...(PERPS_NETWORK === "mainnet" ? [arbitrum] : []),
    ...(ETHEREUM_IS_TESTNET ? [ethereumChain] : []),
  ],
  defaultChain: base,

  // ── SOLANA RPC — REQUIRED BEFORE ANYTHING CAN BE SIGNED ──
  //
  // This is the TOP-LEVEL `solana` key the comment above warns is `{ rpcs?: … }`
  // and not the provisioning config — the two are easy to confuse and the
  // compiler only catches the wrong one.
  //
  // useSignTransaction / useSignAndSendTransaction resolve an RPC for the chain
  // they are asked to act on, and throw
  //
  //     No RPC configuration found for chain solana:mainnet
  //
  // during RENDER when it is missing — taking PrivySdkHost, PrivyAppProvider
  // and the whole RootLayout down with them. useWallets() does NOT need it,
  // which is exactly why every screen in the app worked and this surfaced only
  // the first time the cross-chain path actually tried to sign.
  //
  // `rpcSubscriptions` is REQUIRED by the type, not optional, even though the
  // user-pays signing path never opens a socket.
  solana: {
    rpcs: {
      "solana:mainnet": {
        rpc: createSolanaRpc(SOLANA_MAINNET_RPC),
        rpcSubscriptions: createSolanaRpcSubscriptions(SOLANA_MAINNET_WS),
        blockExplorerUrl: "https://explorer.solana.com",
      },
      // Signing with `chain: "solana:devnet"` (SigmaWalletBridge, for the
      // launchpad and DEX) resolves its RPC here; without the entry Privy
      // throws "No RPC configuration found" during render.
      "solana:devnet": {
        rpc: createSolanaRpc(SOLANA_DEVNET_RPC),
        rpcSubscriptions: createSolanaRpcSubscriptions(SOLANA_DEVNET_WS),
        blockExplorerUrl: "https://explorer.solana.com/?cluster=devnet",
      },
      "solana:testnet": {
        rpc: createSolanaRpc(SOLANA_TESTNET_RPC),
        rpcSubscriptions: createSolanaRpcSubscriptions(SOLANA_TESTNET_WS),
        blockExplorerUrl: "https://explorer.solana.com/?cluster=testnet",
      },
    },
  },
  // `satisfies`, not `:` — the constraint is enforced while the literal types
  // are preserved for everything else in this object.
} satisfies SigmaPrivyConfig & Record<string, unknown>;

/**
 * Shout if provisioning is switched off for a chain.
 *
 * ── WHY A RUNTIME CHECK ON TOP OF THE TYPE ──
 * The type guarantees the keys are PRESENT. It cannot guarantee they are set
 * to something useful: `createOnLogin: "off"` type-checks perfectly and means
 * new users silently get no wallet on that chain — which surfaces much later
 * as "this account cannot receive anything" rather than as an error.
 *
 * ── AND WHY IT DOES NOT THROW ──
 * The Privy DASHBOARD reports create_on_login "off" for both chains
 * (GET auth.privy.io/api/v1/apps/<id>) while this client config says
 * "all-users", and the client config is what actually wins — verified against
 * real data: a user who signed up on 2026-08-20 received three EVM wallet rows
 * sharing one Privy wallet id, which CANNOT come from the legacy backfill
 * because that column holds a Solana address. So a mismatch here is not
 * necessarily broken, and throwing would take the app down over a difference
 * that is working as intended. It warns, loudly, once.
 */
/**
 * Compared inside a function ON PURPOSE.
 *
 * `satisfies` preserves the literal "all-users", and TypeScript narrows on
 * assignment even through a wider annotation — so comparing it to "off" at the
 * call site is a compile error (TS2367). A parameter is not narrowed by the
 * caller's literal, which is what lets this runtime check exist at all. The
 * error was the type doing its job; this keeps the guard for a FUTURE edit
 * that sets "off", which would type-check fine and break silently.
 */
function isOff(mode: CreateOnLogin): boolean {
  return mode === "off";
}

function assertProvisioningConfig(): void {
  const ew = PRIVY_CONFIG.embeddedWallets;
  const off = (["ethereum", "solana"] as const).filter((c) => isOff(ew[c].createOnLogin));
  if (off.length === 0) return;
  console.error(
    `[sigma-wallet] PROVISIONING IS OFF for: ${off.join(", ")}. New users will ` +
      `receive no embedded wallet on ${off.length > 1 ? "those chains" : "that chain"}, ` +
      `and nothing else will report it — the failure shows up later as an ` +
      `account that cannot receive funds. Set createOnLogin in PrivySdkHost.`
  );
}
assertProvisioningConfig();

/**
 * Invisible component inside the real PrivyProvider. Reads the SDK
 * hooks and republishes their state to `PrivyAppProvider`'s snapshot
 * context whenever the underlying data changes.
 */
function SnapshotPublisher({
  appId,
  onSnapshot,
}: {
  appId: string;
  onSnapshot: (snapshot: PrivySnapshot) => void;
}) {
  // Hooks must be called unconditionally (rules of hooks); stub any
  // export this SDK version happens not to ship.
  const usePrivy =
    sdk.usePrivy ??
    (() => ({ ready: false, authenticated: false, user: null }));
  const useWallets = sdk.useWallets ?? (() => ({ wallets: [] }));
  const useImportWalletHook =
    sdk.useImportWallet ?? (() => ({ importWallet: async () => {} }));
  const useConnectWalletHook =
    sdk.useConnectWallet ?? (() => ({ connectWallet: async () => {} }));

  const { ready, authenticated, user } = usePrivy();
  const { wallets } = useWallets();
  const { fundWallet: solanaFundWallet } = useSolanaFundWalletHook();
  const { importWallet } = useImportWalletHook();
  const { connectWallet } = useConnectWalletHook();
  // The ROOT (EVM) on-ramp, held for the perps on-ramp bridge ONLY.
  const useEvmFundWalletHook =
    sdk.useFundWallet ??
    (() => ({
      fundWallet: async () => {
        throw new Error("EVM_FUND_UNAVAILABLE — SDK has no useFundWallet");
      },
    }));
  const { fundWallet: evmFundWallet } = useEvmFundWalletHook();

  // ── WHERE THE WALLETS ACTUALLY ARE ──
  //
  // An earlier version read these from `user.linkedAccounts`. That was wrong,
  // and it failed SILENTLY: with customAuth the array contained two non-wallet
  // accounts (the email and the custom-JWT account), so the filter matched
  // nothing, `linkedWallets` was always empty, and the linker returned early
  // without ever calling the server. Nothing errored anywhere.
  //
  // Meanwhile Privy HAD created both wallets — the dashboard showed an SVM and
  // an EVM wallet provisioned one second apart. They are exposed through the
  // hooks, not through linkedAccounts:
  //
  //   root  useWallets()  -> EVM only (ConnectedWallet extends
  //                          BaseConnectedEthereumWallet)
  //   /solana useWallets() -> Solana only (ConnectedStandardSolanaWallet)
  //
  // So read BOTH and tag each side explicitly. Never infer chain from the
  // address shape.
  const { wallets: solanaWallets } = useSolanaWalletsHook();

  // What goes out to the app, and NOT all of what Privy lists: a wallet that was
  // made for a model of theirs is in both hooks like any other, and is nobody's
  // "my wallet" (selectWallet.ts, ownWallets). Signing by name still finds it
  // (walletFor).
  const linkedWallets: PrivyLinkedWallet[] = useMemo(() => {
    const evm = wallets.map((w) => {
      const entry = w as { imported?: boolean; delegated?: boolean; walletIndex?: number | null };
      const is: PrivyLinkedWallet = {
        address: w.address,
        chainType: "ethereum",
        privyWalletId: null,
        walletClientType: w.walletClientType,
        imported: entry.imported,
        delegated: entry.delegated,
      };
      return { ...madeAs({ ...is, walletIndex: entry.walletIndex }, user?.linkedAccounts), is };
    });

    // ConnectedStandardSolanaWallet exposes `address`, the wallet it stands for and
    // signing methods only — no chainType and no walletClientType. The hook returns
    // Solana wallets exclusively, so the chain is implied rather than read.
    const sol = (solanaWallets ?? []).map((w) => {
      const is: PrivyLinkedWallet = { address: w.address, chainType: "solana", privyWalletId: null };
      const privys = (w.standardWallet as { isPrivyWallet?: boolean } | undefined)?.isPrivyWallet === true;
      return { ...madeAs(is, user?.linkedAccounts, privys), is };
    });

    const all = ownWallets([...sol, ...evm]).map((w) => w.is);

    if (typeof window !== "undefined") {
      const sig = `${authenticated}:${all.length}:${sol.length}:${evm.length}`;
      const g = window as unknown as Record<string, unknown>;
      if (g.__sigmaLinkedSig__ !== sig) {
        g.__sigmaLinkedSig__ = sig;
        console.info(
          "[sigma-wallet] wallets :: " +
            JSON.stringify({
              authenticated,
              solana: sol.length,
              evm: evm.length,
              addrs: all.map((w) => `${w.chainType}:${w.address.slice(0, 8)}`),
            })
        );
      }
    }
    return all;
  }, [wallets, solanaWallets, authenticated, user]);

  // Privy doesn't guarantee stable identities for the action callbacks
  // across renders, so route them through stable wrappers — otherwise
  // every render would look like "new data" below and republishing
  // would re-render us in a loop.
  const actionsRef = useRef({ solanaFundWallet, evmFundWallet, importWallet, connectWallet });
  actionsRef.current = { solanaFundWallet, evmFundWallet, importWallet, connectWallet };
  const solanaAddrRef = useRef<string | null>(null);
  solanaAddrRef.current = linkedWallets.find((w) => w.chainType === "solana")?.address ?? null;
  /** The person's own EVM wallet, which their perps account is of. Never a model's: linkedWallets
   *  has none of those. */
  const ownEvmRef = useRef<string | null>(null);
  ownEvmRef.current = findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? null;
  // Solana on-ramp ONLY. This used to call the root (EVM) useFundWallet with a
  // bare string, which threw "Wallet funding is not enabled" uncaught on every
  // Deposit/Fund click (e2e F2/F4). Errors are now RETHROWN on purpose: the
  // call sites catch them, toast, and fall back to the funding sheet's
  // send-crypto address. A non-Solana address is refused rather than sent to
  // the EVM on-ramp (see the bsc/robinhood mainnet-fallback caveat above).
  const stableFundWallet = useCallback(async (addr?: string, what?: { dollars?: boolean }) => {
    const address = addr ?? solanaAddrRef.current;
    if (!address) throw new Error("FUND_NO_ADDRESS");
    if (address.startsWith("0x")) throw new Error("FUND_SOLANA_ONLY");
    // Pass the app's own cluster: Privy defaults `chain` to "solana:mainnet",
    // which on a devnet build would on-ramp mainnet SOL to an address the app
    // only ever reads on devnet.
    await actionsRef.current.solanaFundWallet({
      address,
      // Without an asset it buys SOL, which a cash balance does not count.
      options: { chain: PRIVY_SOLANA_FUND_CHAIN, ...(what?.dollars ? { asset: "USDC" as const } : {}) },
    });
  }, []);
  const stableImportWallet = useCallback(async () => {
    await actionsRef.current.importWallet();
  }, []);
  const stableConnectWallet = useCallback(async () => {
    await actionsRef.current.connectWallet();
  }, []);

  // ── THE SIGNING BRIDGE ──────────────────────────────────────────────────
  // These hooks only work here, inside PrivyProvider. The app tree is a
  // SIBLING of this subtree, so it cannot call them — it calls the stable
  // wrappers below through the snapshot instead. See PrivySnapshot.
  const { signTransaction: solSign } = useSolanaSignTransactionHook();
  const { signAndSendTransaction: solSignAndSend } =
    useSolanaSignAndSendTransactionHook();
  const { client: smartWalletClient, getClientForChain } = useSmartWallets();
  // EVM sends from the EMBEDDED EOA. Stubbed if this SDK version lacks it,
  // matching how the other optional hooks above are handled.
  const useSendTx =
    sdk.useSendTransaction ??
    (() => ({
      sendTransaction: async () => {
        throw new Error("EVM_SEND_UNAVAILABLE — SDK has no useSendTransaction");
      },
    }));
  const { sendTransaction: sendEvmTx } = useSendTx(evmSendWatch.events);
  const useSignTx =
    sdk.useSignTransaction ??
    (() => ({
      signTransaction: async () => {
        throw new Error("EVM_SIGN_UNAVAILABLE — SDK has no useSignTransaction");
      },
    }));
  const { signTransaction: signEvmTx } = useSignTx();
  // Typed-data signing, held for the perps approval bridge ONLY (see
  // stableSignHyperliquidTestnetApproval). Stubbed like the send above.
  const useSignTyped =
    sdk.useSignTypedData ??
    (() => ({
      signTypedData: async () => {
        throw new Error("EVM_SIGN_TYPED_UNAVAILABLE — SDK has no useSignTypedData");
      },
    }));
  const { signTypedData: evmSignTyped } = useSignTyped();
  // Held for the order-permission bridge ONLY (see orderPermission below).
  const useSignersHook =
    sdk.useSigners ??
    (() => {
      const none = async () => {
        throw new Error("SIGNERS_UNAVAILABLE — SDK has no useSigners");
      };
      return { addSigners: none, removeSigners: none };
    });
  const { addSigners, removeSigners } = useSignersHook();
  const useRequestSignature =
    sdk.useAuthorizationSignature ??
    (() => ({
      generateAuthorizationSignature: async () => {
        throw new Error("REQUEST_SIGNATURE_UNAVAILABLE — SDK has no useAuthorizationSignature");
      },
    }));
  const { generateAuthorizationSignature: signRequest } = useRequestSignature();
  const { refreshUser } = (sdk.useUser ?? (() => ({ refreshUser: async () => undefined })))();
  // Held for the bridge that gives a model its wallet ONLY (modelWallets below).
  const { createWallet: makeSolanaWallet } = useSolanaCreateWalletHook();
  const useMakeEvm =
    sdk.useCreateWallet ??
    (() => ({
      createWallet: async () => {
        throw new Error("EVM_CREATE_UNAVAILABLE — SDK has no useCreateWallet");
      },
    }));
  const { createWallet: makeEvmWallet } = useMakeEvm();

  const signRef = useRef({
    solSign,
    solSignAndSend,
    smartWalletClient,
    getClientForChain,
    solanaWallets,
    sendEvmTx,
    signEvmTx,
    evmSignTyped,
    addSigners,
    removeSigners,
    signRequest,
    refreshUser,
    makeSolanaWallet,
    makeEvmWallet,
    wallets,
  });
  signRef.current = {
    solSign,
    solSignAndSend,
    smartWalletClient,
    getClientForChain,
    solanaWallets,
    sendEvmTx,
    signEvmTx,
    evmSignTyped,
    addSigners,
    removeSigners,
    signRequest,
    refreshUser,
    makeSolanaWallet,
    makeEvmWallet,
    wallets,
  };

  /** Resolve the caller's named wallet, or refuse. Never fall back to [0]:
   *  signing with the wrong wallet of several is precisely the bug this
   *  argument exists to prevent. */
  const walletFor = (address: string) => {
    const list = signRef.current.solanaWallets ?? [];
    const w = list.find((x) => x.address === address);
    if (!w) {
      throw new Error(
        `SOLANA_WALLET_NOT_FOUND:${address} — Privy has ${list.length} ` +
          `linked Solana wallet(s): ${list.map((x) => x.address).join(", ") || "none"}`
      );
    }
    return w;
  };

  const stableSignSolanaTransaction = useCallback(
    async ({ transaction, address, chain }: SolanaSignArgs): Promise<Uint8Array> => {
      const signing = signRef.current.solSign({
        transaction,
        wallet: walletFor(address),
        // Omitted = Privy's default (solana:mainnet), unchanged for callers
        // that sign mainnet transactions.
        ...(chain ? { chain } : {}),
      });
      return (await signed(signing)).signedTransaction as Uint8Array;
    },
    []
  );

  const stableSignAndSendSolanaTransaction = useCallback(
    async ({ transaction, address, chain }: SolanaSignArgs): Promise<Uint8Array> => {
      const sending = signRef.current.solSignAndSend({
        transaction,
        wallet: walletFor(address),
        // Same as signing: the cluster Privy sends or sponsors on. Omitted =
        // solana:mainnet.
        ...(chain ? { chain } : {}),
        options: {
          // `sponsor` belongs INSIDE options on the React hook; at the top
          // level it silently does nothing. See useSignAndSubmit.
          sponsor: true,
          commitment: "confirmed",
          skipPreflight: false,
        },
      });
      return (await sent(sending)).signature as Uint8Array;
    },
    []
  );

  /** One of our transactions on an EVM network: this wallet signs it, and it is
   *  sent from here (quietSend.ts). */
  const sendIt = (want: Wanted) =>
    sendQuietly(want, {
      network: networkAt(nodeOf(want.chainId)),
      sign: async (tx) => (await signRef.current.signEvmTx(tx, { address: want.from })).signature,
    });

  /** The same where Sigma pays the network: Privy's server sends it. It returns
   *  only a hash, never signed bytes, so what was sent is verified after the fact
   *  against the landed transaction. The withdrawal watcher re-fetches the hash and
   *  refuses to settle anything whose to/data/value are not what the server built. */
  const haveItSent = async (want: Wanted, report?: EvmSendReport) => {
    const { hash } = await evmSendWatch.follow(report, () =>
      sent(
        signRef.current.sendEvmTx(
          {
            // ABSENT, not undefined-valued, for a contract creation: Privy's send
            // treats a missing `to` as CREATE.
            ...(want.to ? { to: want.to } : {}),
            data: want.data,
            value: `0x${want.value.toString(16)}`,
            chainId: want.chainId,
            ...(want.gas !== undefined ? { gasLimit: `0x${want.gas.toString(16)}` } : {}),
          },
          { address: want.from, sponsor: true }
        )
      )
    );
    return hash;
  };

  const stableSendEvmEoaTransaction = useCallback(
    async ({
      evmChainId,
      address,
      to,
      data,
      value,
      sponsor,
      gas,
      report,
    }: EvmEoaSendArgs): Promise<`0x${string}`> => {
      const want = { chainId: evmChainId, from: address as `0x${string}`, ...(to ? { to } : {}), data, value, ...(gas !== undefined ? { gas } : {}) };
      if (sponsor) return haveItSent(want, report);
      try {
        return await sendIt(want);
      } catch (e) {
        // It throws only where nothing was sent.
        if (report) report.failed = 0;
        throw e;
      }
    },
    []
  );

  /** The same wallet and the same look at what it signed, but the bytes go to `hand` and
   *  nowhere else (quietSend.ts, signQuietly). */
  const stableSignEvmEoaTransaction = useCallback(
    <T,>({ evmChainId, address, to, data, value }: EvmEoaSignArgs, hand: (signed: Signed) => Promise<T>): Promise<T> => {
      const want = { chainId: evmChainId, from: address as `0x${string}`, ...(to ? { to } : {}), data, value };
      const sign = async (tx: ToSign) => (await signRef.current.signEvmTx(tx, { address: want.from })).signature;
      return signQuietly(want, { network: networkAt(nodeOf(evmChainId)), sign }, hand);
    },
    []
  );

  // PERPS TEST-NETWORK APPROVALS — the only EIP-712 signing in the app, and
  // deliberately not generic. The caller names a request kind; the typed data
  // is BUILT here (features/perps/hl/approvals.ts), asserted again field by
  // field (domain, chain id, primary type, "Testnet", builder, fee ceiling,
  // agent slot and expiry), signed by the EMBEDDED EOA only, and the
  // signature must recover to that EOA.
  const stableSignHyperliquidTestnetApproval = useCallback(
    async ({
      address,
      request,
    }: {
      address: string;
      request: TestnetApprovalRequest;
    }): Promise<SignedTestnetApproval> => {
      const master = address.toLowerCase();
      const embedded = (signRef.current.wallets ?? []).find(
        (w) =>
          w.address.toLowerCase() === master &&
          (w.walletClientType === "privy" || w.walletClientType === "privy-v2")
      );
      if (!embedded) {
        throw new Error("EVM_EMBEDDED_WALLET_NOT_FOUND — only the embedded wallet can approve");
      }
      const { action, typedData } = buildTestnetApproval(request);
      assertTestnetApprovalTypedData(typedData, action);
      const { signature } = await signed(signRef.current.evmSignTyped(typedData, { address: embedded.address }));
      return {
        action,
        signature: await checkedSignature(typedData, signature, master),
        nonce: action.nonce,
      };
    },
    []
  );

  /** The embedded EOA (never a connected or smart wallet) for `address`. */
  const embeddedEvm = (address: string, what: string) => {
    const master = address.toLowerCase();
    const embedded = (signRef.current.wallets ?? []).find(
      (w) =>
        w.address.toLowerCase() === master &&
        (w.walletClientType === "privy" || w.walletClientType === "privy-v2")
    );
    if (!embedded) {
      throw new Error(`EVM_EMBEDDED_WALLET_NOT_FOUND — only the embedded wallet can ${what}`);
    }
    return { master, embedded };
  };

  // PERPS TEST-NETWORK WITHDRAW — a sibling of the approval bridge, never an
  // overload of it: each refuses the other's primary type. The caller names
  // only an amount. The destination is the signing embedded wallet itself;
  // `withdrawable` is re-read from the test network right here, just before
  // the wallet is asked; the typed data is built and asserted
  // (features/perps/hl/withdraw.ts), signed, and the signature must recover to
  // that wallet.
  const stableSignHyperliquidTestnetWithdraw = useCallback(
    async ({ address, amount }: { address: string; amount: string }): Promise<SignedTestnetWithdraw> => {
      const { master, embedded } = embeddedEvm(address, "withdraw");
      const withdrawable = await readTestnetWithdrawable(master);
      const { action, typedData } = buildTestnetWithdraw({ amount }, master, withdrawable);
      assertTestnetWithdrawTypedData(typedData, { signer: master, withdrawable, action });
      const { signature } = await signed(signRef.current.evmSignTyped(typedData, { address: embedded.address }));
      return {
        action,
        signature: await checkedSignature(typedData, signature, master),
        nonce: action.time,
      };
    },
    []
  );

  // DOLLARS BETWEEN THE PERSON'S PERPS ACCOUNT AND A MODEL'S — another sibling, and it refuses
  // the other two's primary types as they refuse its. The caller names the model's account and
  // an amount, and never where it goes: one end is always the person's own wallet, the other has
  // to be an embedded one of theirs as well. What is free is read again right before it is
  // signed, and the signature must recover to the wallet it comes from (lib/max/agent/perps/send.ts).
  const stableSignModelMove = useCallback(async ({ way, account, amount }: { way: MoveWay; account: string; amount: string | null }): Promise<SignedMove> => {
    const own = embeddedEvm(ownEvmRef.current ?? "", "send that");
    const model = embeddedEvm(account, "take that");
    const [from, to] = way === "in" ? [own, model] : [model, own];
    return signMove({ from: from.master, to: to.master, amount }, async (typedData) => (await signed(signRef.current.evmSignTyped(typedData, { address: from.embedded.address }))).signature);
  }, []);

  // PERPS TEST-NETWORK DEPOSIT (Circle CCTP, Arbitrum Sepolia → the tester's
  // own PERPS account). Two signatures out of one press: the
  // ReceiveWithAuthorization, then the extension call. The route is checked on
  // chain first, every byte of the call is decoded and compared with the
  // pinned forwarder / domain / hook data before the send
  // (features/perps/hl/deposit.ts). Sponsorship is the runtime flag only.
  // `shownMaxFeeUnits` is the fee the sheet displayed for this amount: the fee
  // is re-read here and the deposit is refused when it has gone up, so the
  // signed maxFee never exceeds what the tester saw. The hash is returned
  // only after its receipt succeeds on the source chain.
  const stableDepositPerpsTestnet = useCallback(
    async ({
      address,
      amount,
      shownMaxFeeUnits,
    }: {
      address: string;
      amount: string;
      shownMaxFeeUnits: bigint;
    }): Promise<`0x${string}`> => {
      const { master, embedded } = embeddedEvm(address, "deposit");
      const units = usdToUnits(amount);
      if (units === null) throw new Error("Refused to deposit: the amount is not a plain dollar figure.");
      if (typeof shownMaxFeeUnits !== "bigint" || shownMaxFeeUnits < 0n) {
        throw new Error("Refused to deposit: the fee shown is not known.");
      }
      await verifyRouteOnChain();
      const fee = depositMaxFee(units, await fetchForwardFee());
      if (fee > shownMaxFeeUnits) {
        throw new Error(`Refused to deposit: the fee went up to $${unitsToUsd(fee)}. Check the new figures and deposit again.`);
      }
      const auth = buildReceiveAuth(master, units);
      assertReceiveAuth(auth, master, units);
      const { signature } = await signed(signRef.current.evmSignTyped(auth, { address: embedded.address }));
      const sig = await checkedSignature(auth, signature, master);
      const call = buildDepositCall(auth.message, sig, fee);
      assertDepositCall(call, master, units);
      const want = { chainId: call.chainId, from: embedded.address as `0x${string}`, to: call.to, data: call.data, value: 0n };
      const hash = await (DEPOSIT_SPONSORED ? haveItSent(want) : sendIt(want));
      await waitForDepositReceipt(hash);
      return hash;
    },
    []
  );

  // PERPS ON-RAMP (card / Apple Pay) — a sibling of the Solana fundWallet
  // above, never an overload of it. Opens Privy's EVM funding screen for
  // dollars (USDC) on the perps deposit's source chain, into the user's OWN
  // embedded EVM wallet. The destination is resolved from the wallet list in
  // buildOnrampRequest (features/perps/hl/onramp.ts), never taken from the
  // caller; it refuses the test network (Privy offers no card methods there),
  // any chain but the pinned one (no silent mainnet fallback) and a foreign
  // address. The funds then wait in the wallet for the Deposit to move them.
  const stableFundPerpsWallet = useCallback(
    async ({
      expected,
      chainId,
      amount,
    }: {
      expected: string;
      chainId: number;
      amount: string;
    }): Promise<{ status: "completed" | "cancelled" }> => {
      const req = buildOnrampRequest({
        // (Theirs alone: a model's can stand before it.)
        wallets: (signRef.current.wallets ?? []).filter((w) => w.address.toLowerCase() === ownEvmRef.current?.toLowerCase()),
        expected,
        chainId,
        amount,
      });
      const chain = ONRAMP_CHAINS[req.chainId];
      if (!chain || chain.id !== req.chainId) throw new Error("Refused to fund: that chain is not the pinned one.");
      const { embedded } = embeddedEvm(req.address, "be funded");
      const result = await actionsRef.current.evmFundWallet({
        address: embedded.address,
        options: {
          chain,
          asset: req.asset,
          amount: req.amount,
          defaultFundingMethod: "card",
        },
      });
      return { status: result && result.status === "completed" ? "completed" : "cancelled" };
    },
    []
  );

  // ORDERS THAT FILL BY THEMSELVES — their owner's permission
  // (src/lib/orders/permit), and nothing like a general way to let somebody sign.
  // The caller names one of this account's own wallets, by an address that is
  // looked up among the embedded ones; a key goes on only together with the list
  // that holds it to its trades; and what is signed is one request, for this build's
  // own network and for minutes, whose rules are built here from figures
  // (permit/request.ts). Privy ask their user nothing for any of the three: whoever
  // calls this has asked.
  const orderPermission = useMemo((): PermitHands => {
    /** As the kit spells it. */
    const own = ({ chain, address }: PermitWallet): string =>
      chain === "solana" ? walletFor(address).address : embeddedEvm(address, "let an order fill by itself").embedded.address;
    /** For these two the kit looks the wallet up in what it knows of its user,
     *  which after a sign-up can be older than the wallets are (WHERE THE WALLETS
     *  ACTUALLY ARE, above). So where it cannot, that is read anew, and whoever
     *  asked for this asks again in a moment. */
    const orKnowBetter = async (work: Promise<unknown>): Promise<void> => {
      try {
        await work;
      } catch (e) {
        await signRef.current.refreshUser().catch(() => undefined);
        throw e;
      }
    };
    return {
      async putKeyOn(wallet, signerId, listId) {
        if (!signerId || !listId) throw new Error("Refused: a key goes on a wallet only with its list.");
        await orKnowBetter(signRef.current.addSigners({ address: own(wallet), signers: [{ signerId, policyIds: [listId] }] }));
      },
      async takeKeysOff(wallet) {
        await orKnowBetter(signRef.current.removeSigners({ address: own(wallet) }));
      },
      async signList(wallet, listId, grants, expiresAt) {
        // (Fetched when a list is first signed: most visits never do.)
        const [{ listRequest, mayBeSigned }, { networkOf, placesOn }] = await Promise.all([import("@/lib/orders/permit/request"), import("@/lib/orders/permit/places")]);
        own(wallet);
        const places = placesOn(wallet.chain);
        if (!places || wallet.network !== networkOf(wallet.chain)) throw new Error("Refused: Sigma has no market on that network here.");
        if (!mayBeSigned(expiresAt, Date.now())) throw new Error("Refused: a list is signed for minutes.");
        const { signature } = await signRef.current.signRequest(listRequest({ appId, wallet, places, listId, grants, expiresAt }));
        return signature;
      },
    };
    // (The two that look a wallet up read the refs, as every bridge here does.)
  }, [appId]);
  // That permission is made to last anew while its owner comes by, whatever page they
  // open (src/lib/orders/permit/due.ts). Nothing is loaded or asked for anybody who
  // has not given one in this browser.
  useEffect(() => {
    if (!ready || !authenticated) return;
    const see = () => {
      if (document.visibilityState !== "visible" || !dueNow(linkedWallets.map((w) => w.address))) return;
      void import("@/lib/orders/usePermission").then((its) => its.renewPermission(orderPermission)).catch(() => undefined);
    };
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [ready, authenticated, linkedWallets, orderPermission]);

  // A WALLET FOR A MODEL (src/lib/max/agent). One more embedded Solana wallet of this
  // account's: the kit gives it the number after the highest, so it is never the one
  // everything else here is about (ownWallets). It is made without a question, like
  // the first two at sign-up: it is empty, and nothing but its owner puts money in.
  const modelWallets = useMemo(
    (): PrivySnapshot["modelWallets"] => ({
      async token() {
        const it = await sdk.getIdentityToken?.();
        if (!it) throw new Error("PRIVY_NO_IDENTITY — Privy has nobody signed in here yet.");
        return it;
      },
      async make() {
        await signed(signRef.current.makeSolanaWallet({ createAdditional: true }));
      },
      async makeEvm() {
        await signed(signRef.current.makeEvmWallet({ createAdditional: true }));
      },
      move: stableSignModelMove,
    }),
    [stableSignModelMove]
  );

  const stableSendEvmSmartWalletTransaction = useCallback(
    async ({
      evmChainId,
      to,
      data,
      value,
    }: EvmSmartWalletSendArgs): Promise<`0x${string}`> => {
      if (!signRef.current.smartWalletClient) {
        throw new Error(
          "SMART_WALLET_UNAVAILABLE — no smart wallet is provisioned for " +
            "this user yet"
        );
      }
      // The client is CHAIN-SCOPED. `client` is bound to whatever chain it
      // defaulted to, so sending a BNB or Robinhood operation through it
      // would submit on the wrong chain. getClientForChain also selects the
      // right per-chain paymaster.
      const chainClient = await signRef.current.getClientForChain({
        id: evmChainId,
      });
      if (!chainClient) {
        throw new Error(
          `NO_SMART_WALLET_FOR_CHAIN:${evmChainId} — the Privy dashboard has ` +
            `no bundler/paymaster configured for this chain, so gas cannot ` +
            `be sponsored on it`
        );
      }
      return (await chainClient.sendTransaction({
        to,
        data,
        value,
      })) as `0x${string}`;
    },
    []
  );

  // Publish on data change only (value comparison, not identity) so a
  // hook returning a fresh-but-equal array can't trigger a publish →
  // re-render → publish loop.
  const lastKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify([
      ready,
      authenticated,
      user?.wallet?.address ?? null,
      linkedWallets.map((w) => [w.address, w.chainType, w.privyWalletId ?? null]),
      wallets.map((w) => [
        w.address,
        w.walletClientType ?? null,
        w.chainId ?? null,
        w.type ?? null,
        typeof w.signTransaction === "function",
      ]),
      // Republish when the smart wallet appears, or the EVM path would keep
      // reading a stale `smartWalletReady: false` for the rest of the session.
      !!smartWalletClient,
    ]);
    if (key === lastKeyRef.current) return;
    lastKeyRef.current = key;
    onSnapshot({
      ready,
      authenticated,
      user: user ?? null,
      // Root useWallets() is EVM-only, so tag every entry accordingly rather
      // than letting a consumer guess from the address shape.
      wallets: wallets
        .filter((w) => linkedWallets.some((own) => own.chainType === "ethereum" && own.address === w.address))
        .map((w) => ({ ...w, chainType: "ethereum" as const })),
      linkedWallets,
      fundWallet: stableFundWallet,
      importWallet: stableImportWallet,
      connectWallet: stableConnectWallet,
      signSolanaTransaction: stableSignSolanaTransaction,
      signAndSendSolanaTransaction: stableSignAndSendSolanaTransaction,
      sendEvmSmartWalletTransaction: stableSendEvmSmartWalletTransaction,
      sendEvmEoaTransaction: stableSendEvmEoaTransaction,
      signEvmEoaTransaction: stableSignEvmEoaTransaction,
      signHyperliquidTestnetApproval: stableSignHyperliquidTestnetApproval,
      signHyperliquidTestnetWithdraw: stableSignHyperliquidTestnetWithdraw,
      depositPerpsTestnet: stableDepositPerpsTestnet,
      fundPerpsWallet: stableFundPerpsWallet,
      orderPermission,
      modelWallets,
      smartWalletReady: !!smartWalletClient,
    });
  });

  return null;
}

export default function PrivySdkHost({
  appId,
  onSnapshot,
}: {
  appId: string;
  onSnapshot: (snapshot: PrivySnapshot) => void;
}) {
  // ── customAuth: hand Privy the Supabase session ──────────────────────
  // Sigma authenticates with Supabase; nothing ever calls Privy's login().
  // Without this, `usePrivy().authenticated` stays permanently false and
  // `embeddedWallets.createOnLogin` never fires — the SDK boots and sits
  // there, which is why accounts reached the app with no wallet at all.
  //
  // Feeding Privy the Supabase access token makes it authenticate as the
  // same user, so it provisions (and can sign with) an embedded wallet with
  // no extra login. Requires the Privy dashboard for this app id to be
  // configured with Supabase's JWKS endpoint + issuer; without that every
  // token is rejected and the SDK ends up worse off than not enabling it.
  const supabase = useMemo(() => createClient(), []);
  // `isLoading` must be TRUE until we know whether a session exists.
  // Reporting "not loading, no token" during the initial async read would
  // tell Privy the user is signed out, and it would settle unauthenticated
  // instead of waiting the few ms for the session to resolve.
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void supabase.auth.getSession().then(() => {
      if (!cancelled) setAuthLoading(false);
    });
    // Keep following sign-in / sign-out / token-refresh so Privy re-reads the
    // token instead of holding the one it saw at mount.
    const { data } = supabase.auth.onAuthStateChange(() => {
      if (!cancelled) setAuthLoading(false);
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [supabase]);

  // Memoised on `authLoading` alone: a new config object identity on every
  // render would churn the provider. getCustomAccessToken deliberately reads
  // the session fresh on each call rather than closing over one, so a
  // refreshed token is picked up without rebuilding the config.
  const config = useMemo(
    () => ({
      ...PRIVY_CONFIG,
      customAuth: {
        enabled: true,
        isLoading: authLoading,
        getCustomAccessToken: async () => {
          const { data } = await supabase.auth.getSession();
          // undefined (not "") when signed out — Privy treats an empty string
          // as a token and would try, and fail, to verify it.
          return data.session?.access_token ?? undefined;
        },
      },
    }),
    [authLoading, supabase]
  );

  if (!RealPrivyProvider) return null;
  return (
    <RealPrivyProvider appId={appId} config={config}>
      {/* Must sit INSIDE PrivyProvider: useSmartWallets() reads the Privy
          context. Without this mounted, the EVM branch of useSignAndSubmit
          fails at runtime with SMART_WALLET_UNAVAILABLE — tsc cannot catch a
          missing provider. */}
      {/* paymasterContext carries the provider's sponsorship POLICY id, which
          is what decides whether a given UserOperation actually gets paid for.
          Its shape is provider-specific (Pimlico: sponsorshipPolicyId,
          Alchemy: policyId) — see src/lib/gas/policy.ts. The bundler and
          paymaster URLs themselves are configured PER CHAIN in the Privy
          dashboard; a chain missing them yields no client from
          getClientForChain, which useSignAndSubmit surfaces rather than
          silently charging the user. */}
      <SmartWalletsProvider config={{ paymasterContext: paymasterContext() }}>
        <SnapshotPublisher appId={appId} onSnapshot={onSnapshot} />
      </SmartWalletsProvider>
    </RealPrivyProvider>
  );
}
