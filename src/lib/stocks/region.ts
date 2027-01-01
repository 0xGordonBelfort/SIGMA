// Tokenized stocks: who may buy from where. PURE: no I/O, no clock. Made after the
// perps one (src/features/perps/eligibility.ts): the same two request headers, the
// same reading of them.
//
// The server asks it where a stock is priced to be bought and where one is sold;
// the phone's button only says beforehand what the server would answer. Looking at
// a stock, its chart or its pools is never refused.

import { readGeo } from "@/features/perps/eligibility";

/** The switch, NEXT_PUBLIC_SIGMA_STOCKS_REGION_GATE: "geo" (or "on") asks the list
 *  below. Anything else, nothing at all included, leaves buying open to everybody. */
export type StocksRegionGate = "off" | "geo";

export function parseStocksRegionGate(v: string | undefined): StocksRegionGate {
  return ["geo", "on", "1", "true"].includes((v ?? "").trim().toLowerCase()) ? "geo" : "off";
}

// Written out in full: the browser's copy has the value put in by name.
export const STOCKS_REGION_GATE = parseStocksRegionGate(process.env.NEXT_PUBLIC_SIGMA_STOCKS_REGION_GATE);

/** All the button says, and all the server answers with. */
export const STOCKS_NOT_HERE = "Stocks can't be bought where you are.";

// ── THE PLACES ───────────────────────────────────────────────────────────────
// An issuer's own list, not legal advice: what Backed Assets, who issue the xStocks,
// publish as "Restricted Countries" (assets.backed.fi/legal-documentation/
// restricted-countries), as it read on 2027-01-01. One list for every stock. Change
// it here and only here.
//
// It names countries; these are their ISO 3166-1 codes, as x-vercel-ip-country says
// them. Two places need more than one code:
//   • the United States: its territories have country codes of their own, and the
//     rule the issuer goes by (Regulation S) counts them in;
//   • the occupied regions of Ukraine: whole regions, as for perps, because an
//     address does not say which part of one somebody is in.
export const STOCKS_GEO_FENCE = {
  countries: [
    "US", "PR", "GU", "VI", "AS", "MP", "UM", // the United States and its territories
    "IR", "KP", "SY", // sanctions, as the issuer puts it
    // where the issuer serves nobody
    "AF", "BY", "CF", "CD", "CU", "ET", "HT", "IQ", "LB", "LY", "ML", "MZ",
    "MM", "NI", "NG", "PH", "RU", "SO", "SS", "SD", "VE", "YE", "ZW",
    "GB", // the notice at the site's door: not available to clients in the UK
  ],
  regions: ["UA-43", "UA-40", "UA-14", "UA-09"],
} as const;

export type StocksRegionReason = "gate-off" | "selling" | "region-ok" | "region-blocked" | "unknown-region";

export interface StocksRegion {
  allowed: boolean;
  reason: StocksRegionReason;
}

/** The whole decision, in order:
 *   1. the switch is off          → allowed, as it always was
 *   2. selling what one holds     → allowed, from anywhere
 *   3. no country header: production → refused; development → allowed
 *   4. the place is on the list   → refused
 *   5. otherwise                  → allowed */
export function decideStocksRegion(input: {
  side: "buy" | "sell";
  country: string | null | undefined;
  region: string | null | undefined;
  gate: StocksRegionGate;
  production: boolean;
}): StocksRegion {
  if (input.gate === "off") return { allowed: true, reason: "gate-off" };
  if (input.side === "sell") return { allowed: true, reason: "selling" };
  const { country, region } = readGeo(input.country, input.region);
  if (country === null) return input.production ? { allowed: false, reason: "unknown-region" } : { allowed: true, reason: "region-ok" };
  const fenced =
    (STOCKS_GEO_FENCE.countries as readonly string[]).includes(country) ||
    (region !== null && (STOCKS_GEO_FENCE.regions as readonly string[]).includes(`${country}-${region}`));
  return fenced ? { allowed: false, reason: "region-blocked" } : { allowed: true, reason: "region-ok" };
}

/** The same for a request as it came in. */
export function stocksRegionOf(headers: { get(name: string): string | null }, side: "buy" | "sell"): StocksRegion {
  return decideStocksRegion({
    side,
    country: headers.get("x-vercel-ip-country"),
    region: headers.get("x-vercel-ip-country-region"),
    gate: STOCKS_REGION_GATE,
    production: process.env.NODE_ENV === "production",
  });
}
