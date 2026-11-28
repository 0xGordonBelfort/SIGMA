// Which network a market's READ-ONLY data (candles, book, live price) comes
// from. Execution never reads this: orders go to the test network only
// (exec.ts), and a market the test network does not list is refused there.
//
// The market list is mainnet's whole universe (every venue, the stock and
// commodity markets included). A market the test network also lists keeps
// its test-network chart and book, as before, so the chart shows the prices
// orders actually fill at. Any other market (a builder venue's "xyz:NVDA",
// or a main-venue coin the test network does not carry) is drawn from
// mainnet's public feed instead, since the test network has nothing true to
// show for it.
let testnetCoins: ReadonlySet<string> | null = null;

/** Called with the test network's market list on every successful read. */
export function noteTestnetCoins(coins: Iterable<string>) {
  testnetCoins = new Set(coins);
}

/** True when the test network does not list `coin`, so its read-only data
 *  comes from mainnet. A builder-venue coin ("dex:NAME") always does: the
 *  test network's builder venues are not the ones in the list, and execution
 *  does not trade them. Before the test network's list has arrived, a
 *  main-venue coin reads the test network, as it always did. */
export function readsFromMainnet(coin: string): boolean {
  if (coin.includes(":")) return true;
  return testnetCoins !== null && !testnetCoins.has(coin);
}

/** True when an order for `coin` can be sent on the test network: it is a
 *  main-venue coin the test network lists. False while that list is unknown. */
export function tradableOnTestnet(coin: string): boolean {
  return !coin.includes(":") && testnetCoins !== null && testnetCoins.has(coin);
}

/** For checks only. */
export function resetTestnetCoinsForCheck() {
  testnetCoins = null;
}
