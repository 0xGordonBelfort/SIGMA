// Sigma Perps — who may trade from where. PURE: no I/O, no env reads, no
// clock. The server route (/api/perps/eligibility) feeds it the session, the
// whitelist lookup and Vercel's geo headers; the client reads the answer.
// Reading the page and market data is never fenced — only Enable and sends.

/** The region switch, NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE:
 *   "blocked" — nobody trades (the default, and any unknown value);
 *   "geo"     — the fence below, with the Beta Whitelist on top;
 *   "open"    — no fence, DEVELOPMENT ONLY: a production build treats it as
 *               "geo", so the fence is never silently skipped there. */
export type PerpsRegionGate = "blocked" | "open" | "geo";

export function parseRegionGate(v: string | undefined): PerpsRegionGate {
  return v === "open" || v === "geo" ? v : "blocked";
}

// ── THE FENCE ────────────────────────────────────────────────────────────────
// THE FOUNDER'S DECISION (2026-11-22), NOT LEGAL ADVICE: the fence follows
// Hyperliquid's Terms as-is, with no list change. §1.6 ("Restricted Persons")
// names US and Ontario outright; the rest is §1.6(b), the sanctions clause, as
// read here (comprehensively sanctioned countries and the occupied Ukrainian
// regions). Change it here and only here.
//
// Matching uses Vercel's request headers:
//   x-vercel-ip-country         ISO 3166-1 alpha-2 ("US", "CA", "UA")
//   x-vercel-ip-country-region  the REGION PART of the ISO 3166-2 first-level
//                               subdivision, up to 3 characters ("ON", "43")
// so CA-ON arrives as country "CA" + region "ON", and Crimea as "UA" + "43".
// Ukrainian subdivisions are numeric ISO 3166-2 codes:
//   UA-43 Avtonomna Respublika Krym (Crimea)   UA-40 Sevastopol
//   UA-14 Donetska oblast (Donetsk)            UA-09 Luhanska oblast (Luhansk)
// (the whole oblast: the geo data cannot tell the occupied part apart).
// Some geo-IP sources tag Crimean addresses as RU; RU is blocked as a whole, so
// those are fenced either way. A one-digit region ("9") is padded to "09".
export const PERPS_GEO_FENCE = {
  countries: ["US", "IR", "KP", "CU", "SY", "RU", "BY"],
  regions: ["CA-ON", "UA-43", "UA-40", "UA-14", "UA-09"],
} as const;

export type EligibilityReason =
  | "whitelisted"
  | "region-ok"
  | "region-blocked"
  | "unknown-region"
  | "signed-out";

export interface Eligibility {
  allowed: boolean;
  reason: EligibilityReason;
  /** ISO country as Vercel reported it, or null when there was none. */
  country: string | null;
}

/** Placeholder / reserved country values some geo-IP sources and proxies emit
 *  when they do not know (Cloudflare "XX", MaxMind "A1"/"A2"/"O1", Tor "T1",
 *  ISO user-assigned "ZZ"). They are treated as unknown, never as a country. */
const PLACEHOLDER_COUNTRIES: ReadonlySet<string> = new Set(["XX", "ZZ", "A1", "A2", "O1", "T1", "EU", "AP"]);

/** Normalises the two header values. Empty, the placeholders above and
 *  anything that is not 2 letters counts as unknown. */
export function readGeo(country: string | null | undefined, region: string | null | undefined) {
  const c = (country ?? "").trim().toUpperCase();
  let r = (region ?? "").trim().toUpperCase();
  if (/^\d$/.test(r)) r = `0${r}`;
  return {
    country: /^[A-Z]{2}$/.test(c) && !PLACEHOLDER_COUNTRIES.has(c) ? c : null,
    region: /^[A-Z0-9]{1,3}$/.test(r) ? r : null,
  };
}

export function isFenced(country: string, region: string | null): boolean {
  if ((PERPS_GEO_FENCE.countries as readonly string[]).includes(country)) return true;
  return region != null && (PERPS_GEO_FENCE.regions as readonly string[]).includes(`${country}-${region}`);
}

/** The whole decision, in order:
 *   1. no session                 → signed-out
 *   2. gate "blocked"             → region-blocked (whitelisted or not)
 *   3. on the Beta Whitelist      → whitelisted, from anywhere
 *   4. gate "open" in development → region-ok (no fence)
 *   5. country (or country-region) fenced → region-blocked
 *   6. no country header: production → unknown-region; development → region-ok
 *   7. otherwise                  → region-ok */
export function decideEligibility(input: {
  signedIn: boolean;
  whitelisted: boolean;
  country: string | null;
  region: string | null;
  gate: PerpsRegionGate;
  production: boolean;
}): Eligibility {
  const { country, region } = readGeo(input.country, input.region);
  const out = (allowed: boolean, reason: EligibilityReason): Eligibility => ({ allowed, reason, country });
  if (!input.signedIn) return out(false, "signed-out");
  if (input.gate === "blocked") return out(false, "region-blocked");
  if (input.whitelisted) return out(true, "whitelisted");
  const gate = input.gate === "open" && input.production ? "geo" : input.gate;
  if (gate === "open") return out(true, "region-ok");
  if (country == null) return input.production ? out(false, "unknown-region") : out(true, "region-ok");
  if (isFenced(country, region)) return out(false, "region-blocked");
  return out(true, "region-ok");
}

/** A pasted Sigma handle → the form to match User.username against
 *  (case-insensitively): trimmed, one leading "@" dropped. Not an X handle. */
export function normalizeSigmaHandle(raw: string): string {
  return raw.trim().replace(/^@/, "").trim();
}
