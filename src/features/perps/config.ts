// Sigma Perps — configuration. Venue: Hyperliquid.
//
// Everything here is a build-time env check, same convention as
// src/lib/demoMode.ts. With NEXT_PUBLIC_SIGMA_PERPS unset the Perps tab keeps
// its "coming soon" placeholder and none of this module is rendered.

export const SIGMA_PERPS = process.env.NEXT_PUBLIC_SIGMA_PERPS === "1";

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

/** Mainnet's PUBLIC info endpoint, for READ-ONLY market figures (the strip's
 *  oracle, 24h volume, open interest and funding). Nothing that signs, sends
 *  or could place an order may use this: execution stays on HL_ENDPOINTS,
 *  and the mainnet refusal above is unchanged. */
export const HL_MAINNET_INFO_URL = "https://api.hyperliquid.xyz/info";

/** Region switch. DEFAULT BLOCKED: trading stays off for everyone until the
 *  region list is decided. Viewing markets is not gated. "open" turns the
 *  switch on for all regions; the per-country list is a production item. */
export const PERPS_TRADING_REGION: "blocked" | "open" =
  process.env.NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE === "open" ? "open" : "blocked";

/** SECOND FLAG, off by default: lets the order ticket send orders to
 *  Hyperliquid TESTNET through the server-held agent key. Needs SIGMA_PERPS,
 *  the region gate set to "open", and a development build as well — see
 *  server/testnet.ts `executionBlockedReason`. Automation stays dry-run
 *  whatever this is set to. */
export const PERPS_TESTNET_EXECUTION =
  process.env.NEXT_PUBLIC_SIGMA_PERPS_TESTNET_EXECUTION === "1";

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
