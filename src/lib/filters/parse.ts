// Sigma Filters — bound parsing (docs/sigma-filters-design-2026-11-04.md §3.8).
//
// A bound is stored as the RAW TEXT the trader typed ("1.5m", "500k", "30%"),
// never as a number, so a preset, an export and a share link round-trip
// exactly what was typed. These helpers turn that text into a number at the
// moment a filter runs. Isomorphic and import-free: the predicate, the store,
// the modal and (Stage 2) the board routes all read the same parse.

/** Parse "1.5m" / "500k" / "2b" / "1000" / "$1,000,000" → number (null if
 *  blank/invalid).
 *
 *  Lifted UNCHANGED from DexScreener.tsx's private parseAbbrev (doc §3.8:
 *  "Unchanged") so a bound saved before Sigma Filters means exactly what it
 *  meant then. No sign: a negative bound is not a number here. */
export function parseAbbrev(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/[$,\s]/g, "");
  if (!t) return null;
  const m = t.match(/^(\d*\.?\d+)([kmb])?$/);
  if (!m) return null;
  let v = parseFloat(m[1]);
  if (m[2] === "k") v *= 1e3;
  else if (m[2] === "m") v *= 1e6;
  else if (m[2] === "b") v *= 1e9;
  return Number.isFinite(v) ? v : null;
}

/** A percent bound: "30", "30%", "12.5 %". The `%` adornment sits outside the
 *  input, but a pasted "30%" must still read as 30, not as invalid. */
export function parsePct(s: string): number | null {
  return parseAbbrev(s.replace(/%/g, ""));
}

/** The Age row's unit select (Axiom shows s / m / h / d on each side). */
export type AgeUnit = "s" | "m" | "h" | "d";
export const AGE_UNITS: readonly AgeUnit[] = ["s", "m", "h", "d"];
export const AGE_UNIT_SECONDS: Record<AgeUnit, number> = {
  s: 1,
  m: 60,
  h: 3_600,
  d: 86_400,
};

/** An age bound in seconds, from its magnitude and its own unit. */
export function ageToSeconds(value: number, unit: AgeUnit): number {
  return value * AGE_UNIT_SECONDS[unit];
}

/** The unit a range field is entered in (fields.ts FieldDef.unit). */
export type BoundUnit = "$" | "%" | "age" | null;

/** Parse one bound for a field of the given unit. For "age" the result is the
 *  magnitude in the row's OWN unit select; the caller converts with
 *  ageToSeconds, because min and max carry separate units. */
export function parseBound(raw: string, unit: BoundUnit): number | null {
  return unit === "%" ? parsePct(raw) : parseAbbrev(raw);
}
