// The perps engine's and the deposit sheet's sentences, as a phone says them. The desktop's
// name the network the orders go to and what is switched on; a phone names neither (founder,
// 2026-12-27: "No preview data badges nothing. Market ready"), nor the venue, as nowhere.

export function phoneWords(text: string): string {
  if (/switched off|region gate|network is allowed|in development only/i.test(text)) return "Perps trading isn't available right now.";
  if (/^card payments\b/i.test(text)) return "Card payments aren't available right now.";
  return text
    .replace(/\bHyperliquid\s+testnet\b|\bthe test network\b/gi, "the network")
    .replace(/\btest (dollars|gas|funds)\b/gi, "$1")
    .replace(/\bHyperliquid\b/gi, "the venue");
}
