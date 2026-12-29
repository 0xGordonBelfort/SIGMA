// The orders' checks and proofs reach nobody outside this machine. Import this
// FIRST: some libraries keep the `fetch` they find when they load. Until it is said
// who answers, nobody does.

type Answer = (to: string | URL | Request, init?: RequestInit) => Promise<Response>;

const real = globalThis.fetch;
const addressOf = (to: string | URL | Request) => String(to instanceof Request ? to.url : to);
/** What was asked of somebody that does not answer here. */
export const turnedAway: string[] = [];
export function nobody(to: string | URL | Request): Promise<Response> {
  turnedAway.push(addressOf(to));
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
