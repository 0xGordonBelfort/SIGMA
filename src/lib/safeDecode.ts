/** decodeURIComponent that never throws. Next hands a route param to the
 *  handler already decoded, so a segment carrying a literal "%" ("%E0" in
 *  the wild) would throw URIError straight out of the route. The raw string
 *  is the answer then — it simply matches nothing (review 2026-10-23). */
export function safeDecodeURIComponent(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
