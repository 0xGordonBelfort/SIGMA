"use client";

// External wallets in the browser: find Phantom, Backpack and MetaMask, ask one
// to connect, and link it to the signed-in Sigma account with a signature the
// server checks (src/app/api/wallets/link, src/lib/wallets/externalLink.ts).
//
// ── HOW EACH WALLET IS FOUND ──
// Phantom and Backpack register through the Wallet Standard, the same channel
// Privy's Solana connectors read. The two-event handshake below is the whole
// of @wallet-standard/app's discovery, inlined so no undeclared package is
// imported: the app announces "app-ready", and each wallet answers by
// registering, now or when it loads later. Phantom's legacy window.phantom
// provider is the fallback for builds that predate the standard.
//
// MetaMask is found through EIP-6963 by its reverse-DNS id (io.metamask).
// window.ethereum alone is not trusted to be MetaMask: Phantom, Brave and
// others set isMetaMask on their own injected provider.
//
// ── WHAT IS NEVER DONE HERE ──
// No key is imported, nothing is exported, and no address is sent to the
// server as a claim: the server rebuilds the message from its own session and
// verifies the signature itself. A wallet the server refuses is not linked,
// whatever this module saw.

export type ExternalWalletKind = "phantom" | "backpack" | "metamask";
export type WalletChainType = "solana" | "ethereum";

export const EXTERNAL_WALLETS: ReadonlyArray<{
  kind: ExternalWalletKind;
  name: string;
  chainType: WalletChainType;
  chainLabel: string;
}> = [
  { kind: "phantom", name: "Phantom", chainType: "solana", chainLabel: "Solana" },
  { kind: "backpack", name: "Backpack", chainType: "solana", chainLabel: "Solana" },
  { kind: "metamask", name: "MetaMask", chainType: "ethereum", chainLabel: "Ethereum" },
];

export function walletMeta(kind: ExternalWalletKind) {
  return EXTERNAL_WALLETS.find((w) => w.kind === kind)!;
}

/* ───────────────────────────── discovery ───────────────────────────── */

type StandardAccount = {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
};
type StandardWallet = {
  name: string;
  chains?: readonly string[];
  accounts: readonly StandardAccount[];
  features: Record<string, unknown>;
};
type StandardConnectFeature = {
  connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly StandardAccount[] }>;
};
type StandardSignMessageFeature = {
  signMessage: (
    ...inputs: { account: StandardAccount; message: Uint8Array }[]
  ) => Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array }[]>;
};

let standardRegistry: Map<string, StandardWallet> | null = null;

function standardWallets(): Map<string, StandardWallet> {
  if (standardRegistry) return standardRegistry;
  const registry = new Map<string, StandardWallet>();
  standardRegistry = registry;
  if (typeof window === "undefined") return registry;
  const api = Object.freeze({
    register: (...wallets: StandardWallet[]) => {
      for (const w of wallets) {
        if (w && typeof w.name === "string" && w.features) registry.set(w.name, w);
      }
      return () => {};
    },
  });
  try {
    window.addEventListener("wallet-standard:register-wallet", (e) => {
      const callback = (e as CustomEvent).detail;
      if (typeof callback === "function") callback(api);
    });
    window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  } catch {
    /* a wallet that throws while registering is simply not offered */
  }
  return registry;
}

type Eip1193 = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};
type Eip6963Detail = {
  info: { rdns: string; name: string; uuid: string };
  provider: Eip1193;
};

let eip6963Registry: Map<string, Eip6963Detail> | null = null;

function eip6963Providers(): Map<string, Eip6963Detail> {
  if (eip6963Registry) {
    // Ask again on every look: a wallet that loaded since answers now.
    try {
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    } catch {
      /* ignore */
    }
    return eip6963Registry;
  }
  const registry = new Map<string, Eip6963Detail>();
  eip6963Registry = registry;
  if (typeof window === "undefined") return registry;
  window.addEventListener("eip6963:announceProvider", (e) => {
    const d = (e as CustomEvent).detail as Eip6963Detail | undefined;
    if (d?.info?.rdns && typeof d.provider?.request === "function") registry.set(d.info.rdns, d);
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  return registry;
}

const METAMASK_RDNS = ["io.metamask", "io.metamask.flask", "io.metamask.mobile"];

function metaMaskProvider(): Eip1193 | null {
  const announced = eip6963Providers();
  for (const rdns of METAMASK_RDNS) {
    const d = announced.get(rdns);
    if (d) return d.provider;
  }
  // Before EIP-6963 (MetaMask < 11): only a window.ethereum that says it is
  // MetaMask and is not one of the wallets known to say so too.
  const eth = (window as unknown as {
    ethereum?: Eip1193 & Record<string, unknown> & { providers?: (Eip1193 & Record<string, unknown>)[] };
  }).ethereum;
  const candidates = eth?.providers?.length ? eth.providers : eth ? [eth] : [];
  const real = candidates.find(
    (p) =>
      p.isMetaMask === true &&
      !p.isPhantom &&
      !p.isBraveWallet &&
      !p.isRabby &&
      !p.isCoinbaseWallet &&
      !p.isBackpack &&
      typeof p.request === "function"
  );
  return real ?? null;
}

type LegacySolanaProvider = {
  isPhantom?: boolean;
  connect: () => Promise<{ publicKey?: { toString(): string } }>;
  signMessage: (
    message: Uint8Array,
    display?: string
  ) => Promise<{ signature: Uint8Array } | Uint8Array>;
};

function legacySolanaProvider(kind: "phantom" | "backpack"): LegacySolanaProvider | null {
  const w = window as unknown as {
    phantom?: { solana?: LegacySolanaProvider };
    backpack?: LegacySolanaProvider;
  };
  const p = kind === "phantom" ? w.phantom?.solana : w.backpack;
  if (!p || typeof p.connect !== "function" || typeof p.signMessage !== "function") return null;
  if (kind === "phantom" && !p.isPhantom) return null;
  return p;
}

function standardWalletFor(kind: "phantom" | "backpack"): StandardWallet | null {
  const w = standardWallets().get(kind === "phantom" ? "Phantom" : "Backpack");
  if (!w) return null;
  if (!w.features["standard:connect"] || !w.features["solana:signMessage"]) return null;
  return w;
}

/** Whether this browser can talk to `kind` right now. */
export function isWalletInstalled(kind: ExternalWalletKind): boolean {
  if (typeof window === "undefined") return false;
  if (kind === "metamask") return metaMaskProvider() !== null;
  return standardWalletFor(kind) !== null || legacySolanaProvider(kind) !== null;
}

export function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * Where to send someone whose browser has no `kind`. On a phone: the wallet's
 * own in-app browser, opened on this page (they sign in to Sigma there and
 * link from inside it). On a computer: the wallet's download page.
 */
export function walletInstallUrl(kind: ExternalWalletKind): string {
  if (typeof window === "undefined") return "";
  const here = window.location.href;
  if (isMobileBrowser()) {
    if (kind === "phantom") {
      return `https://phantom.app/ul/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(window.location.origin)}`;
    }
    if (kind === "backpack") {
      return `https://backpack.app/ul/v1/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(window.location.origin)}`;
    }
    return `https://metamask.app.link/dapp/${window.location.host}${window.location.pathname}${window.location.search}`;
  }
  if (kind === "phantom") return "https://phantom.app/download";
  if (kind === "backpack") return "https://backpack.app/downloads";
  return "https://metamask.io/download/";
}

/* ───────────────────────────── connect + sign ───────────────────────────── */

type Connected = {
  chainType: WalletChainType;
  address: string;
  chainId: number;
  sign: (message: string) => Promise<string>;
};

/** A refusal the person should read, distinct from a bug. */
export class WalletLinkError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "WalletLinkError";
  }
}

function isUserRejection(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown; name?: unknown } | null;
  if (err?.code === 4001 || err?.code === "ACTION_REJECTED") return true;
  const text = `${String(err?.name ?? "")} ${String(err?.message ?? "")}`;
  return /reject|denied|declin|cancel|closed/i.test(text);
}

const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

const toHexUtf8 = (text: string) =>
  "0x" +
  Array.from(new TextEncoder().encode(text))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

async function connectSolana(kind: "phantom" | "backpack"): Promise<Connected> {
  const name = walletMeta(kind).name;
  const std = standardWalletFor(kind);
  if (std) {
    const { accounts } = await (std.features["standard:connect"] as StandardConnectFeature).connect();
    const account =
      accounts.find((a) => a.chains?.some((c) => c.startsWith("solana:"))) ?? accounts[0];
    if (!account?.address) throw new WalletLinkError(`${name} returned no account.`, "NO_ACCOUNT");
    return {
      chainType: "solana",
      address: account.address,
      chainId: 1,
      sign: async (message) => {
        const signer = std.features["solana:signMessage"] as StandardSignMessageFeature;
        const [out] = await signer.signMessage({
          account,
          message: new TextEncoder().encode(message),
        });
        if (!out?.signature) throw new WalletLinkError(`${name} returned no signature.`, "NO_SIGNATURE");
        return toBase64(out.signature);
      },
    };
  }
  const legacy = legacySolanaProvider(kind);
  if (!legacy) throw new WalletLinkError(`${name} isn't available in this browser.`, "NOT_INSTALLED");
  const res = await legacy.connect();
  const address = res?.publicKey?.toString() ?? "";
  if (!address) throw new WalletLinkError(`${name} returned no account.`, "NO_ACCOUNT");
  return {
    chainType: "solana",
    address,
    chainId: 1,
    sign: async (message) => {
      const out = await legacy.signMessage(new TextEncoder().encode(message), "utf8");
      const sig = out instanceof Uint8Array ? out : out?.signature;
      if (!sig) throw new WalletLinkError(`${name} returned no signature.`, "NO_SIGNATURE");
      return toBase64(sig);
    },
  };
}

async function connectMetaMask(): Promise<Connected> {
  const provider = metaMaskProvider();
  if (!provider) throw new WalletLinkError("MetaMask isn't available in this browser.", "NOT_INSTALLED");
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[] | undefined;
  const address = accounts?.[0];
  if (!address) throw new WalletLinkError("MetaMask returned no account.", "NO_ACCOUNT");
  let chainId = 1;
  try {
    const hex = (await provider.request({ method: "eth_chainId" })) as string;
    const n = Number.parseInt(hex, 16);
    if (Number.isSafeInteger(n) && n > 0) chainId = n;
  } catch {
    /* EIP-4361 needs a chain id; mainnet's is as good as any for a link */
  }
  return {
    chainType: "ethereum",
    address,
    chainId,
    sign: async (message) => {
      const signature = (await provider.request({
        method: "personal_sign",
        params: [toHexUtf8(message), address],
      })) as string;
      if (typeof signature !== "string") {
        throw new WalletLinkError("MetaMask returned no signature.", "NO_SIGNATURE");
      }
      return signature;
    },
  };
}

/* ───────────────────────────── signing trades with an active linked wallet ───────────────────────────── */
// Only for the flows the founder moved to a linked wallet (lib/wallet/
// activeWallet.ts): its own Solana launchpad / DEX trades and EVM token
// trades. Each call re-checks that the extension is on the SAME account the
// person picked; a wallet switched to another account in its own app is
// refused rather than asked to sign for a payer it is not.

type StandardSignTransactionFeature = {
  signTransaction: (
    ...inputs: { account: StandardAccount; transaction: Uint8Array; chain?: string }[]
  ) => Promise<readonly { signedTransaction: Uint8Array }[]>;
};

/**
 * Sign serialized Solana transaction bytes (legacy or v0) as `address` with a
 * linked Phantom or Backpack. Bytes in, signed bytes out, like Privy's
 * signSolanaTransaction, so SigmaWalletBridge's checks (fee payer, unchanged
 * message) apply to both alike.
 */
export async function signSolanaWithLinkedWallet(
  kind: "phantom" | "backpack",
  address: string,
  transaction: Uint8Array,
  chain: string
): Promise<Uint8Array> {
  const name = walletMeta(kind).name;
  const std = standardWalletFor(kind);
  const feature = std?.features["solana:signTransaction"] as StandardSignTransactionFeature | undefined;
  if (!std || !feature) {
    throw new WalletLinkError(
      `${name} isn't available in this browser. Switch back to your Sigma wallet, or open Sigma where ${name} is installed.`,
      "NOT_INSTALLED"
    );
  }
  const connect = std.features["standard:connect"] as StandardConnectFeature;
  let account = std.accounts.find((a) => a.address === address);
  if (!account) {
    try {
      // A wallet that trusts this site reconnects without a prompt.
      await connect.connect({ silent: true });
    } catch {
      /* fall through to the prompt */
    }
    account = std.accounts.find((a) => a.address === address);
  }
  if (!account) {
    try {
      const { accounts } = await connect.connect();
      account = accounts.find((a) => a.address === address);
    } catch (e) {
      if (isUserRejection(e)) throw new WalletLinkError(`Cancelled in ${name}.`, "REJECTED");
      throw e;
    }
  }
  if (!account) {
    throw new WalletLinkError(
      `${name} is on a different account. Switch ${name} to ${address.slice(0, 4)}…${address.slice(-4)}, or switch back to your Sigma wallet.`,
      "WRONG_ACCOUNT"
    );
  }
  try {
    const [out] = await feature.signTransaction({ account, transaction, chain });
    if (!out?.signedTransaction) throw new WalletLinkError(`${name} returned no signature.`, "NO_SIGNATURE");
    return out.signedTransaction;
  } catch (e) {
    if (e instanceof WalletLinkError) throw e;
    if (isUserRejection(e)) throw new WalletLinkError(`Cancelled in ${name}.`, "REJECTED");
    throw e;
  }
}

/** What MetaMask needs to add a chain it does not know (Robinhood Chain). */
export type EvmChainParams = {
  id: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrl: string;
  explorerUrl?: string;
};

/**
 * Send an EVM transaction from a linked MetaMask as `from`, on `chain`,
 * switching (or adding) the chain first. The person pays their own gas: no
 * sponsorship reaches a wallet Sigma does not hold.
 */
export async function sendEvmWithLinkedWallet(
  from: string,
  chain: EvmChainParams,
  tx: { to: string; data: string; value: bigint; gas?: bigint }
): Promise<`0x${string}`> {
  const provider = metaMaskProvider();
  if (!provider) {
    throw new WalletLinkError(
      "MetaMask isn't available in this browser. Switch back to your Sigma wallet, or open Sigma where MetaMask is installed.",
      "NOT_INSTALLED"
    );
  }
  const call = async <T,>(method: string, params?: unknown[]): Promise<T> => {
    try {
      return (await provider.request({ method, params })) as T;
    } catch (e) {
      if (isUserRejection(e)) throw new WalletLinkError("Cancelled in MetaMask.", "REJECTED");
      throw e;
    }
  };
  const accounts = await call<string[]>("eth_requestAccounts");
  if (!accounts?.some((a) => a.toLowerCase() === from.toLowerCase())) {
    throw new WalletLinkError(
      `MetaMask is on a different account. Switch MetaMask to ${from.slice(0, 6)}…${from.slice(-4)}, or switch back to your Sigma wallet.`,
      "WRONG_ACCOUNT"
    );
  }
  const chainHex = `0x${chain.id.toString(16)}`;
  const current = String(await call<string>("eth_chainId")).toLowerCase();
  if (current !== chainHex) {
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
    } catch (e) {
      if (isUserRejection(e)) throw new WalletLinkError("Cancelled in MetaMask.", "REJECTED");
      const code = (e as { code?: unknown } | null)?.code;
      if (code !== 4902 && !/unrecognized|unknown chain|not added/i.test(String((e as Error)?.message ?? ""))) {
        throw e;
      }
      await call("wallet_addEthereumChain", [
        {
          chainId: chainHex,
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: [chain.rpcUrl],
          ...(chain.explorerUrl ? { blockExplorerUrls: [chain.explorerUrl] } : {}),
        },
      ]);
    }
  }
  const hash = await call<string>("eth_sendTransaction", [
    {
      from,
      to: tx.to,
      data: tx.data,
      value: `0x${tx.value.toString(16)}`,
      ...(tx.gas !== undefined ? { gas: `0x${tx.gas.toString(16)}` } : {}),
    },
  ]);
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    throw new WalletLinkError("MetaMask returned no transaction hash.", "NO_HASH");
  }
  return hash as `0x${string}`;
}

/* ───────────────────────────── the server round trip ───────────────────────────── */

export type LinkedWallet = {
  chainType: WalletChainType;
  address: string;
  provider: string;
  isPrimary: boolean;
  chains: string[];
  linkedAt?: string;
};

const LINK_ERRORS: Record<string, string> = {
  UNAUTHENTICATED: "Sign in to link a wallet.",
  WALLET_TAKEN: "That wallet is linked to another Sigma account.",
  SIGNATURE_INVALID: "The signature didn't match this wallet. Try again.",
  CHALLENGE_EXPIRED: "That request expired. Try again.",
  INVALID_CHALLENGE: "That request expired. Try again.",
  INVALID_ADDRESS: "That wallet's address isn't one Sigma can link.",
  LINK_LIMIT: "This account has linked the most wallets it can hold.",
  LINKING_PAUSED: "Wallet linking is paused while Sigma updates a service. Try again later.",
  RATE_LIMITED: "Too many tries. Wait a minute, then try again.",
};

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof data.error === "string" ? data.error : `HTTP_${res.status}`;
    throw new WalletLinkError(LINK_ERRORS[code] ?? "Couldn't link that wallet. Try again.", code);
  }
  return data;
}

/**
 * Connect `kind`, have it sign this account's challenge, and link it.
 * Resolves with the wallet as the server recorded it; rejects with a
 * WalletLinkError whose message is ready to show.
 */
export async function linkExternalWallet(kind: ExternalWalletKind): Promise<LinkedWallet> {
  const name = walletMeta(kind).name;
  let conn: Connected;
  try {
    conn = kind === "metamask" ? await connectMetaMask() : await connectSolana(kind);
  } catch (e) {
    if (e instanceof WalletLinkError) throw e;
    if (isUserRejection(e)) throw new WalletLinkError(`Cancelled in ${name}.`, "REJECTED");
    throw new WalletLinkError(`Couldn't connect ${name}. Try again.`, "CONNECT_FAILED");
  }

  const challenge = await postJson("/api/wallets/link/challenge", {
    chainType: conn.chainType,
    address: conn.address,
    chainId: conn.chainId,
  });
  const message = String(challenge.message ?? "");
  if (!message) throw new WalletLinkError("Couldn't link that wallet. Try again.", "NO_CHALLENGE");

  let signature: string;
  try {
    signature = await conn.sign(message);
  } catch (e) {
    if (e instanceof WalletLinkError) throw e;
    if (isUserRejection(e)) throw new WalletLinkError(`Cancelled in ${name}.`, "REJECTED");
    throw new WalletLinkError(`${name} couldn't sign. Try again.`, "SIGN_FAILED");
  }

  const out = await postJson("/api/wallets/link", {
    external: {
      chainType: conn.chainType,
      address: conn.address,
      chainId: conn.chainId,
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      signature,
    },
  });
  const linked = out.linked as LinkedWallet | undefined;
  if (!linked?.address) throw new WalletLinkError("Couldn't link that wallet. Try again.", "NO_RESULT");
  rememberWalletKind(linked.address, kind);
  return { ...linked, isPrimary: false };
}

/** The caller's wallets as the server records them (GET /api/wallets/link). */
export async function fetchLinkedWallets(): Promise<LinkedWallet[]> {
  const res = await fetch("/api/wallets/link", { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new WalletLinkError("Couldn't load your wallets.", `HTTP_${res.status}`);
  const data = (await res.json().catch(() => ({}))) as { wallets?: LinkedWallet[] };
  return Array.isArray(data.wallets) ? data.wallets : [];
}

/* ───────────────────────────── which app is which ───────────────────────────── */
// The server records an address, not the app that holds it. This browser
// remembers which app linked each address so the list can show its logo; on
// another device a linked wallet shows as a plain Solana or EVM wallet.

const KIND_KEY = "sigma:linked-wallet-kinds";

function rememberWalletKind(address: string, kind: ExternalWalletKind): void {
  try {
    const map = JSON.parse(window.localStorage.getItem(KIND_KEY) ?? "{}") as Record<string, string>;
    map[address.toLowerCase()] = kind;
    window.localStorage.setItem(KIND_KEY, JSON.stringify(map));
  } catch {
    /* private mode: the row falls back to a plain label */
  }
}

export function rememberedWalletKind(address: string): ExternalWalletKind | null {
  try {
    const map = JSON.parse(window.localStorage.getItem(KIND_KEY) ?? "{}") as Record<string, string>;
    const kind = map[address.toLowerCase()];
    return kind === "phantom" || kind === "backpack" || kind === "metamask" ? kind : null;
  } catch {
    return null;
  }
}
