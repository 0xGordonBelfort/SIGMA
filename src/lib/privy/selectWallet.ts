import type { PrivyLinkedWallet } from "@/lib/privy/PrivyAppProvider";
import type { PrivyChainType } from "@/lib/wallets/chains";

/**
 * Privy's embedded (custodied) wallet client types. Both are Privy-held;
 * "privy-v2" is the newer one. Anything else — "metamask", "rainbow",
 * "coinbase_wallet" — is an EXTERNAL wallet the user connected.
 */
const EMBEDDED_CLIENT_TYPES = new Set(["privy", "privy-v2"]);

/** What tells the wallet a person was given from the ones their models were. */
export interface Made {
  address: string;
  chainType: PrivyChainType;
  /** Privy holds it. False for one of their own apps (Phantom, MetaMask). */
  embedded: boolean;
  /** They brought its key along. */
  imported: boolean;
  /** Privy's number for it among theirs of its kind, from 0. */
  index: number | null;
  /** When it was made. */
  since: number | null;
}

/**
 * Without the wallets that were made for somebody's models.
 *
 * Everybody is given one embedded wallet of each kind when they sign up. A model
 * they connect to Max gets one more (src/lib/max/agent): "each connected model
 * gets its own isolated wallet ... The model never touches the user's primary
 * wallet" (founder, 2026-12-30). To Privy it is one more wallet of that person, so
 * every list they answer with has it, and whoever takes "their Solana wallet" out
 * of such a list could take a model's: deposits would go there, and trades would
 * be paid from it. So no list leaves Privy's two doors (PrivySdkHost in the
 * browser, server.ts on the server) without having been through here.
 *
 * The person's own is the first that was made: the lowest number, the oldest where
 * the numbers say nothing, the first in the list where nothing does. So there is
 * always exactly one of a kind that has any. What they brought themselves is
 * theirs too.
 */
export function ownWallets<W extends Made>(wallets: readonly W[]): W[] {
  const made = (w: Made) => w.embedded && !w.imported;
  const first = new Map<PrivyChainType, W>();
  for (const w of wallets) {
    if (!made(w)) continue;
    const than = first.get(w.chainType);
    if (!than || earlier(w, than)) first.set(w.chainType, w);
  }
  return wallets.filter((w) => !made(w) || first.get(w.chainType) === w);
}
const earlier = (a: Made, b: Made): boolean =>
  (a.index ?? 0) !== (b.index ?? 0) ? (a.index ?? 0) < (b.index ?? 0) : (a.since ?? Infinity) < (b.since ?? Infinity);

/** One wallet out of a hook of Privy's, with what their record of the person
 *  (`user.linkedAccounts`) says of it. That record can be older than the wallets
 *  are, so what the hook says itself counts too. The Solana one gives an address
 *  and nothing else: `privys` is whether its wallet calls itself Privy's. */
export function madeAs(
  wallet: { address: string; chainType: PrivyChainType; walletClientType?: string; imported?: boolean; walletIndex?: number | null },
  accounts: readonly Record<string, unknown>[] | undefined,
  privys = false
): Made {
  const same = wallet.chainType === "ethereum" ? (at: string) => at.toLowerCase() === wallet.address.toLowerCase() : (at: string) => at === wallet.address;
  const on = accounts?.find((a) => a.type === "wallet" && typeof a.address === "string" && same(a.address));
  const since = on?.firstVerifiedAt instanceof Date ? on.firstVerifiedAt.getTime() : typeof on?.firstVerifiedAt === "number" ? on.firstVerifiedAt : NaN;
  return {
    address: wallet.address,
    chainType: wallet.chainType,
    embedded: privys || EMBEDDED_CLIENT_TYPES.has(wallet.walletClientType ?? String(on?.walletClientType ?? "")),
    imported: wallet.imported === true || on?.imported === true,
    index: typeof on?.walletIndex === "number" ? on.walletIndex : (wallet.walletIndex ?? null),
    since: Number.isNaN(since) ? null : since,
  };
}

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
