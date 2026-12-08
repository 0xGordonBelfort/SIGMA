// Self-check for a tester's own account reads when this browser cannot read
// the venue (accountFallback.ts): the venue first, then this app's server,
// an answer taken only when it is for the account asked about, and the venue
// read's own error thrown when both fail. `fetch` and the clock are
// replaced, a `window` is put in place for the time of the check, and
// nothing is sent anywhere.
//   npx tsx src/features/perps/hl/accountFallback.check.ts
import { resetReadReportsForCheck } from "../readReport";
import { accountStateWithFallback, openOrdersWithFallback } from "./accountFallback";
import { asksSigmaFirst, resetSigmaFirstForCheck } from "./client";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const thrown = (run: () => Promise<unknown>) =>
  run().then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : String(e))
  );

const ME = "0xAbCdEf0123456789abcdef0123456789ABCDEF01";
const SOMEONE = "0x1111111111111111111111111111111111111111";
const state = { marginSummary: { accountValue: "413.55", totalRawUsd: "413.55" }, crossMarginSummary: { totalRawUsd: "413.55" }, assetPositions: [], withdrawable: "413.55", time: 1 };
const orders = [{ coin: "BTC", oid: 7, side: "B", limitPx: "40000", sz: "0.001" }];

// ── A page whose server the check answers for ──────────────────────────────
type Answer = { status?: number; body?: unknown; fail?: string };
const page = {
  sigma: {} as Answer,
  /** Every request made to this app, in order. */
  asked: [] as string[],
  reports: [] as Record<string, unknown>[],
  /** How many times the browser's own read of the venue was made. */
  direct: 0,
};
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("/api/perps/read-failure")) {
    page.reports.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  }
  page.asked.push(url);
  if (page.sigma.fail) throw new TypeError(page.sigma.fail);
  return new Response(JSON.stringify(page.sigma.body ?? {}), { status: page.sigma.status ?? 200 });
}) as typeof fetch;

/** The browser's own read: answers, or fails as Safari's does. */
const venue = <T,>(answer: T | Error) => () => {
  page.direct += 1;
  return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
};
const loadFailed = () => new TypeError("Load failed");

const realNow = Date.now;
let clock = 1_800_000_000_000;
Date.now = () => clock;
const reset = () => {
  page.asked = [];
  page.reports = [];
  page.direct = 0;
  resetSigmaFirstForCheck();
  resetReadReportsForCheck();
  clock += 600_000;
};
/** The reporter is not awaited by the read: let it run. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

async function main() {
  (globalThis as { window?: unknown }).window = { innerWidth: 1440, innerHeight: 820 };

  // The venue answers: this app's server is not asked.
  reset();
  page.sigma = { status: 500 };
  eq("with the venue answering, the state is the venue's", await accountStateWithFallback(ME, venue(state)), state);
  eq("and so are the open orders", await openOrdersWithFallback(ME, venue(orders)), orders);
  await settle();
  eq("the server is not asked and nothing is reported", [page.asked, page.reports.length], [[], 0]);

  // The venue is out of reach: the server's answer for THIS account is taken.
  reset();
  page.sigma = { body: { user: ME.toLowerCase(), state } };
  eq("with the venue out of reach, the state is the server's", await accountStateWithFallback(ME, venue<typeof state>(loadFailed())), state);
  await settle();
  eq("asked once, for the state, with no address in the request", page.asked, ["/api/perps/account?what=state"]);
  eq("reported as recovered, and with nothing of the account in it", page.reports, [
    { what: "account", market: null, kind: "network", status: null, raw: "TypeError: Load failed", recovered: true, via: "ok", vw: 1440, vh: 820 },
  ]);
  eq("from then on the server is asked first", asksSigmaFirst("testnet"), true);
  page.asked = [];
  page.direct = 0;
  page.sigma = { body: { user: ME, orders } };
  clock += 5_000;
  eq("the open orders, a moment later, come from the server without the venue being tried", [await openOrdersWithFallback(ME, venue<typeof orders>(loadFailed())), page.asked, page.direct], [
    orders,
    ["/api/perps/account?what=orders"],
    0,
  ]);

  // An answer for another account is never taken.
  reset();
  page.sigma = { body: { user: SOMEONE, state } };
  eq("the server answering for another address is a failed read", await thrown(() => accountStateWithFallback(ME, venue<typeof state>(loadFailed()))), "Load failed");
  await settle();
  eq("reported as not recovered, saying why", page.reports.map((r) => [r.what, r.recovered, r.via]), [["account", false, "SIGMA_FALLBACK_OWNER"]]);
  reset();
  page.sigma = { body: { state } };
  eq("and so is an answer that does not say whose it is", await thrown(() => accountStateWithFallback(ME, venue<typeof state>(loadFailed()))), "Load failed");

  // What is not an account is not taken either.
  const notAnAccount: [string, unknown][] = [
    ["no state", { user: ME }],
    ["a state with no balance in it", { user: ME, state: { marginSummary: {}, assetPositions: [] } }],
    ["a sign-in answer", { error: "signed-out" }],
  ];
  for (const [name, body] of notAnAccount) {
    reset();
    page.sigma = { body };
    eq(`${name} from the server is a failed read, and the venue's error is the one thrown`, await thrown(() => accountStateWithFallback(ME, venue<typeof state>(loadFailed()))), "Load failed");
  }
  reset();
  page.sigma = { body: { user: ME, orders: { not: "a list" } } };
  eq("open orders that are not a list likewise", await thrown(() => openOrdersWithFallback(ME, venue<typeof orders>(loadFailed()))), "Load failed");

  // The server refusing (signed out, no wallet, its own cap) leaves the
  // venue's error standing.
  for (const status of [401, 404, 503]) {
    reset();
    page.sigma = { status, body: { error: "x" } };
    eq(`the server answering ${status} is a failed read`, await thrown(() => accountStateWithFallback(ME, venue<typeof state>(loadFailed()))), "Load failed");
    await settle();
    eq(`reported with the server's ${status}`, page.reports.map((r) => [r.recovered, r.via]), [[false, `SIGMA_FALLBACK_${status}`]]);
  }

  // An error whose own words carry the account's address does not put it in
  // the report.
  reset();
  page.sigma = { status: 503 };
  await thrown(() => accountStateWithFallback(ME, venue<typeof state>(new Error(`request failed for {"type":"clearinghouseState","user":"${ME}"}`))));
  await settle();
  eq("the address is taken out of what is reported", [String(page.reports[0]?.raw).includes(ME), String(page.reports[0]?.raw).includes("0x[address]")], [false, true]);

  // On the server there is no one to fall back to.
  reset();
  delete (globalThis as { window?: unknown }).window;
  page.sigma = { body: { user: ME, state } };
  eq("outside a browser the read is the venue's alone", [await thrown(() => accountStateWithFallback(ME, venue<typeof state>(loadFailed()))), page.asked], ["Load failed", []]);

  Date.now = realNow;
  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
