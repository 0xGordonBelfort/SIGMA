// Self-check for the perps watchlist's stored list (perpsWatchlist.ts): what
// a stored value becomes, and what saving and taking off a pair do. Pure.
//   npx tsx src/features/perps/perpsWatchlist.check.ts
import { PERPS_WATCHLIST_KEY, PERPS_WATCHLIST_MAX, parseStoredWatchlist, withWatched } from "./perpsWatchlist";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

eq("its own key", PERPS_WATCHLIST_KEY, "sigma:perps:watchlist:v1");
eq("nothing stored: no pairs, and none to start with", [parseStoredWatchlist(null), parseStoredWatchlist(undefined), parseStoredWatchlist("")], [[], [], []]);
eq("not JSON, not a list: no pairs", [parseStoredWatchlist("{nope"), parseStoredWatchlist('{"BTC":true}'), parseStoredWatchlist('"BTC"')], [[], [], []]);
eq("the saved pairs, in the order they were saved", parseStoredWatchlist('["ETH","BTC","xyz:NVDA"]'), ["ETH", "BTC", "xyz:NVDA"]);
eq("repeats and values that are not market ids are dropped", parseStoredWatchlist(JSON.stringify(["BTC", 7, "", "BTC", " ETH", null, "SOL", "x".repeat(41)])), ["BTC", "SOL"]);
const many = Array.from({ length: PERPS_WATCHLIST_MAX + 5 }, (_, i) => `C${i}`);
eq("no more than the cap, the newest kept", [parseStoredWatchlist(JSON.stringify(many)).length, parseStoredWatchlist(JSON.stringify(many))[0]], [PERPS_WATCHLIST_MAX, "C5"]);

const one = withWatched([], "BTC", true);
eq("saving a pair puts it last", [one, withWatched(one, "ETH", true)], [["BTC"], ["BTC", "ETH"]]);
eq("taking it off", withWatched(["BTC", "ETH", "SOL"], "ETH", false), ["BTC", "SOL"]);
eq("saving a saved pair, or taking off one that is not there, hands the same list back", [withWatched(one, "BTC", true) === one, withWatched(one, "ETH", false) === one], [true, true]);
eq("what is not a market id changes nothing", [withWatched(one, "", true) === one, withWatched(one, " BTC", true) === one], [true, true]);
const full = many.slice(0, PERPS_WATCHLIST_MAX);
const over = withWatched(full, "NEW", true);
eq("over the cap the oldest goes", [over.length, over[0], over[over.length - 1]], [PERPS_WATCHLIST_MAX, "C1", "NEW"]);
eq("the list it was given is left as it was", [full.length, full[0]], [PERPS_WATCHLIST_MAX, "C0"]);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
