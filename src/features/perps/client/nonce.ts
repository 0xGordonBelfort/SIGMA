// Sigma Perps — one rising nonce per agent across every tab of this browser.
// BROWSER ONLY; called by the SDK right before it signs, never during render.
//
// The venue keeps each signer's 100 highest nonces and refuses a repeat. The
// SDK's own nonce counter lives inside one page, so two tabs trading with the
// same agent could both take the same millisecond. Here the next nonce is
// taken under a Web Lock named for the agent (all tabs share it), as
// max(now, last + 1), with `last` kept in localStorage per agent. Without Web
// Locks (very old browsers) the localStorage read-modify-write still makes a
// collision unlikely, and the venue refuses a repeat rather than doubling it.

const PREFIX = "sigma-perps-nonce:";

function take(agent: string): number {
  const k = PREFIX + agent.toLowerCase();
  let last = 0;
  try {
    last = Number(localStorage.getItem(k)) || 0;
  } catch {
    // Storage off: fall back to time alone.
  }
  const next = Math.max(Date.now(), last + 1);
  try {
    localStorage.setItem(k, String(next));
  } catch {
    // Same.
  }
  return next;
}

/** The SDK's `nonceManager` option, for one agent. */
export function crossTabNonce(agent: string): (address: string) => Promise<number> {
  return async () => {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks) return take(agent);
    return locks.request(`${PREFIX}${agent.toLowerCase()}`, async () => take(agent));
  };
}
