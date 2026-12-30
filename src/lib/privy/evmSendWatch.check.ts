// npx tsx src/lib/privy/evmSendWatch.check.ts
// The watch against a model of Privy's own send, as read from react-auth's source:
// what fires, and what the promise ends as. First without its screen, which is how
// the app runs, then with it, state for state.
import { readFileSync } from "node:fs";
import { createEvmSendWatch, type EvmSendReport } from "./evmSendWatch";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, got: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what} — ${JSON.stringify(got)}`);
};

type Step = { hash: string } | { lost: string } | "receipt failed" | "retry" | { prepare: string };
const REJECTED = "The user rejected the request";

void (async () => {
  const watch = createEvmSendWatch();

  /** SendTransactionScreen: `hash`, `submitError` and `prepareError` are its
   *  three pieces of state; Retry clears the error and never the hash. */
  const screen = (steps: Step[]) => () =>
    new Promise<{ hash: string }>((resolve, reject) => {
      let hash: string | null = null;
      let submitError: Error | null = null;
      let prepareError: Error | null = null;
      for (const s of steps) {
        if (s === "retry") submitError = null;
        else if (s === "receipt failed") submitError = new Error("Transaction failed");
        else if ("prepare" in s) prepareError = new Error(s.prepare);
        else if ("hash" in s) {
          watch.events.onSuccess({ hash: s.hash });
          hash = s.hash;
        } else {
          watch.events.onError();
          submitError = new Error(s.lost);
        }
      }
      if (hash) {
        watch.events.onSuccess({ hash });
        resolve({ hash });
      } else {
        watch.events.onError();
        reject(submitError ?? prepareError ?? new Error(REJECTED));
      }
    });
  const run = async (steps: Step[]) => {
    const report: EvmSendReport = {};
    let end = "";
    try {
      end = (await watch.follow(report, screen(steps))).hash;
    } catch (e) {
      end = (e as Error).message;
    }
    return { ...report, end };
  };
  const is = (what: string, got: object, want: object) => check(what, JSON.stringify(got) === JSON.stringify(want), got);

  /** Without a screen: `fire` is what its events say, in order, and then how it ends. */
  const quietly = async (fire: ("error" | { hash: string })[], ends: { hash: string } | Error) => {
    const report: EvmSendReport = {};
    try {
      const { hash } = await watch.follow(report, async () => {
        for (const f of fire) {
          if (f === "error") watch.events.onError();
          else watch.events.onSuccess(f);
        }
        if (ends instanceof Error) throw ends;
        return ends;
      });
      return { ...report, end: hash };
    } catch (e) {
      return { ...report, end: (e as Error).message };
    }
  };
  is("no screen, refused before it was tried: nothing was sent", await quietly(["error"], new Error("insufficient funds")), { failed: 0, end: "insufficient funds" });
  is("no screen, tried, and no answer: it may have gone out", await quietly(["error", "error"], new Error("fetch failed")), { failed: 1, end: "fetch failed" });
  is("no screen, sent: the one hash is the whole story", await quietly([{ hash: "0xA" }, { hash: "0xA" }], { hash: "0xA" }), { end: "0xA" });
  is("no screen, and given up before it said anything: nobody knows", await quietly([], new Error("The wallet timed out while it was sending.")), { end: "The wallet timed out while it was sending." });

  is("closed without confirming: nothing was signed", await run([]), { failed: 0, end: REJECTED });
  is("it could not be prepared, and was closed: nothing was signed", await run([{ prepare: "insufficient funds" }]), { failed: 0, end: "insufficient funds" });
  is("confirmed once and the answer was lost", await run([{ lost: "fetch failed" }]), { failed: 1, end: "fetch failed" });
  is("THE HOLE: lost, Retry, closed. Privy says the person refused", await run([{ lost: "fetch failed" }, "retry"]), { failed: 1, end: REJECTED });
  is("lost, Retry, lost again", await run([{ lost: "fetch failed" }, "retry", { lost: "nonce too low" }]), { failed: 2, end: "nonce too low" });
  is("sent: one hash, and it is the whole story", await run([{ hash: "0xA" }]), { end: "0xA" });
  is("sent after a try that failed: the hash still stands alone", await run([{ lost: "429" }, "retry", { hash: "0xA" }]), { end: "0xA" });
  is("sent, its receipt failed, sent again: two went out", await run([{ hash: "0xA" }, "receipt failed", "retry", { hash: "0xB" }]), { another: true, end: "0xB" });
  is("sent, then a second try whose answer was lost: maybe two", await run([{ hash: "0xA" }, "receipt failed", "retry", { lost: "fetch failed" }]), { another: true, end: "0xA" });
  is("sent, its receipt failed, and it was closed there", await run([{ hash: "0xA" }, "receipt failed"]), { end: "0xA" });

  const quiet: EvmSendReport = {};
  await watch.follow(quiet, () => Promise.reject(new Error("no SDK"))).catch(() => {});
  is("no event at all is not taken for \"never confirmed\"", quiet, {});
  is("a caller that passes no report sees no change", { hash: await watch.follow(undefined, async () => "0xC") }, { hash: "0xC" });

  // Another send's events can only raise a count, never lower it.
  const report: EvmSendReport = {};
  await watch.follow(report, async () => {
    watch.events.onError();
    watch.events.onError();
    throw new Error(REJECTED);
  }).catch(() => {});
  is("events of another send make it more careful", report, { failed: 1 });
  watch.events.onError();
  is("a finished watch hears nothing more", report, { failed: 1 });

  const version = (JSON.parse(readFileSync("node_modules/@privy-io/react-auth/package.json", "utf8")) as { version: string }).version;
  check("react-auth is the version this was read from (3.25.0). If not: read its send again first, and its SendTransactionScreen", version === "3.25.0", version);

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
