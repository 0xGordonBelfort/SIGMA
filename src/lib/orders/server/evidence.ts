// Spot orders: proof of a fill. The one `FillEvidence` the service is handed
// (server/runtime.ts). It sends each question to the reader for the order's
// kind of asset and holds every answer to three promises.
//
//   a Sigma launch on Solana      evidenceSolana.ts   the transaction, from
//                                                     the app's own cluster
//   a Sigma launch on Robinhood   evidenceEvm.ts      the receipt and its logs
//   a registry stock              evidenceStock.ts    the buy's own record on
//                                                     the rail
// What makes a trade an order's fill is in evidenceMatch.ts, which is pure and
// carries its own self-check.
//
// `check` judges a trade the browser NAMED. `discover` looks for one nobody
// named, so it is held tighter in two ways: to the time the slide went on (from
// `forSearch` to the order's `notAfter`), and by the service's own word on
// whose a trade is (`accept`), which each reader asks of every trade that
// proves until one is taken.
//
// ── THE THREE PROMISES ──
// 1. NOTHING THROWS. The service is written on that (ports.ts). A reader
//    that fails, for any reason, is "could not be read": never "not this
//    order's fill" and never "no such trade", because either of those lets
//    an order go.
// 2. AN ANSWER COMES IN BOUNDED TIME. Proof is looked for inside a request
//    and inside the watcher's minute, where one slow node would otherwise
//    hold up every other order being watched. A reader that has not answered
//    in its time is "could not be read" too; its work is left to finish by
//    itself and its late answer is dropped. That is safe because no reader
//    writes anything of an order's. (What the one for a stock has the rail
//    settle, the rail settles under its own guards: stockRail.ts.)
// 3. A SOURCE THAT JUST RAN OUT OF TIME IS LEFT ALONE FOR A MOMENT. One look
//    of the watcher asks about every slide in flight, one after another. If
//    a node has stopped answering, each of those would wait out the whole
//    time in turn; after the first, the rest are told "could not be read"
//    at once until the pause is over. (For a stock the source is this
//    database. What is asked of the rail before it is read has a pause of its
//    own: stockRail.ts.)
//
// An asset with no reader here is "could not be read" as well: there is no
// proof to find, and nothing may be concluded from that.

import "server-only";
import type { EvidenceOrder, EvidenceResult, FillEvidence } from "../ports";
import { checkRobinhoodLaunch, discoverRobinhoodLaunch } from "./evidenceEvm";
import { SOURCE_UNREAD, forSearch, type AcceptTrade } from "./evidenceMatch";
import { checkSolanaLaunch, discoverSolanaLaunch } from "./evidenceSolana";
import { checkStock, discoverStock } from "./evidenceStock";
import { accountAddresses } from "./wallets";

/** How long a reader has to judge one reported trade. It is a handful of
 *  reads; this is several times what they take on a healthy day. */
const CHECK_BUDGET_MS = 8_000;
/** How long a reader has to search for a trade nobody reported. A search
 *  reads more than a check does. No more than the room a look keeps at its
 *  end for one still under way (SETTLE_ROOM_MS), and short enough that a slide
 *  which is preceded by one is answered while its page still waits
 *  (client.ts REQUEST_LIMIT_MS). */
const DISCOVER_BUDGET_MS = 10_000;
/** After this much of that time a search begins no new read and says it could
 *  not finish. So a search that is only LONG ends by itself, and running out
 *  of time is left to mean what promise 3 takes it to mean: a source that has
 *  stopped answering. (Otherwise one busy account's long search would put
 *  every other account's proof off for the length of the pause.) */
const SEARCH_READS_MS = 7_000;
/** How long a source is left alone after it ran out of time. */
const REST_AFTER_SLOW_MS = 30_000;

const NO_READER: EvidenceResult = { state: "unavailable", why: "no proof can be read for this kind of asset" };
const UNREAD: EvidenceResult = SOURCE_UNREAD;
const TOO_SLOW: EvidenceResult = { ...SOURCE_UNREAD, why: "the proof's source did not answer in time" };
const RESTING: EvidenceResult = { ...SOURCE_UNREAD, why: "the proof's source did not answer a moment ago" };

interface Reader {
  check(order: EvidenceOrder, ref: string): Promise<EvidenceResult>;
  /** `stopAt`: the moment after which it begins no new read. */
  discover(order: EvidenceOrder, accept: AcceptTrade | undefined, stopAt: number): Promise<EvidenceResult>;
}

type Source = "solana-launch" | "robinhood-launch" | "stock";

const READERS: Record<Source, Reader> = {
  "solana-launch": { check: checkSolanaLaunch, discover: discoverSolanaLaunch },
  "robinhood-launch": { check: checkRobinhoodLaunch, discover: discoverRobinhoodLaunch },
  stock: { check: checkStock, discover: discoverStock },
};

/** Which reader an order's proof comes from, or null when there is none. */
function sourceOf(order: Pick<EvidenceOrder, "assetKind" | "chain">): Source | null {
  if (order.assetKind === "stock") return "stock";
  if (order.assetKind === "launch" && order.chain === "solana") return "solana-launch";
  if (order.assetKind === "launch" && order.chain === "robinhood") return "robinhood-launch";
  return null;
}

/** An answer in one of the four shapes, whatever a reader returned. A
 *  "confirmed" with no name or no time for its trade could not be kept as an
 *  order's proof, so it is not passed on as one. */
function sound(r: EvidenceResult | null | undefined): EvidenceResult {
  if (!r || typeof r !== "object") return UNREAD;
  switch (r.state) {
    case "confirmed":
      return typeof r.ref === "string" && r.ref !== "" && Number.isFinite(r.at) ? r : UNREAD;
    case "rejected":
    case "unavailable":
      return typeof r.why === "string" ? r : UNREAD;
    case "not-found":
      return r;
    default:
      return UNREAD;
  }
}

export function createFillEvidence(): FillEvidence {
  // Per service, so per process: a pause is this process's own view of a
  // source, and another process finds out for itself.
  const restingUntil = new Map<Source, number>();

  async function ask(
    order: EvidenceOrder,
    budgetMs: number,
    work: (source: Source) => Promise<EvidenceResult>
  ): Promise<EvidenceResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const source = sourceOf(order);
      if (!source) return NO_READER;
      // Promise 3.
      if (Date.now() < (restingUntil.get(source) ?? 0)) return RESTING;
      const late = new Promise<EvidenceResult>((resolve) => {
        timer = setTimeout(() => {
          restingUntil.set(source, Date.now() + REST_AFTER_SLOW_MS);
          resolve(TOO_SLOW);
        }, budgetMs);
      });
      // Promise 2. The reader is started inside a promise so that one failing
      // before its first wait is caught below like any other failure.
      return sound(await Promise.race([Promise.resolve().then(() => work(source)), late]));
    } catch {
      // Promise 1.
      return UNREAD;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    check: (order, ref) => ask(order, CHECK_BUDGET_MS, (source) => READERS[source].check(order, ref)),
    discover: (order, accept) => {
      const stopAt = Date.now() + SEARCH_READS_MS;
      return ask(order, DISCOVER_BUDGET_MS, (source) => READERS[source].discover(forSearch(order), accept, stopAt));
    },
    knowsWallet: async (order, wallet) => {
      const source = sourceOf(order);
      if (source !== "solana-launch" && source !== "robinhood-launch") return true;
      try {
        const own = await accountAddresses(order.userId);
        return source === "solana-launch" ? own.solana.includes(wallet) : own.evm.includes(wallet.toLowerCase());
      } catch {
        return true;
      }
    },
  };
}
