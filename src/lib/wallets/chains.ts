// Chain registry — the single vocabulary for "which chain" across the app.
//
// WHY CAIP-2 AND NOT A BARE ENUM
// ------------------------------
// Wallet rows are keyed by a CAIP-2 chain id ("solana:5eyk…", "eip155:8453")
// rather than a Prisma enum, so adding a chain is a data change instead of a
// schema migration. That matters here specifically because the same EVM address
// is a legitimate, separate row on Base AND on BNB — uniqueness has to be
// (caip2, address), and the caip2 half has to be a real value, not a label.
//
// WHY chainType IS SEPARATE FROM caip2
// ------------------------------------
// Privy reports `chainType: 'ethereum' | 'solana'` per wallet (see the `Wallet`
// interface in @privy-io/react-auth's types). One Privy EVM wallet address maps
// to N of our EVM chains. So chainType is what Privy gives us; caip2 is what we
// store. Never conflate them.

/** The chains Sigma trades on. `solana` is the home chain and the funding base. */
export const SIGMA_CHAINS = [
  "solana",
  "base",
  "bsc",
  "robinhood",
  "ethereum",
  "hyperevm",
] as const;
export type SigmaChain = (typeof SIGMA_CHAINS)[number];

/** Privy's own per-wallet chain discriminator. */
export type PrivyChainType = "ethereum" | "solana";

type ChainMeta = {
  readonly caip2: string;
  /** Matches the Prisma `WalletChainType` enum. */
  readonly chainType: "SOLANA" | "EVM";
  /** Privy's `chainType` for wallets that live on this chain. */
  readonly privyChainType: PrivyChainType;
  /** EVM chain id; null on Solana. */
  readonly evmChainId: number | null;
  readonly label: string;
  /** The gas token's ticker. See EVM_NATIVE_TOKENS below for why this matters. */
  readonly nativeSymbol: string;
  /** Tx-explorer prefix; append the hash. Lives here so no surface has to
   *  keep its own map — CrossChainPositions used to fall back to the
   *  ROBINHOOD explorer for any chain it did not recognise. */
  readonly explorerTxUrl: string;
  /**
   * ⚠️ THE MONEY GATE. false = the chain is real for balances, prices and
   * explorer links, but deposits/withdrawals/bridging must NOT be offered.
   *
   * It exists because the withdraw picker and the buy dropdown are
   * REGISTRY-DRIVEN: they enumerate SIGMA_CHAINS, so merely adding a chain
   * opens a money path with no further edit. A chain whose rails are not
   * proven end-to-end must ship with this false, and be flipped one at a
   * time only after its deposit watcher and paymaster are verified.
   */
  readonly moneyEnabled: boolean;
  /**
   * ⚠️ THE DEPOSIT GATE — A DIFFERENT SWITCH FROM moneyEnabled, ON PURPOSE.
   *
   * true  = the deposit watcher scans this chain, so stablecoin arriving in a
   *         user's wallet here becomes ledger balance.
   * false = NOTHING credits it. The funds sit in the user's own wallet,
   *         invisible to the USD balance, and enabling the chain later does
   *         not pick them up: the watcher cold-starts EVM_COLD_START_LOOKBACK
   *         = 1,000 blocks back, which is ~16 minutes on HyperEVM.
   *
   * hyperevm is moneyEnabled AND deposit-unwatched at the same time, and that
   * combination is deliberate (founder 2026-08-28): its quoter, router and
   * WHYPE are proven on chain, so balances, quotes, swaps, cross-chain buys
   * and withdrawals are real — but its public RPC caps filtered getLogs at
   * 1,000 blocks, so a deposit watcher that fell behind could never catch up.
   *
   * This flag exists because that distinction was previously enforced ONLY by
   * an env var with a default, read by a different process (see
   * DEPOSIT_WATCHED_CHAINS below and scripts/usdc-deposit-watcher.ts). Any
   * route whose correctness depends on the proceeds being credited must read
   * this, not moneyEnabled.
   */
  readonly depositsWatched: boolean;
};

// ⚠︎ UNVERIFIED: the Solana mainnet genesis hash below is transcribed, not
// derived. A wrong value fails SILENTLY — rows land under a caip2 nothing else
// queries and every resolver returns null. Settle it with:
//   solana genesis-hash --url mainnet-beta
// (CAIP-2 truncates the genesis hash to 32 chars.)
export const SOLANA_MAINNET_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

/**
 * ── WHICH ROBINHOOD NETWORK THE `robinhood` SLUG POINTS AT ──
 *
 * One slug, two networks, chosen ONCE at load by NEXT_PUBLIC_ROBINHOOD_NETWORK
 * (founder, 2026-10-17): "testnet" for local and beta so the whole Robinhood
 * create path can be exercised against the live testnet contracts; anything
 * else — unset, "mainnet", a typo — is MAINNET. The variable is NEXT_PUBLIC_
 * because the browser builds the same chain object (Privy's supported chains,
 * the EVM launch hook), so both sides must read the one answer.
 *
 * Every consumer derives from this entry — robinhoodChain (viem), Privy's
 * chain list, EVM_LAUNCHPAD_CHAIN_ID, the withdrawals route, the gas policy,
 * the explorer links — so flipping the env flips all of them together and
 * nothing holds a second copy of the chain id.
 *
 * ⚠️ THE TESTNET IS NOT A MONEY CHAIN. Its ETH is worthless, so on the testnet
 * both money gates are OFF: no deposit watcher credits test ETH as USD, no
 * withdrawal or bridge is offered. The create path does not go through the
 * ledger (the user's own wallet pays the curve), so it stays open.
 *
 * Verified against the nodes themselves on 2026-10-16/17 (eth_chainId):
 *   mainnet  https://rpc.mainnet.chain.robinhood.com  -> 0x1237 == 4663
 *   testnet  https://rpc.testnet.chain.robinhood.com  -> 0xb626 == 46630
 *            (the same at …/rpc)
 */
export type RobinhoodNetwork = "mainnet" | "testnet";
export const ROBINHOOD_NETWORK: RobinhoodNetwork =
  process.env.NEXT_PUBLIC_ROBINHOOD_NETWORK === "testnet" ? "testnet" : "mainnet";
export const ROBINHOOD_IS_TESTNET = ROBINHOOD_NETWORK === "testnet";
const ROBINHOOD_NETWORKS = {
  mainnet: {
    caip2: "eip155:4663",
    evmChainId: 4663,
    label: "Robinhood Chain",
    explorerTxUrl: "https://explorer.mainnet.chain.robinhood.com/tx/",
    moneyEnabled: true,
    depositsWatched: true,
  },
  testnet: {
    caip2: "eip155:46630",
    evmChainId: 46630,
    label: "Robinhood Chain Testnet",
    explorerTxUrl: "https://explorer.testnet.chain.robinhood.com/tx/",
    moneyEnabled: false,
    depositsWatched: false,
  },
} as const satisfies Record<RobinhoodNetwork, Pick<ChainMeta, "caip2" | "evmChainId" | "label" | "explorerTxUrl" | "moneyEnabled" | "depositsWatched">>;

/**
 * ── WHICH ETHEREUM NETWORK THE `ethereum` SLUG POINTS AT ──
 *
 * The Robinhood switch above, mirrored for Ethereum (2026-11-10, the EVM NFT
 * mint): NEXT_PUBLIC_ETHEREUM_NETWORK=sepolia points the slug at Sepolia
 * (11155111) so a Vercel Preview can prove the Ethereum create/mint path with
 * a Privy browser wallet and worthless ETH. Anything else — unset, "mainnet",
 * a typo — is MAINNET, exactly the entry this replaced, so production is
 * untouched unless someone sets the variable.
 *
 * ⚠️ SEPOLIA IS NOT A MONEY CHAIN. Both money gates are OFF on it, as on the
 * Robinhood testnet: no deposit watcher credits Sepolia USDC, no withdrawal or
 * bridge is offered. NFT create/mint is the user's own wallet paying the
 * contract, which never touches the ledger.
 *
 * ⚠️ WALLET ROWS ARE KEYED BY caip2. On a Sepolia-pointed deployment
 * `caip2For("ethereum")` is eip155:11155111, which no provisioned Wallet row
 * carries — so per-chain wallet lookups for "ethereum" find nothing there.
 * Code that needs "the user's EVM address" regardless of network must look
 * the address up by chainType EVM (the EOA is the same on every EVM chain),
 * which is what the NFT routes do (src/lib/evm/nft/evmNftServer.ts).
 */
export type EthereumNetwork = "mainnet" | "sepolia";
export const ETHEREUM_NETWORK: EthereumNetwork =
  process.env.NEXT_PUBLIC_ETHEREUM_NETWORK === "sepolia" ? "sepolia" : "mainnet";
export const ETHEREUM_IS_TESTNET = ETHEREUM_NETWORK === "sepolia";
const ETHEREUM_NETWORKS = {
  // The values the `ethereum` entry carried before this switch existed,
  // verbatim — see the probes recorded on the entry below.
  mainnet: {
    caip2: "eip155:1",
    evmChainId: 1,
    label: "Ethereum",
    explorerTxUrl: "https://etherscan.io/tx/",
    moneyEnabled: true,
    depositsWatched: true,
  },
  sepolia: {
    caip2: "eip155:11155111",
    evmChainId: 11155111,
    label: "Ethereum Sepolia",
    explorerTxUrl: "https://sepolia.etherscan.io/tx/",
    moneyEnabled: false,
    depositsWatched: false,
  },
} as const satisfies Record<EthereumNetwork, Pick<ChainMeta, "caip2" | "evmChainId" | "label" | "explorerTxUrl" | "moneyEnabled" | "depositsWatched">>;

export const CHAINS: Readonly<Record<SigmaChain, ChainMeta>> = {
  solana: {
    caip2: SOLANA_MAINNET_CAIP2,
    chainType: "SOLANA",
    privyChainType: "solana",
    evmChainId: null,
    label: "Solana",
    nativeSymbol: "SOL",
    explorerTxUrl: "https://explorer.solana.com/tx/",
    moneyEnabled: true,
    depositsWatched: true,
  },
  base: {
    caip2: "eip155:8453",
    chainType: "EVM",
    privyChainType: "ethereum",
    evmChainId: 8453,
    label: "Base",
    nativeSymbol: "ETH",
    explorerTxUrl: "https://basescan.org/tx/",
    moneyEnabled: true,
    depositsWatched: true,
  },
  bsc: {
    caip2: "eip155:56",
    chainType: "EVM",
    privyChainType: "ethereum",
    evmChainId: 56,
    label: "BNB Chain",
    nativeSymbol: "BNB",
    explorerTxUrl: "https://bscscan.com/tx/",
    moneyEnabled: true,
    depositsWatched: true,
  },
  // Robinhood Chain — Arbitrum Orbit L2, mainnet since 2026-07-01.
  // VERIFIED against the chain itself, not a docs page:
  //   curl -s -X POST https://rpc.mainnet.chain.robinhood.com \
  //     -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
  //   -> 0x1237 == 4663
  // Gas is ETH, not a native token. Withdrawals to L1 carry Arbitrum's 7-day
  // fraud-proof challenge period — see the note in src/lib/ledger/assets.ts,
  // because that has real consequences for a "unified spendable balance".
  // The network-specific half (caip2, id, label, explorer, the two money
  // gates) comes from ROBINHOOD_NETWORKS above — mainnet unless
  // NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet. See that block.
  robinhood: {
    chainType: "EVM",
    privyChainType: "ethereum",
    nativeSymbol: "ETH",
    ...ROBINHOOD_NETWORKS[ROBINHOOD_NETWORK],
  },
  // Ethereum mainnet. VERIFIED against the chain, not a docs page:
  //   eth_chainId -> 0x1 == 1
  //   filtered eth_getLogs over an OLD range -> 1391 logs in 240ms
  // (the second probe is the one that matters; see evmRpc.ts's header for
  // the two outages caused by skipping it).
  //
  // The network-specific half (caip2, id, label, explorer, the two money
  // gates) comes from ETHEREUM_NETWORKS above — mainnet unless
  // NEXT_PUBLIC_ETHEREUM_NETWORK=sepolia. The money-gate notes below are
  // about MAINNET; Sepolia carries both gates false.
  ethereum: {
    chainType: "EVM",
    privyChainType: "ethereum",
    nativeSymbol: "ETH",
    ...ETHEREUM_NETWORKS[ETHEREUM_NETWORK],
    // ✅ ENABLED 2026-08-28 (founder: "make it executable now — we'll plug in
    // paid RPCs later"). verify:money-ready reported GO on everything it can
    // test: chainId 1, archive getLogs 4,750 logs, USDC 6dp Circle-canonical,
    // 1 ETH = 2487 USDC across 4 readable quoter tiers.
    // ⚠️ Running on the PUBLIC eth.drpc.org fallback until ETHEREUM_RPC_URL is
    // set. That endpoint class is what cost Base 14.6h of uncredited deposits
    // when its cursor fell behind — `npm run verify:money-ready -- ethereum`
    // and the lag column in status.sh are the early warning.
    //   moneyEnabled: true   (mainnet; set in ETHEREUM_NETWORKS)
    // In DEPOSIT_CHAINS since 2026-08-28: the archive probe PASSED (4,750 logs
    // at -50,000 blocks), which is exactly why this is true and 999 is not.
    //   depositsWatched: true (mainnet; set in ETHEREUM_NETWORKS)
  },
  // ⚠️ THE SLUG IS "hyperevm", NOT "hyperliquid", AND THAT IS DELIBERATE.
  //
  // Relay serves TWO Hyperliquid chains (GET https://api.relay.link/chains,
  // read live 2026-08-28):
  //     id 999   name "hyperevm"     vmType evm     currency HYPE  18dp
  //     id 1337  name "hyperliquid"  vmType hypevm  currency USDC   8dp
  // The chain Relay literally NAMES "hyperliquid" is HyperCore's perps
  // venue — a different chain with a different asset and different
  // decimals. Naming our slug "hyperliquid" invites someone to key
  // RELAY_CHAIN_ID off it and route real funds to 1337, and nothing in
  // this repo would catch it: RelayProvider.supports() tests key PRESENCE,
  // there is no Relay assertChainIds(), and settlement never compares the
  // rail's echoed destination against the intent's buyCaip2.
  //
  // The founder-facing label stays "Hyperliquid"; only the key differs.
  // It also makes DexScreener's vocabulary agree for free — its slug is
  // "hyperevm" too ("hyperliquid" returns nothing there).
  //
  // VERIFIED against the chain: eth_chainId -> 0x3e7 == 999; filtered
  // eth_getLogs over an old range -> 690 logs.
  hyperevm: {
    caip2: "eip155:999",
    chainType: "EVM",
    privyChainType: "ethereum",
    evmChainId: 999,
    label: "Hyperliquid",
    // Gas is HYPE, not ETH. This is a label, never a price key — HYPE's USD
    // price comes from WRAPPED_NATIVE via priceEvmToken.
    nativeSymbol: "HYPE",
    explorerTxUrl: "https://hyperevmscan.io/tx/",
    // ✅ ENABLED 2026-08-28 (founder). Quoter, router and WHYPE are all
    // PROVEN on-chain, so balances, USD pricing, quotes and swaps are real.
    // ⚠️ DELIBERATELY NOT IN DEPOSIT_CHAINS — see the note there. The public
    // RPC caps filtered getLogs at 1,000 blocks and blocks are 0.98s, i.e.
    // ~16 minutes of history; a deposit watcher on it cannot catch up after
    // any interruption, and that failure is unrecoverable rather than noisy.
    moneyEnabled: true,
    // ⛔ THE ONE FALSE IN THIS FILE, AND THE REASON THIS FIELD EXISTS.
    // Nothing credits stablecoin that lands on 999: the deposit watcher does
    // not scan it (see the note above and scripts/usdc-deposit-watcher.ts),
    // and it is the ONLY writer of deposit credits. So a same-chain sell here
    // would turn a visible token into dollars the ledger never learns about,
    // which /api/positions/sell now refuses. Flip this to true in the SAME
    // change that adds "hyperevm" to DEPOSIT_CHAINS — never separately.
    depositsWatched: false,
  },
} as const;

// ── THE NATIVE TOKEN IS NOT AN ERC20, AND IT IS NOT A ZERO BALANCE ──
// Intent rails denote "the chain's own coin" with a sentinel address, and a
// real FILLED row in this database carries 0x0000…0000 on Base — the ETH
// bought to pay gas. Calling balanceOf() on that sentinel does not revert
// cleanly; it returns empty calldata ("0x"), which viem raises as a decode
// failure. Any caller that treats a failed read as "no balance" therefore
// erases a genuine holding, and any caller that reports it as an error tells
// the user their money is unreadable when it is sitting right there.
//
// Both sentinels are accepted because the two conventions coexist in the wild
// and the cost of missing one is silently mis-reporting somebody's funds.
export const EVM_NATIVE_TOKENS: readonly string[] = [
  "0x0000000000000000000000000000000000000000",
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
];

export function isNativeEvmToken(address: string): boolean {
  return EVM_NATIVE_TOKENS.includes(address.toLowerCase());
}

/** Every EVM chain we provision an address on. */
// ⚠️ PLAIN ARRAY — the compiler will NOT tell you if a chain is missing
// here. Omitting one means chainsForPrivyChainType() never provisions a
// wallet for it, resolveWallet returns null, and the quote route 409s with
// NO_DESTINATION_WALLET. Derived from SIGMA_CHAINS so it cannot drift.
export const EVM_CHAINS: readonly SigmaChain[] = SIGMA_CHAINS.filter(
  (c) => CHAINS[c].chainType === "EVM"
);

/** Chains whose money rails are proven end-to-end. See ChainMeta.moneyEnabled. */
export const MONEY_CHAINS: readonly SigmaChain[] = SIGMA_CHAINS.filter(
  (c) => CHAINS[c].moneyEnabled
);

/**
 * Chains the deposit watcher scans. See ChainMeta.depositsWatched.
 *
 * NOT the same set as MONEY_CHAINS, and the difference IS the point: hyperevm
 * is in MONEY_CHAINS and not in this one. Joined with "," this is the deposit
 * watcher's DEPOSIT_CHAINS DEFAULT, so the process that credits and the routes
 * that depend on crediting start from one list; an env override that disagrees
 * is warned about at watcher boot rather than silently accepted.
 */
export const DEPOSIT_WATCHED_CHAINS: readonly SigmaChain[] = SIGMA_CHAINS.filter(
  (c) => CHAINS[c].depositsWatched
);

export function caip2For(chain: SigmaChain): string {
  return CHAINS[chain].caip2;
}

// Explicit return annotation rather than `as const` — a const assertion cannot
// be applied to a conditional expression (TS1355), and without the annotation
// the inferred type widens to `string`, which defeats the point.
export function chainTypeFor(chain: SigmaChain): "SOLANA" | "EVM" {
  return CHAINS[chain].chainType;
}

/** Reverse lookup. Returns null for a caip2 we do not support. */
export function chainForCaip2(caip2: string): SigmaChain | null {
  const hit = SIGMA_CHAINS.find((c) => CHAINS[c].caip2 === caip2);
  return hit ?? null;
}

/** The Sigma chains a given Privy wallet can serve. One EVM wallet serves both. */
export function chainsForPrivyChainType(t: PrivyChainType): SigmaChain[] {
  return t === "solana" ? ["solana"] : [...EVM_CHAINS];
}

/* ──────────────────────────── address handling ─────────────────────────── */

// Reuses the repo's existing validators (src/lib/wallets.ts) rather than
// re-deriving them, so there is exactly one definition of "valid Solana
// address" in the codebase.
import { isValidEthereum, isValidSolana } from "@/lib/wallets";

/**
 * Canonical storage form.
 *
 * EVM addresses are stored LOWERCASE. This is load-bearing, not cosmetic: the
 * unique index on (caip2, address) is case-sensitive in Postgres, so storing a
 * checksummed `0xAbC…` for the same wallet a lowercase row already holds would
 * insert a DUPLICATE rather than conflict. Solana base58 is case-SIGNIFICANT
 * and must never be folded.
 *
 * EIP-55 casing WOULD be a display concern, except there is no display layer
 * doing it: this comment used to say "see `displayEvmAddress`", and no such
 * function exists in any commit. There is no EIP-55 checksumming anywhere in
 * src — zero calls to getAddress/toChecksumAddress/checksumAddress — so EVM
 * addresses render in the lowercase form stored here. That is a cosmetic gap,
 * not a correctness one (lowercase is a valid address everywhere we send it),
 * and it is left alone rather than fixed here because adding checksummed
 * display changes what every address in the UI looks like.
 */
export function canonicalAddress(chain: SigmaChain, address: string): string {
  const trimmed = address.trim();
  return chainTypeFor(chain) === "EVM" ? trimmed.toLowerCase() : trimmed;
}

/** Format check only — not an on-chain or curve check. */
export function isValidAddressFor(chain: SigmaChain, address: string): boolean {
  return chainTypeFor(chain) === "EVM"
    ? isValidEthereum(address)
    : isValidSolana(address);
}
