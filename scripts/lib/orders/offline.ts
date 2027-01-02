// The orders' checks and proofs reach nobody outside this machine. Import this
// FIRST: some libraries keep the `fetch` they find when they load. Until it is said
// who answers, nobody does.

type Answer = (to: string | URL | Request, init?: RequestInit) => Promise<Response>;

const real = globalThis.fetch;
const addressOf = (to: string | URL | Request) => String(to instanceof Request ? to.url : to);
/** Who was asked that does not answer here. Only the host: the rest of a node's
 *  address is its key, and this is printed when a check fails. */
export const turnedAway: string[] = [];
export function nobody(to: string | URL | Request): Promise<Response> {
  const url = addressOf(to);
  turnedAway.push(URL.canParse(url) ? new URL(url).host : "no address");
  return Promise.reject(new Error("nobody answers that here"));
}

let answer: Answer = nobody;
globalThis.fetch = ((to, init) => answer(to, init)) as typeof fetch;

export const answerWith = (next: Answer): void => void (answer = next);

/** This machine's own servers answer, and nobody else. */
export const onlyThisMachine: Answer = (to, init) => {
  const url = addressOf(to);
  return URL.canParse(url) && new URL(url).hostname === "127.0.0.1" ? real(to, init) : nobody(to);
};
