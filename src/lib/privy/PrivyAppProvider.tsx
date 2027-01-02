// Privy provider mounted at the app root.
//
// The Privy SDK itself lives in `PrivySdkHost.tsx`, imported lazily
// (browser-only, from a mount effect) so @privy-io/react-auth ships in
// its own chunk instead of the shared layout bundle. The rest of the
// codebase consumes the embedded wallet through `useSigmaWallet`
// (in `usePrivyWallet.ts`), which reads the snapshot context below.
//
// Why this file no longer uses next/dynamic
// -----------------------------------------
// `dynamic(() => import("./PrivySdkHost"), { ssr: false })` mounts the
// host on first render, but it has two failure modes we hit for real:
//
//   1. If the chunk request fails or times out (the dev chunk is ~4.7 MB
//      and a cold compile can blow past webpack's chunkLoadTimeout), the
//      rejection propagates out of the dynamic component and lands in the
//      nearest error boundary — observed in the console as
//      `ChunkLoadError: Loading chunk _app-pages-browser_src_lib_privy_
//      PrivySdkHost_tsx failed` reaching <NotFoundErrorBoundary>.
//   2. There is no retry. One slow response and the SDK never mounts for
//      the life of the page — the snapshot stays on SNAPSHOT_STUB and
//      every wallet surface silently renders "not connected", which is
//      indistinguishable to the user from "you have no wallet".
//
// So we do the import ourselves: eagerly on mount, with bounded retry +
// backoff, swallowing the final failure instead of blowing up the tree,
// and recording the outcome both on the context (`usePrivySdkStatus()`)
// and on `window.__sigmaPrivy__` so a failure is *observable* rather
// than silent.
//
// Why there is a session-backed address fallback
// ----------------------------------------------
// Sigma authenticates with Supabase, not with Privy, and nothing in the
// app calls Privy's `login()` (grep: no `useLogin`, no `login(`, no
// `useLoginWithEmail` anywhere in src/). That used to mean
// `usePrivy().authenticated` was permanently false and
// `embeddedWallets.createOnLogin` never fired — the SDK booted fine and
// was simply never signed in, so the only addresses that ever existed came
// from user-initiated connect/import.
//
// Privy is now signed in with the Supabase session instead (customAuth, in
// PrivySdkHost), so that no longer holds. This fallback stays for the cases
// it still covers — see the note at the bottom of this file.
//
// Until Privy is wired to the Supabase session (see the note at the
// bottom of this file), the authoritative address for a signed-in user
// is the one their profile row already holds — `embeddedWalletAddress`
// (written at signup) falling back to `walletAddress`. We read it once
// per page load from /api/me and publish it here, so `useSigmaWallet()`
// resolves an address on mount with zero user interaction. It is a
// DISPLAY address only: signing still goes through SigmaWalletBridge,
// which only ever publishes a signer for a real Privy wallet object.
//
// Graceful degradation
// --------------------
// While NEXT_PUBLIC_PRIVY_APP_ID is unset this is a pure passthrough:
// children render directly, the SDK chunk is never even fetched (the env
// var is inlined at build time, so the `import()` below is
// dead-code-eliminated along with the arrow that holds it), and the hook
// returns a "not ready" snapshot.
"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { Transaction } from "@solana/web3.js";
import type { PrivyChainType } from "@/lib/wallets/chains";
import type { EvmSendReport } from "@/lib/privy/evmSendWatch";
import type { Signed } from "@/lib/privy/quietSend";
import type { PermitHands } from "@/lib/orders/permit/browser";
import type {
  SignedTestnetApproval,
  TestnetApprovalRequest,
} from "@/features/perps/hl/approvals";
import type { SignedTestnetWithdraw } from "@/features/perps/hl/withdraw";
import type { SignMove } from "@/lib/max/agent/perps/send";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

/**
 * Context flag the hook reads to decide whether the SDK is mounted.
 * `true` only when the Privy app id is configured and the SDK host is
 * mounted above us; otherwise we return stub data.
 */
const PrivyMountedContext = createContext<boolean>(false);

export function usePrivyMounted(): boolean {
  return useContext(PrivyMountedContext);
}

/** One wallet as mirrored out of the SDK by `PrivySdkHost`. Loose,
 *  structural typing — same shape the old module-scope `require()`
 *  casts used — so we never depend on the SDK's own types here. */
export type PrivyWalletEntry = {
  address: string;
  walletClientType?: string;
  chainId?: string;
  type?: string;
  /** Tagged by PrivySdkHost. The SDK's root `useWallets()` is EVM-ONLY
   *  (`ConnectedWallet extends BaseConnectedEthereumWallet`), so entries from
   *  it are always "ethereum". Never infer this from the address shape. */
  chainType?: PrivyChainType;
  signTransaction?: (tx: Transaction) => Promise<Transaction>;
};

/** One wallet as reported by Privy on `user.linkedAccounts`.
 *
 *  THIS IS THE SOURCE OF TRUTH FOR ADDRESSES, and it is the only one that
 *  covers both chains. The root `useWallets()` hook returns EVM wallets only;
 *  Solana wallets are behind the `@privy-io/react-auth/solana` subpath, which
 *  statically imports `@solana-program/memo` — a package this repo does not
 *  have installed, so importing it type-checks and then throws at runtime.
 *  `linkedAccounts` needs no extra dependency and carries `chainType`
 *  directly, which is why the wallet layer reads addresses from here. */
export type PrivyLinkedWallet = {
  address: string;
  chainType: PrivyChainType;
  /** Privy's server wallet id. Null/undefined for non-custodied wallets. */
  privyWalletId?: string | null;
  walletClientType?: string;
  imported?: boolean;
  delegated?: boolean;
};

/**
 * Live mirror of the Privy SDK state, published by `PrivySdkHost`
 * (which renders inside the real PrivyProvider) once its lazy chunk
 * loads. Until then — and forever, when Privy isn't configured —
 * consumers see this module's stub: ready false, no wallets, no-op
 * actions.
 */
/** Arguments for the Solana signing bridge below. */
export type SolanaSignArgs = {
  /** Serialized unsigned transaction bytes. */
  transaction: Uint8Array;
  /**
   * WHICH linked Solana wallet must sign. Deliberately REQUIRED.
   *
   * The caller previously reached for `useWallets()[0]`, but an account can
   * have several linked Solana wallets and the server builds each transaction
   * for ONE specific sender (resolveWallet sorts isPrimary first). Signing
   * with any other one yields a transaction whose required signer never
   * signed, which mainnet rejects at preflight — after the ledger has already
   * locked the funds. Naming the signer removes the guess.
   */
  address: string;
  /**
   * The Solana cluster the transaction is for. Omitted = Privy's default,
   * "solana:mainnet". Whatever Privy reads or sends for it goes through this
   * cluster's RPC (PRIVY_CONFIG.solana.rpcs): a devnet v0 transaction named as
   * mainnet has a lookup table that does not exist there.
   */
  chain?: "solana:mainnet" | "solana:devnet" | "solana:testnet";
};

/** Arguments for the EVM smart-wallet bridge below. */
export type EvmSmartWalletSendArgs = {
  evmChainId: number;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
};

/**
 * Arguments for sending from the EMBEDDED EOA — not the smart account.
 *
 * These are different wallets with different addresses. Deposits land on the
 * EOA (it is what resolveWallet returns for an EVM chain), so the EOA is what
 * holds the tokens and the only account that can move them. A smart-wallet
 * send would be correctly sponsored and would transfer nothing, because the
 * balance is not there.
 */
export type EvmEoaSendArgs = {
  evmChainId: number;
  /** WHICH embedded wallet. Required for the same reason SolanaSignArgs.address
   *  is: an account can have several, and the server built for exactly one. */
  address: string;
  /** The callee. OMITTED for a contract-creation transaction (`data` is then
   *  the creation bytecode + encoded constructor) — the EVM NFT deploy
   *  (src/lib/evm/nft/useEvmNftCollection.ts) is the one caller that omits
   *  it. Every other caller passes a contract or recipient. */
  to?: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  /** Sigma pays the network: Privy's server sends it. Absent or false, the
   *  wallet signs it, pays for it, and it is sent from here (quietSend.ts). */
  sponsor?: boolean;
  /** Explicit gas limit. Optional and additive: omitted, the network's own
   *  estimate. The trade path always passes one (a pending-block estimate with a
   *  buffer, evmTradeCore `estimateTradeGas`) so a swap whose once-per-block
   *  writes a "latest" estimate skipped does not run out of gas on chain. */
  gas?: bigint;
  /** Filled in when it fails: whether anything can have gone out. Optional and
   *  additive, like `gas`. */
  report?: EvmSendReport;
};

/** One that the wallet only signs. It always pays the network itself. */
export type EvmEoaSignArgs = Pick<EvmEoaSendArgs, "evmChainId" | "address" | "to" | "data" | "value">;

export type PrivySnapshot = {
  ready: boolean;
  authenticated: boolean;
  user: { wallet?: { address: string } } | null;
  wallets: PrivyWalletEntry[];
  /** Every wallet that is this user's, both chains. See the type. Never one that
   *  was made for a model of theirs (selectWallet.ts, ownWallets). */
  linkedWallets: PrivyLinkedWallet[];
  fundWallet: (address?: string, what?: { dollars?: boolean }) => Promise<void>;
  importWallet: () => Promise<void>;
  connectWallet: () => Promise<void>;

  // ── THE SIGNING BRIDGE ─────────────────────────────────────────────────
  // `PrivySdkHost` mounts the real PrivyProvider as a SIBLING of `{children}`
  // (see the render at the bottom of this file), so NO page in the app is
  // ever inside it. Privy's own React hooks read that context and therefore
  // throw `Cannot read properties of null (reading 'connectors')` anywhere in
  // the app tree — which is exactly how the cross-chain buy path failed on
  // its first execution.
  //
  // So capability, not just state, has to cross the boundary. These are the
  // same stable-callable pattern as fundWallet/importWallet/connectWallet
  // above; they are closed over the SDK hooks INSIDE the provider.
  //
  // The stubs REJECT rather than resolve. A signing call that silently
  // succeeded while signing nothing is the one failure mode this must never
  // have.
  signSolanaTransaction: (args: SolanaSignArgs) => Promise<Uint8Array>;
  signAndSendSolanaTransaction: (args: SolanaSignArgs) => Promise<Uint8Array>;
  sendEvmSmartWalletTransaction: (
    args: EvmSmartWalletSendArgs
  ) => Promise<`0x${string}`>;
  /** Send from the embedded EOA. It answers with the hash, which is not yet a
   *  success: follow it. It throws where nothing was sent, except with `sponsor`,
   *  where Privy's server sends and `report` says how much is known. What landed
   *  is verified after the fact, in the watcher. */
  sendEvmEoaTransaction: (args: EvmEoaSendArgs) => Promise<`0x${string}`>;
  /** The same wallet, but what it signs goes to `hand` and is not sent from here. For a
   *  cash-out, whose bytes our server writes down before it sends them. A NotSent: the
   *  wallet signed nothing that anybody has. Anything else thrown is `hand`'s own. */
  signEvmEoaTransaction: <T>(args: EvmEoaSignArgs, hand: (signed: Signed) => Promise<T>) => Promise<T>;
  /** The ONLY typed-data signing the app is given, and it is not generic:
   *  the embedded EOA (never a connected or smart wallet) signs a perps
   *  TEST-network approveAgent or approveBuilderFee that
   *  features/perps/hl/approvals.ts builds and asserts field by field. Any
   *  other typed data is refused before the wallet sees it. Do not add a
   *  generic signTypedData here: nobody would see what it signs. */
  signHyperliquidTestnetApproval: (args: {
    address: string;
    request: TestnetApprovalRequest;
  }) => Promise<SignedTestnetApproval>;
  /** A perps TEST-network withdraw, and nothing else: the caller names only
   *  an amount; the destination is the signing embedded wallet itself and
   *  `withdrawable` is re-read before signing (features/perps/hl/withdraw.ts).
   *  A sibling of the approval bridge, not an overload. */
  signHyperliquidTestnetWithdraw: (args: { address: string; amount: string }) => Promise<SignedTestnetWithdraw>;
  /** A perps TEST-network deposit over Circle CCTP from the embedded wallet
   *  on Arbitrum Sepolia into its own perps account
   *  (features/perps/hl/deposit.ts). Refused when the live fee is above
   *  `shownMaxFeeUnits` (the fee the sheet displayed). Returns the
   *  transaction hash once its receipt succeeds. */
  depositPerpsTestnet: (args: { address: string; amount: string; shownMaxFeeUnits: bigint }) => Promise<`0x${string}`>;
  /** Card / Apple Pay into the user's OWN embedded EVM wallet on the perps
   *  deposit's source chain (features/perps/hl/onramp.ts). The destination is
   *  resolved inside the bridge, never taken from the caller: `expected` is
   *  only cross-checked against it. Refused on the test network and for any
   *  chain but the pinned one. Not a generic fundWallet. */
  fundPerpsWallet: (args: { expected: string; chainId: number; amount: string }) => Promise<{
    status: "completed" | "cancelled";
  }>;
  /** The owner's permission for their own orders to fill by themselves
   *  (src/lib/orders/permit/browser.ts, the one caller), and no general way to
   *  let somebody sign with a wallet. Three things, on an EMBEDDED wallet of
   *  this account's and on no other: Sigma's trading key is put on it WITH the
   *  list that holds it to its trades, never without one; every such key is
   *  taken off; and one list is signed for, whose rules are built inside the
   *  bridge (src/lib/orders/permit/request.ts). Do not add a generic
   *  addSigners or generateAuthorizationSignature here. */
  orderPermission: PermitHands;
  /** A wallet for a model they connect to Max (src/lib/max/agent/hands.ts, the one
   *  caller). `make` has Privy make one more Solana wallet of this account's, and
   *  that is all it can do; `token` is who they are, in Privy's own words, which is
   *  how the server learns what wallets there are. Signing for one goes through
   *  signSolanaTransaction, by its address. `makeEvm` makes the second one, which
   *  its perps account is of, and `move` signs one thing with it: dollars between
   *  that account and this person's own, "in" or "out" (perps/send.ts). */
  modelWallets: {
    token: () => Promise<string>;
    make: () => Promise<void>;
    makeEvm: () => Promise<void>;
    move: SignMove;
  };
  /** False when no smart wallet is provisioned; the EVM path checks this. */
  smartWalletReady: boolean;
};

/** Every bridged callable fails loudly before the SDK chunk is live. */
const SDK_NOT_MOUNTED = () =>
  Promise.reject(
    new Error(
      "PRIVY_SDK_NOT_MOUNTED — the SDK chunk has not finished loading, so " +
        "nothing can be signed yet"
    )
  );

const SNAPSHOT_STUB: PrivySnapshot = {
  ready: false,
  authenticated: false,
  user: null,
  wallets: [],
  linkedWallets: [],
  fundWallet: async () => {},
  importWallet: async () => {},
  connectWallet: async () => {},
  signSolanaTransaction: SDK_NOT_MOUNTED,
  signAndSendSolanaTransaction: SDK_NOT_MOUNTED,
  sendEvmSmartWalletTransaction: SDK_NOT_MOUNTED,
  sendEvmEoaTransaction: SDK_NOT_MOUNTED,
  signEvmEoaTransaction: SDK_NOT_MOUNTED,
  signHyperliquidTestnetApproval: SDK_NOT_MOUNTED,
  signHyperliquidTestnetWithdraw: SDK_NOT_MOUNTED,
  depositPerpsTestnet: SDK_NOT_MOUNTED,
  fundPerpsWallet: SDK_NOT_MOUNTED,
  orderPermission: { putKeyOn: SDK_NOT_MOUNTED, takeKeysOff: SDK_NOT_MOUNTED, signList: SDK_NOT_MOUNTED },
  modelWallets: { token: SDK_NOT_MOUNTED, make: SDK_NOT_MOUNTED, makeEvm: SDK_NOT_MOUNTED, move: SDK_NOT_MOUNTED },
  smartWalletReady: false,
};

const PrivySnapshotContext = createContext<PrivySnapshot>(SNAPSHOT_STUB);

export function usePrivySnapshot(): PrivySnapshot {
  return useContext(PrivySnapshotContext);
}

/* ─────────────────────────── SDK chunk load ─────────────────────────── */

/** Lifecycle of the lazy `PrivySdkHost` chunk.
 *  • `disabled` — NEXT_PUBLIC_PRIVY_APP_ID unset; the chunk never loads.
 *  • `loading`  — the import is in flight (including retries).
 *  • `loaded`   — the host mounted; the real PrivyProvider is running.
 *  • `failed`   — every attempt failed. Privy will never come up on this
 *                 page; consumers should stop waiting on it. */
export type PrivySdkStatus = "disabled" | "loading" | "loaded" | "failed";

const PrivySdkStatusContext = createContext<PrivySdkStatus>("disabled");

export function usePrivySdkStatus(): PrivySdkStatus {
  return useContext(PrivySdkStatusContext);
}

type PrivySdkHostComponent = ComponentType<{
  appId: string;
  onSnapshot: (snapshot: PrivySnapshot) => void;
}>;

// Held behind the env-literal ternary so that with NEXT_PUBLIC_PRIVY_APP_ID
// unset the whole arrow — `import()` included — is dead code and webpack
// drops the chunk from the graph, exactly as the old `dynamic()` call did.
const importPrivySdkHost = PRIVY_APP_ID
  ? () => import("./PrivySdkHost")
  : null;

const SDK_LOAD_MAX_ATTEMPTS = 4;
const SDK_LOAD_BASE_DELAY_MS = 400;

/**
 * Import the SDK host, retrying a failed/timed-out chunk request with
 * exponential backoff. webpack 5 clears its `installedChunks` entry and
 * removes the failed <script> on error, so a plain re-`import()` really
 * does re-request the chunk — no cache-busting query needed.
 */
async function loadPrivySdkHost(): Promise<{
  component: PrivySdkHostComponent;
  attempts: number;
}> {
  if (!importPrivySdkHost) throw new Error("Privy app id not configured");
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= SDK_LOAD_MAX_ATTEMPTS; attempt++) {
    try {
      const mod = await importPrivySdkHost();
      return {
        component: mod.default as unknown as PrivySdkHostComponent,
        attempts: attempt,
      };
    } catch (err) {
      lastError = err;
      if (attempt === SDK_LOAD_MAX_ATTEMPTS) break;
      const delay = SDK_LOAD_BASE_DELAY_MS * 2 ** (attempt - 1);
      console.warn(
        `[privy] SDK chunk load attempt ${attempt}/${SDK_LOAD_MAX_ATTEMPTS} failed; retrying in ${delay}ms`,
        err
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError ?? "unknown chunk load failure"));
}

/* ──────────────────── session-backed wallet address ─────────────────── */

/** Where a resolved address came from. `privy` is a live SDK wallet (can
 *  sign); `profile` is the signed-in user's stored address (display only). */
export type SigmaAddressSource = "privy" | "profile";

export type SigmaSessionWallet = {
  /** `idle` before the first attempt, `no-session` when there's no
   *  Supabase auth cookie to spend a request on, `loading` in flight,
   *  `resolved` once /api/me answered (address may still be null),
   *  `error` when the request itself failed. */
  status: "idle" | "no-session" | "loading" | "resolved" | "error";
  address: string | null;
  /** `embedded` = the Privy address persisted at signup, `external` =
   *  the legacy manually-linked wallet. */
  field: "embedded" | "external" | null;
};

const SESSION_IDLE: SigmaSessionWallet = {
  status: "idle",
  address: null,
  field: null,
};

// Module-level singleton: `useSigmaWallet()` is called from ~20 components,
// and every one of them must NOT fire its own /api/me request.
let sessionWallet: SigmaSessionWallet = SESSION_IDLE;
let sessionWalletStarted = false;
const sessionWalletSubscribers = new Set<
  (next: SigmaSessionWallet) => void
>();

function setSessionWallet(next: SigmaSessionWallet) {
  sessionWallet = next;
  sessionWalletSubscribers.forEach((notify) => notify(next));
  publishDiagnostics();
}

/**
 * True when the browser is holding a Supabase session cookie.
 * `@supabase/ssr` writes `sb-<ref>-auth-token` (chunked as `…auth-token.0`
 * on large sessions) without httpOnly — this file's `createBrowserClient`
 * has to read them too — so JS can see them. The `-code-verifier` cookie
 * exists mid-OAuth without a session, hence the exclusion.
 *
 * This is only a gate to avoid firing a guaranteed-401 /api/me on public
 * pages (landing, /login, /signup, the *-preview dev routes). A false
 * negative costs nothing but the fallback; it never produces a wrong
 * address.
 */
function hasSupabaseSessionCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .map((c) => c.trim().split("=")[0])
    .some(
      (name) =>
        name.startsWith("sb-") &&
        name.includes("auth-token") &&
        !name.includes("code-verifier")
    );
}

/** Kick the one-and-only /api/me read. Idempotent; safe to call from
 *  every consumer's mount effect. */
function ensureSessionWallet(): void {
  if (sessionWalletStarted) return;
  sessionWalletStarted = true;

  // A DEVELOPMENT build asks even without the cookie. The dev preview session
  // (lib/auth.ts, SIGMA_DEV_PREVIEW_SESSION) signs the SERVER in with no
  // Supabase cookie in the browser, so this gate turned every local preview
  // into "no wallet" for an account that has one: no address, no balance,
  // an em dash on every wallet surface that beta fills in (the phone
  // homepage's balance could not be reviewed for it, 2026-12-22). Signed out
  // in development the read answers 401 and lands exactly where a stale
  // cookie lands in production: "resolved", no address. Compiled out of every
  // other build, where the cookie still decides.
  if (!hasSupabaseSessionCookie() && process.env.NODE_ENV !== "development") {
    setSessionWallet({ status: "no-session", address: null, field: null });
    return;
  }

  setSessionWallet({ status: "loading", address: null, field: null });
  fetch("/api/me", { cache: "no-store", credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const user = (data as { user?: Record<string, unknown> } | null)?.user;
      const embedded =
        typeof user?.embeddedWalletAddress === "string" &&
        user.embeddedWalletAddress
          ? user.embeddedWalletAddress
          : null;
      const external =
        typeof user?.walletAddress === "string" && user.walletAddress
          ? user.walletAddress
          : null;
      const address = embedded ?? external;
      setSessionWallet({
        status: "resolved",
        address,
        field: embedded ? "embedded" : external ? "external" : null,
      });
    })
    .catch((err) => {
      console.warn(
        "[privy] /api/me lookup for the stored wallet address failed",
        err
      );
      setSessionWallet({ status: "error", address: null, field: null });
    });
}

/**
 * Publish an embedded address that was just persisted to the profile row.
 *
 * The session wallet is resolved ONCE per page load, so a back-fill (see
 * `usePrivyWallet`) would otherwise be invisible until a reload — every
 * surface reading `addressSource` would keep saying the profile has no
 * wallet even though it now does. Narrow on purpose: it only ever moves
 * the state from "resolved with no address" to "resolved, embedded", and
 * never manufactures a session that `ensureSessionWallet` did not find.
 */
export function noteEmbeddedWalletBackfilled(address: string): void {
  if (sessionWallet.status !== "resolved" || sessionWallet.address) return;
  setSessionWallet({ status: "resolved", address, field: "embedded" });
}

/**
 * The signed-in user's stored wallet address, resolved once per page
 * load. Read by `useSigmaWallet()`; exported so a debugging surface can
 * see it directly.
 */
export function useSigmaSessionWallet(): SigmaSessionWallet {
  const [state, setState] = useState<SigmaSessionWallet>(SESSION_IDLE);
  useEffect(() => {
    sessionWalletSubscribers.add(setState);
    ensureSessionWallet();
    // Catch up with anything that resolved before this component mounted.
    setState(sessionWallet);
    return () => {
      sessionWalletSubscribers.delete(setState);
    };
  }, []);
  return state;
}

/* ───────────────────────────── diagnostics ──────────────────────────── */

type PrivyDiagnostics = {
  appIdConfigured: boolean;
  sdkStatus: PrivySdkStatus;
  sdkAttempts: number;
  sdkLoadMs: number | null;
  sdkError: string | null;
  privyReady: boolean;
  privyAuthenticated: boolean;
  privyWalletCount: number;
  sessionStatus: SigmaSessionWallet["status"];
  sessionAddress: string | null;
};

const diagnostics: PrivyDiagnostics = {
  appIdConfigured: !!PRIVY_APP_ID,
  sdkStatus: PRIVY_APP_ID ? "loading" : "disabled",
  sdkAttempts: 0,
  sdkLoadMs: null,
  sdkError: null,
  privyReady: false,
  privyAuthenticated: false,
  privyWalletCount: 0,
  sessionStatus: "idle",
  sessionAddress: null,
};

/** Mirror the whole wallet-bootstrap state onto `window.__sigmaPrivy__`.
 *  This exists so "the wallet didn't come up" is answerable from a
 *  console one-liner instead of guesswork — the previous failure mode was
 *  completely silent. */
function publishDiagnostics() {
  if (typeof window === "undefined") return;
  diagnostics.sessionStatus = sessionWallet.status;
  diagnostics.sessionAddress = sessionWallet.address;
  (window as unknown as Record<string, unknown>).__sigmaPrivy__ = {
    ...diagnostics,
  };
}

/* ─────────────────────────────── provider ───────────────────────────── */

/**
 * App-root Privy provider. Wraps `<body>` in `src/app/layout.tsx`.
 *
 * When the SDK is unavailable, this is a passthrough — no extra DOM,
 * no errors, but `usePrivyWallet()` returns `{ ready: false, address: null }`
 * so feature-flagged UI (the Sigma Wallet card, the Fund Wallet button)
 * just hides itself.
 */
export function PrivyAppProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<PrivySnapshot>(SNAPSHOT_STUB);
  const [SdkHost, setSdkHost] = useState<PrivySdkHostComponent | null>(null);
  const [sdkStatus, setSdkStatus] = useState<PrivySdkStatus>(
    PRIVY_APP_ID ? "loading" : "disabled"
  );

  // Eager, browser-only, retrying import of the SDK host. Runs on the
  // provider's first commit — i.e. on page mount, before any user
  // interaction — and never on the server (effects don't run there, so
  // this keeps the old `ssr: false` guarantee).
  useEffect(() => {
    if (!PRIVY_APP_ID || !importPrivySdkHost) {
      publishDiagnostics();
      return;
    }
    let cancelled = false;
    const startedAt =
      typeof performance !== "undefined" ? performance.now() : 0;
    loadPrivySdkHost()
      .then(({ component, attempts }) => {
        if (cancelled) return;
        diagnostics.sdkStatus = "loaded";
        diagnostics.sdkAttempts = attempts;
        diagnostics.sdkLoadMs =
          typeof performance !== "undefined"
            ? Math.round(performance.now() - startedAt)
            : null;
        publishDiagnostics();
        // Functional form: setState treats a bare function as an updater.
        setSdkHost(() => component);
        setSdkStatus("loaded");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        diagnostics.sdkStatus = "failed";
        diagnostics.sdkAttempts = SDK_LOAD_MAX_ATTEMPTS;
        diagnostics.sdkError =
          err instanceof Error ? err.message : String(err);
        publishDiagnostics();
        console.error(
          `[privy] SDK host chunk failed to load after ${SDK_LOAD_MAX_ATTEMPTS} attempts. ` +
            "The Sigma Wallet will fall back to the signed-in profile address and " +
            "cannot sign transactions on this page. See window.__sigmaPrivy__.",
          err
        );
        setSdkStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Start the stored-address lookup at the root too, so the address is in
  // flight from page mount rather than from whenever the first wallet
  // consumer happens to render.
  useEffect(() => {
    ensureSessionWallet();
  }, []);

  // Mirror SDK state into the diagnostics object.
  useEffect(() => {
    diagnostics.privyReady = snapshot.ready;
    diagnostics.privyAuthenticated = snapshot.authenticated;
    diagnostics.privyWalletCount = snapshot.wallets.length;
    publishDiagnostics();
  }, [snapshot]);

  if (!PRIVY_APP_ID) {
    return (
      <PrivySdkStatusContext.Provider value="disabled">
        <PrivyMountedContext.Provider value={false}>
          {children}
        </PrivyMountedContext.Provider>
      </PrivySdkStatusContext.Provider>
    );
  }

  return (
    <PrivySdkStatusContext.Provider value={sdkStatus}>
      <PrivyMountedContext.Provider value={true}>
        <PrivySnapshotContext.Provider value={snapshot}>
          {/* Sibling, not wrapper: children never wait on the SDK chunk.
              The host mounts the real PrivyProvider around a publisher
              that mirrors SDK state into the snapshot context above. */}
          {SdkHost ? (
            <SdkHost appId={PRIVY_APP_ID} onSnapshot={setSnapshot} />
          ) : null}
          {children}
        </PrivySnapshotContext.Provider>
      </PrivyMountedContext.Provider>
    </PrivySdkStatusContext.Provider>
  );
}

// ── customAuth is now ENABLED (see PrivySdkHost) ──────────────────────
// Privy is handed the existing Supabase session instead of running its own
// login, via `customAuth` in PrivySdkHost's config. `usePrivy()
// .authenticated` therefore flips for a signed-in user and
// `embeddedWallets.createOnLogin` fires, so a wallet is provisioned with no
// user action — which is what the fallback below was standing in for.
//
// This depends on the Privy dashboard for NEXT_PUBLIC_PRIVY_APP_ID being
// configured with Supabase's JWKS endpoint + issuer. That was done on
// 2026-08-09. If it is ever removed or the Supabase project's JWKS/issuer
// changes, every token is rejected and Privy silently returns to
// unauthenticated — the symptom is accounts reaching the app with no
// embedded wallet again.
//
// The session-backed address fallback below is deliberately KEPT. It still
// covers the window before Privy resolves on a cold load, an account whose
// address predates this wiring, and any environment where the dashboard
// config is absent.
