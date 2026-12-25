// Sigma Perps — configuration. Venue: Hyperliquid.
//
// Everything here is a build-time env check, same convention as
// src/lib/demoMode.ts. With NEXT_PUBLIC_SIGMA_PERPS unset the Perps tab keeps
// its "coming soon" placeholder and none of this module is rendered.
import { parseRegionGate, type PerpsRegionGate } from "./eligibility";

export const SIGMA_PERPS = process.env.NEXT_PUBLIC_SIGMA_PERPS === "1";

/** The phone's Perps (features/perps/phone): wherever Perps is switched on, and
 *  in any development build, where its practice run is walked without it. */
export const PERPS_ON_PHONE = SIGMA_PERPS || process.env.NODE_ENV === "development";

export type PerpsNetwork = "testnet" | "mainnet";

/** What the environment asked for. Defaults to testnet. */
export const PERPS_NETWORK_REQUESTED: PerpsNetwork =
  process.env.NEXT_PUBLIC_SIGMA_PERPS_NETWORK === "mainnet" ? "mainnet" : "testnet";

/** MAINNET IS REFUSED IN THIS PASS — in code, not by leaving it unconfigured.
 *  Asking for mainnet still yields testnet endpoints, and the tab says so.
 *  Lifting this is a deliberate edit made on the founder's go-ahead. */
export const PERPS_NETWORK: PerpsNetwork = "testnet";
export const PERPS_MAINNET_REFUSED = PERPS_NETWORK_REQUESTED === "mainnet";

export const HL_ENDPOINTS = {
  http: "https://api.hyperliquid-testnet.xyz",
  ws: "wss://api.hyperliquid-testnet.xyz/ws",
} as const;

/** The venue's TEST-network faucet: mock dollars credited straight to the
 *  perps account. Testnets only — shown in the admin Beta Whitelist tab only
 *  (testers cannot use it: see below). Per the venue's docs it
 *  serves only addresses that have deposited on MAINNET with the same
 *  address, so a fresh Sigma wallet is refused there. Null off the test
 *  network. */
export const PERPS_TESTNET_FAUCET_URL: string | null =
  PERPS_NETWORK === "testnet" ? "https://app.hyperliquid-testnet.xyz/drip" : null;

/** Circle's faucet: test dollars on Arbitrum Sepolia for any address, which
 *  the perps Deposit (hl/deposit.ts) then moves in. The testers' "Get test
 *  funds" link in the funding sheet (test network only) and the admin tab. */
export const CIRCLE_TESTNET_FAUCET_URL = "https://faucet.circle.com/";

/** Mainnet's PUBLIC info endpoint, for READ-ONLY market figures (the strip's
 *  oracle, 24h volume, open interest and funding; the market list's whole
 *  universe; candles and the book for markets the test network does not
 *  list). Nothing that signs, sends
 *  or could place an order may use this: execution stays on HL_ENDPOINTS,
 *  and the mainnet refusal above is unchanged. */
export const HL_MAINNET_INFO_URL = "https://api.hyperliquid.xyz/info";

/** Mainnet's PUBLIC market-data socket, under the same rule: read-only
 *  subscriptions (candles, book, trades, quotes) for the markets the test
 *  network does not list (hl/readNetwork.ts), so they still chart. It never
 *  carries a signature, a wallet or an order. */
export const HL_MAINNET_WS_URL = "wss://api.hyperliquid.xyz/ws";

/** Region switch. DEFAULT BLOCKED (any unknown value too). Viewing markets is
 *  never gated.
 *   "geo"  — the runtime fence plus the Beta Whitelist, decided per request by
 *            GET /api/perps/eligibility (eligibility.ts holds the list);
 *   "open" — no fence in DEVELOPMENT only; a production build treats it as
 *            "geo", so the fence is never silently skipped there. */
export const PERPS_TRADING_REGION: PerpsRegionGate = parseRegionGate(
  process.env.NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE
);

/** SECOND FLAG, off by default: lets the order ticket send orders to
 *  Hyperliquid TESTNET. Needs SIGMA_PERPS and the region gate not "blocked".
 *  Two paths sit behind it:
 *   - each signed-in tester trades their OWN account, signed in their own
 *     browser by an agent key that never leaves it (useTesterPerps.ts,
 *     perTesterBlockedReason below) — production builds included;
 *   - the shared server-held test wallet (server/testnet.ts), which also
 *     needs a development build (`executionBlockedReason`) and is used only
 *     when no tester is signed in.
 *  Automation stays dry-run whatever this is set to. */
export const PERPS_TESTNET_EXECUTION =
  process.env.NEXT_PUBLIC_SIGMA_PERPS_TESTNET_EXECUTION === "1";

/** Why a tester's own trading is unavailable, or null when every build-time
 *  switch is on. The same switches as the shared path minus its
 *  development-build refusal: the tester path signs in the tester's browser,
 *  on the test network only (hl/testnetClients.ts asserts it on every client).
 *  With the gate on "geo" (or "open"), null here is not a yes: useTesterPerps
 *  also asks /api/perps/eligibility (the fence and the Beta Whitelist) before
 *  Enable and before every send. */
export function perTesterBlockedReason(): string | null {
  if (!SIGMA_PERPS) return "Perps is switched off.";
  if (PERPS_NETWORK !== "testnet") return "Only the test network is allowed.";
  if (!PERPS_TESTNET_EXECUTION) return "Testnet execution is switched off.";
  if (PERPS_TRADING_REGION === "blocked") return "Trading is blocked by the region gate.";
  return null;
}

// ── Per-tester signing ───────────────────────────────────────────────────────
/** The two chain ids the tester's approvals may be signed under. */
export const PERPS_SIGNATURE_CHAINS = {
  /** Base — already one of Privy's configured chains. The current choice. */
  base: "0x2105",
  /** Arbitrum Sepolia — the one scripts/perps-testnet-setup.mjs has used. */
  arbitrumSepolia: "0x66eee",
} as const;
/** The chain id the tester's embedded wallet signs approveAgent and
 *  approveBuilderFee under (the EIP-712 domain chainId and the action's
 *  signatureChainId). ONE constant; the signing bridge (hl/approvals.ts)
 *  refuses any other. The test network ACCEPTS 0x2105: a withdraw3 signed
 *  under it was taken live on 2026-11-22 (scripts/perps-withdraw-e2e.ts, the
 *  throwaway account; ledger hash 0x642ce68e…). The withdraw signs under the
 *  same constant. IF PRIVY REFUSES TO SIGN UNDER BASE, switch this one
 *  line to PERPS_SIGNATURE_CHAINS.arbitrumSepolia — nothing else changes. */
export const PERPS_SIGNATURE_CHAIN_ID = PERPS_SIGNATURE_CHAINS.base;
/** How long a tester's agent stays approved. The venue allows up to 180 days. */
export const PERPS_AGENT_TTL_DAYS = 30;
/** Fixed agent slot names. The venue allows three named agents per account,
 *  so a fourth device (or a cleared browser) takes over the oldest or expired
 *  slot instead of failing. A slot's ADDRESS is new every time. */
export const PERPS_AGENT_SLOTS = ["sigma-1", "sigma-2", "sigma-3"] as const;

// ── Builder code ─────────────────────────────────────────────────────────────
// Hyperliquid caps builder fees at 0.1% on perps (docs: Trading → Builder
// codes, checked 2026-11-18). `f` on an order is in TENTHS of a basis point.
export const HL_PERPS_BUILDER_FEE_CAP_TENTHS_BP = 100; // 0.1%

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** The fee Sigma charges per order, in tenths of a bp. 50 = 5 bp. Config, not
 *  a constant, so it can be repriced without a code change. */
export const BUILDER_FEE_TENTHS_BP = Math.min(
  num(process.env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_FEE_TENTHS_BP, 50),
  HL_PERPS_BUILDER_FEE_CAP_TENTHS_BP
);

/** The ceiling the user is asked to approve once, in tenths of a bp. Set at or
 *  above the charged fee so the fee can move without a new signature.
 *  50 = "0.05%". */
export const BUILDER_MAX_APPROVED_TENTHS_BP = Math.min(
  Math.max(
    num(process.env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_MAX_TENTHS_BP, 50),
    BUILDER_FEE_TENTHS_BP
  ),
  HL_PERPS_BUILDER_FEE_CAP_TENTHS_BP
);

/** Builder wallet. Unset until the founder supplies one; always lowercased
 *  because Hyperliquid signs over the lowercase form. */
export const BUILDER_ADDRESS =
  process.env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS?.toLowerCase() || null;

export const tenthsBpToPercent = (t: number) => `${(t / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}%`;
