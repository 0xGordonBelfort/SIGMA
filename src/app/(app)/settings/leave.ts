// Out of the account on this device. Deleting it ends here too (useDeleteAccount.ts).

import { clearUserLocalState } from "@/lib/clearUserLocalState";

/** The session's cookie. False when it could not be ended: the reader is still signed in. */
export const endSession = (): Promise<boolean> =>
  fetch("/api/auth/signout", { method: "POST" }).then(
    (res) => res.ok,
    () => false
  );

/** What follows it: the public front page, with nothing kept of whoever was here. No sigma:* key is
 *  user-scoped, so the next account on this browser would inherit this one's armed quick-buy amount,
 *  presets, wallet and watchlist. */
export function startOver() {
  clearUserLocalState();
  window.location.href = "/";
}
