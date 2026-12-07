// Self-check for the stand-down after the venue refuses a read for rate
// (readBudget.ts). The arithmetic is pure; the two functions that keep the
// page's own state are run on a clock handed in.
//   npx tsx src/features/perps/hl/readBudget.check.ts
import {
  COOL_FORGET_MS,
  COOL_STEPS_MS,
  NOT_COOLING,
  afterRefusal,
  coolingLeft,
  isRateLimited,
  noteRateLimited,
  notingRateLimits,
  rateLimitedMs,
} from "./readBudget";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

async function main() {
  // The stand-down's length.
  const first = afterRefusal(NOT_COOLING, 1_000);
  eq("the first refusal stands down for the first step", first, { until: 1_000 + COOL_STEPS_MS[0], step: 0 });
  eq("a refusal that lands during it changes nothing", afterRefusal(first, 3_000), first);
  eq("nor does one at its last millisecond", afterRefusal(first, first.until - 1), first);
  const second = afterRefusal(first, first.until);
  eq("a refusal once it is over takes the next step", second, { until: first.until + COOL_STEPS_MS[1], step: 1 });
  let c = NOT_COOLING;
  let now = 0;
  const lengths: number[] = [];
  for (let i = 0; i < 8; i++) {
    c = afterRefusal(c, now);
    lengths.push(c.until - now);
    now = c.until + 1;
  }
  eq("each one in a row is longer, up to a minute, and stays there", lengths, [5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000]);
  eq("the steps only ever grow", COOL_STEPS_MS.every((ms, i) => i === 0 || ms > COOL_STEPS_MS[i - 1]), true);
  eq(
    "a refusal long after the last stand-down ended starts from the first step",
    afterRefusal(c, c.until + COOL_FORGET_MS + 1),
    { until: c.until + COOL_FORGET_MS + 1 + COOL_STEPS_MS[0], step: 0 }
  );
  eq("one that comes just inside that time does not", afterRefusal(second, second.until + COOL_FORGET_MS).step, 2);
  eq("what is left of a stand-down", [coolingLeft(first, 1_000), coolingLeft(first, 4_000), coolingLeft(first, first.until), coolingLeft(first, first.until + 9)], [5_000, 2_000, 0, 0]);
  eq("nothing is left of none", coolingLeft(NOT_COOLING, 123), 0);

  // Which errors say "refused for rate".
  const sdk = (status: number, text: string) => Object.assign(new Error(`${status} ${text}`), { response: { status } });
  eq("this app's own read of the test network", isRateLimited(new Error("HL_INFO_429")), true);
  eq("and of mainnet", isRateLimited(new Error("HL_MAINNET_INFO_429")), true);
  eq("the venue SDK's error, by its response", isRateLimited(sdk(429, "Too Many Requests")), true);
  eq("or by its message alone", isRateLimited(new Error("429 Too Many Requests")), true);
  eq("another status is not one", [isRateLimited(new Error("HL_INFO_500")), isRateLimited(sdk(500, "Internal Server Error")), isRateLimited(new Error("HL_INFO_4290"))], [false, false, false]);
  eq("a number that only starts with 429 is not one", isRateLimited(new Error("4290 of something")), false);
  eq("a timeout, a dropped connection and a wrong shape are not", [isRateLimited(new Error("HL_INFO_TIMEOUT")), isRateLimited(new TypeError("Failed to fetch")), isRateLimited(new Error("HL_CANDLES_SHAPE"))], [false, false, false]);
  eq("nor is anything that is not an error", [isRateLimited(null), isRateLimited(undefined), isRateLimited("429"), isRateLimited(429)], [false, false, false, false]);

  // The page's own state, one stand-down per network.
  eq("no stand-down before any refusal", [rateLimitedMs("testnet", 50_000), rateLimitedMs("mainnet", 50_000)], [0, 0]);
  noteRateLimited("testnet", 50_000);
  eq("a refusal on the test network holds its polls", rateLimitedMs("testnet", 51_000), 4_000);
  eq("and not mainnet's", rateLimitedMs("mainnet", 51_000), 0);
  noteRateLimited("testnet", 52_000);
  eq("a second refusal inside the stand-down does not lengthen it", rateLimitedMs("testnet", 52_000), 3_000);
  noteRateLimited("testnet", 55_000);
  eq("one after it does", rateLimitedMs("testnet", 55_000), 10_000);
  eq("and it runs out", rateLimitedMs("testnet", 65_000), 0);

  // The wrapper round the venue SDK's client.
  const limited = sdk(429, "Too Many Requests");
  const broken = new Error("boom");
  const client = {
    tag: "client",
    plain: 5,
    sync: () => 7,
    async ok(a: number, b: number) {
      return a + b;
    },
    async who() {
      return this.tag;
    },
    async limited(): Promise<number> {
      throw limited;
    },
    async broken(): Promise<number> {
      throw broken;
    },
  };
  const noted = notingRateLimits(client, "mainnet");
  eq("a value that is not a function passes through", [noted.plain, noted.tag], [5, "client"]);
  eq("so does a call that returns no promise", noted.sync(), 7);
  eq("an answer reaches the caller unchanged, arguments and all", await noted.ok(2, 3), 5);
  eq("a method still sees its own object", await noted.who(), "client");
  eq("a failure that is not a refusal is passed on as it was", await noted.broken().catch((e: unknown) => e === broken), true);
  eq("and holds nothing", rateLimitedMs("mainnet"), 0);
  eq("a refusal is passed on as it was too", await noted.limited().catch((e: unknown) => e === limited), true);
  const held = rateLimitedMs("mainnet");
  eq("and mainnet's polls now stand down", held > 0 && held <= COOL_STEPS_MS[0], true);

  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
