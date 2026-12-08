// Self-check for the short memory in front of the server's fallback reads
// (venueFallbackCache.ts), on a clock of its own.
//   npx tsx src/features/perps/venueFallbackCache.check.ts
import { FALLBACK_BUSY, fallbackCache } from "./venueFallbackCache";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const thrown = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : String(e))
  );

async function main() {
  let now = 0;
  let reads = 0;
  const make = (over: Partial<Parameters<typeof fallbackCache>[0]> = {}) =>
    fallbackCache<string>({ ttlMs: 10_000, staleMs: 120_000, perMinute: 3, maxKeys: 2, now: () => now, ...over });
  const answer = (v: string) => async () => {
    reads += 1;
    return v;
  };
  const fail = (why: string) => async (): Promise<string> => {
    reads += 1;
    throw new Error(why);
  };

  // Fresh answers are handed out again.
  {
    now = 0;
    reads = 0;
    const c = make();
    eq("the first ask reads", await c.get("a", answer("a1")), "a1");
    now = 9_999;
    eq("an ask inside the fresh time is handed the same answer", await c.get("a", answer("a2")), "a1");
    eq("without a read", reads, 1);
    now = 10_000;
    eq("once it is no longer fresh, the next ask reads", await c.get("a", answer("a2")), "a2");
    eq("one more read", reads, 2);
  }

  // Requests that arrive together share one read.
  {
    now = 0;
    reads = 0;
    const c = make();
    let release: (v: string) => void = () => {};
    const slow = () =>
      new Promise<string>((res) => {
        reads += 1;
        release = res;
      });
    const first = c.get("a", slow);
    const second = c.get("a", answer("never"));
    const other = c.get("b", answer("b1"));
    release("a1");
    eq("two asks for the same thing at once get one answer", [await first, await second], ["a1", "a1"]);
    eq("and another thing is read on its own", await other, "b1");
    eq("two reads in all", reads, 2);
  }

  // No more than so many reads start in a minute.
  {
    now = 0;
    reads = 0;
    const c = make({ maxKeys: 10 });
    await c.get("a", answer("a1"));
    await c.get("b", answer("b1"));
    await c.get("c", answer("c1"));
    eq("past the minute's allowance a new thing is refused", await thrown(c.get("d", answer("d1"))), FALLBACK_BUSY);
    eq("and nothing was read for it", reads, 3);
    now = 30_000;
    eq("a thing with an answer that is a little old is handed that answer instead", await c.get("a", answer("a2")), "a1");
    eq("still without a read", reads, 3);
    now = 60_000;
    eq("a minute after the first reads, reads may start again", await c.get("d", answer("d1")), "d1");
    eq("four reads in all", reads, 4);
  }
  {
    now = 0;
    const c = make({ perMinute: 1, staleMs: 20_000 });
    await c.get("a", answer("a1"));
    now = 25_000;
    eq("an answer that is too old is not handed out when no read may start", await thrown(c.get("a", answer("a2"))), FALLBACK_BUSY);
  }

  // A read that fails.
  {
    now = 0;
    const c = make({ perMinute: 10 });
    eq("a failed read with nothing kept fails as it failed", await thrown(c.get("a", fail("HL_INFO_429"))), "HL_INFO_429");
    eq("and is not remembered: the next ask reads", await c.get("a", answer("a1")), "a1");
    now = 15_000;
    eq("a failed read with a recent answer hands that out", await c.get("a", fail("HL_INFO_500")), "a1");
    now = 200_000;
    eq("with only an old one, it fails as it failed", await thrown(c.get("a", fail("HL_INFO_500"))), "HL_INFO_500");
  }

  // Only so many answers are kept.
  {
    now = 0;
    reads = 0;
    const c = make({ perMinute: 10 });
    await c.get("a", answer("a1"));
    now = 1;
    await c.get("b", answer("b1"));
    now = 2;
    await c.get("c", answer("c1"));
    eq("with room for two, three answers leave two", c.size(), 2);
    eq("the newest two are still fresh", [await c.get("b", answer("b2")), await c.get("c", answer("c2"))], ["b1", "c1"]);
    eq("and the oldest is read again", await c.get("a", answer("a2")), "a2");
  }
  {
    now = 0;
    const c = make({ perMinute: 10 });
    await c.get("a", answer("a1"));
    now = 1;
    await c.get("b", answer("b1"));
    now = 11_000;
    await c.get("a", answer("a2"));
    now = 11_001;
    await c.get("c", answer("c1"));
    eq("an answer that was made again counts as new: the other one goes", [await c.get("a", answer("a3")), c.size()], ["a2", 2]);
  }

  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
