// The perps market a shared link opens: /launchpad?tab=perps&perp=SOL. (That
// page's `market` is a thesis market's.) On a phone it is the market's own page
// over the list; on a desktop, the market the page stands on.

export const perpLink = (coin: string): string => `/launchpad?tab=perps&perp=${encodeURIComponent(coin)}`;

/** The market the address names, taken once: the address goes back to the
 *  page's own, so a reload opens on what the reader was last looking at. */
export function takeLinkedPerp(): string | null {
  const url = new URL(window.location.href);
  const coin = url.searchParams.get("perp");
  if (coin === null) return null;
  url.searchParams.delete("perp");
  // null, never history.state: the router adds its own state to it.
  window.history.replaceState(null, "", url);
  return coin;
}
