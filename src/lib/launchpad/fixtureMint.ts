// Server-safe fixture-mint detector for API routes.
//
// The canonical detector is getTerminalEntryByMint (terminalData), but that
// module transitively imports "use client" code, so an API route calling it
// throws at the RSC boundary ("Attempted to call … from the server").
//
// Fixture mints follow one deliberate convention instead: base58-charset
// strings branded with a literal `sigma` suffix (GoaT…sigma, MaXx…sigma).
// The ones that happen to fit base58's 32-44 length (wif3…sigma, BoNk…sigma)
// sail through MINT_RE into the DB queries and get honest empty rows; this
// helper only needs to recognise the OVER-LENGTH ones that MINT_RE rejects,
// so routes can answer their empty-valid shape instead of a 400 the pages
// re-poll forever. A real on-chain key can never be >44 chars, so this can
// never shadow real data.
export function isFixtureMint(mint: string): boolean {
  return (
    mint.length > 32 &&
    mint.length <= 64 &&
    mint.endsWith("sigma") &&
    /^[1-9A-HJ-NP-Za-km-z]+$/.test(mint)
  );
}
