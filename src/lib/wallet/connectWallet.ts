// Shared wallet-connect helpers for the bits of the app that need to
// trigger an in-page wallet connection flow (Phantom / MetaMask)
// outside of the dedicated `<ConnectWalletButton>` component.
//
// Why this exists
// ---------------
// `<ConnectWalletButton>` owns its own picker UI + connect logic and
// works great on the surfaces that render the button directly. The
// new LeftSidebar / MobileNavDrawer footer drops the button in favor
// of an inline "Connect Wallet" entry inside the ⋯ menu, which means
// a different caller needs to drive the same connection flow without
// re-implementing the Phantom + MetaMask handshakes.
//
// NOTE (2026-08-29): `<ConnectWalletButton>` is DEAD CODE — unmounted, see the
// banner in that file — so this module has exactly ONE live surface today,
// `AccountSwitcherFooter`. The `storage`-event read-back it implements still
// works; there is simply no second writer left to sync with.

export type WalletChain = "solana" | "ethereum";

export interface WalletConnection {
  chain: WalletChain;
  address: string;
}

/** localStorage key shared by every surface that surfaces external
 *  wallet connection state. `<ConnectWalletButton>` keeps its own duplicate
 *  literal (`const STORAGE_KEY = "sigma:wallet"`) rather than importing this,
 *  so NOTHING enforces the match — that file is dead code today; if it is
 *  revived, make it import this constant. */
export const WALLET_STORAGE_KEY = "sigma:wallet";

/** Standard 4-and-4 truncation used everywhere a wallet address
 *  appears in chrome (sidebar footer, host info chip, etc.). */
export function shortenWalletAddress(addr: string): string {
  if (addr.length <= 10) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

/** Read the user's previously-connected external wallet from
 *  localStorage. Returns `null` when no connection is stored or when
 *  the stored value can't be parsed. Safe on the server (returns
 *  `null` immediately if `localStorage` isn't defined). */
export function loadStoredWallet(): WalletConnection | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WALLET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.chain || !parsed?.address) return null;
    return parsed as WalletConnection;
  } catch {
    return null;
  }
}

/** Persist or clear the user's connected external wallet. */
export function saveStoredWallet(conn: WalletConnection | null): void {
  if (typeof window === "undefined") return;
  try {
    if (conn) {
      window.localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(conn));
    } else {
      window.localStorage.removeItem(WALLET_STORAGE_KEY);
    }
  } catch {
    /* ignore quota / private-mode errors */
  }
}

/** Pop the Phantom (Solana) wallet picker. Resolves with the
 *  connected `WalletConnection`; rejects with a user-facing
 *  message that callers can surface in their picker UI. */
export async function connectPhantomWallet(): Promise<WalletConnection> {
  const provider =
    (window as unknown as { phantom?: { solana?: { isPhantom?: boolean; connect?: () => Promise<{ publicKey?: { toString?: () => string } }> } } }).phantom?.solana ??
    (window as unknown as { solana?: { isPhantom?: boolean; connect?: () => Promise<{ publicKey?: { toString?: () => string } }> } }).solana;
  if (!provider || !provider.isPhantom) {
    window.open("https://phantom.app/download", "_blank");
    throw new Error("Phantom not detected — install the extension first.");
  }
  if (!provider.connect) throw new Error("Phantom provider missing connect().");
  const res = await provider.connect();
  const address =
    res?.publicKey?.toString?.() ?? String(res?.publicKey ?? "");
  if (!address) throw new Error("Phantom returned no address.");
  return { chain: "solana", address };
}

/** Pop the MetaMask (Ethereum) wallet picker. Same rejection
 *  contract as `connectPhantomWallet`. */
export async function connectMetaMaskWallet(): Promise<WalletConnection> {
  const eth = (window as unknown as {
    ethereum?: {
      isMetaMask?: boolean;
      request: (req: { method: string }) => Promise<string[]>;
    };
  }).ethereum;
  if (!eth || !eth.isMetaMask) {
    window.open("https://metamask.io/download/", "_blank");
    throw new Error("MetaMask not detected — install the extension first.");
  }
  const accounts: string[] = await eth.request({
    method: "eth_requestAccounts",
  });
  const address = accounts?.[0];
  if (!address) throw new Error("MetaMask returned no address.");
  return { chain: "ethereum", address };
}
