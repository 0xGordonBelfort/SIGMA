import type { PrivyLinkedWallet } from "@/lib/privy/PrivyAppProvider";
import type { PrivyChainType } from "@/lib/wallets/chains";

/**
 * Privy's embedded (custodied) wallet client types. Both are Privy-held;
 * "privy-v2" is the newer one. Anything else — "metamask", "rainbow",
 * "coinbase_wallet" — is an EXTERNAL wallet the user connected.
 */
const EMBEDDED_CLIENT_TYPES = new Set(["privy", "privy-v2"]);

/**
 * The user's EMBEDDED wallet for a chain, or null if they have none.
 *
 * ⚠️ ORDER IN `linkedWallets` IS MOST-RECENTLY-CONNECTED FIRST, NOT EMBEDDED FIRST.
 * Privy builds the list as
 *   [...embedded, ...external].sort((a, b) => b.connectedAt - a.connectedAt)
 * so `find(w => w.chainType === "ethereum")` returns whichever wallet was
 * connected last. Connect MetaMask once from Settings → Wallet — which the app
 * explicitly invites, and which PrivySdkHost's own comment says is why external
 * wallets are hidden at login — and it becomes entry [0] for everything that
 * asks that way.
 *
 * On a Robinhood launch that mattered permanently: SigmaBondingCurve pins
 * `m.creator = msg.sender` at createLaunch and the field is, in its own words,
 * "Set once at createLaunch and never again". So the 0.70% creator fee stream
 * for the life of the token would be pinned to whichever wallet happened to be
 * newest when the user pressed Launch.
 *
 * usePrivyWallet already had this precedence right and inline. One selector
 * now, because a rule that lives in two places is two rules that agree until
 * they don't.
 */
export function findEmbeddedWallet(
  linkedWallets: readonly PrivyLinkedWallet[],
  chainType: PrivyChainType
): PrivyLinkedWallet | null {
  const onChain = linkedWallets.filter((w) => w.chainType === chainType);
  return (
    onChain.find((w) => EMBEDDED_CLIENT_TYPES.has(w.walletClientType ?? "")) ?? null
  );
}

/**
 * The wallet to DISPLAY for a chain: the embedded one, else whatever else is
 * linked. A display fallback is fine — showing the user their connected
 * MetaMask is not a lie.
 *
 * NEVER use this to choose a signer for an action that pins an immutable
 * on-chain identity. Use findEmbeddedWallet and refuse when it is null.
 */
export function findDisplayWallet(
  linkedWallets: readonly PrivyLinkedWallet[],
  chainType: PrivyChainType
): PrivyLinkedWallet | null {
  return (
    findEmbeddedWallet(linkedWallets, chainType) ??
    linkedWallets.find((w) => w.chainType === chainType) ??
    null
  );
}
