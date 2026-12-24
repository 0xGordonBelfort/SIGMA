// What became of something that was sent and whose answer never came back.
//
// The founder, 2026-12-24, of a line that said a trade may have gone through:
// "that should not be happening ... we should instantly almost know". So an
// answer that is lost is asked for: what was sent is looked for where it would
// be, a few times over several seconds, and the screen says it is there or it
// is not.

/** Said when nothing answered at all. */
export const NO_CONNECTION = "No connection to Sigma.";

/** True: it is there. False: the server answered, and it is not. Null: nothing
 *  answered. */
export async function lookUp<T>(url: string, there: (answer: T) => boolean, waits: readonly number[] = [600, 1_500, 3_000]): Promise<boolean | null> {
  let answered = false;
  for (const ms of waits) {
    await new Promise((done) => window.setTimeout(done, ms));
    const res = await fetch(url, { cache: "no-store", headers: { accept: "application/json" } }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
    if (body === null) continue;
    if (there(body)) return true;
    answered = true;
  }
  return answered ? false : null;
}
