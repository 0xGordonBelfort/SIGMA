// The X callback's ?x= codes in the user's terms. Moved out of
// XConnectButton.tsx on 2026-12-21 so the welcome tour's Connected Apps slide
// can read them without pulling the button, its modal and the dock into the
// tour's chunk. XConnectButton re-exports both names, so its importers (the
// leaderboard panel, Grind) are unchanged. No "use client" and no imports:
// any component, client or server, can use it.

export type Notice = { tone: "ok" | "error"; text: string };

/** The callback's ?x= codes, in the user's terms. Unknown codes show nothing
 *  rather than a guessed sentence. Shared so every page the callback can land
 *  on (the profile, the leaderboard panel, Grind, the tour) reads the same
 *  three codes the same way instead of keeping a second copy. */
export function noticeFor(code: string, handle: string | null, reason?: string | null): Notice | null {
  // The callback's companion `x_reason` (pre-launch marketing build,
  // 2026-10-17): XAccountLink's binding is forever (X_AUTHORIZATION_SPEC
  // §3.5), so an account bound to one X account cannot switch to another —
  // say that, rather than the generic "try again" a retry can never fix.
  if (code === "error" && reason === "bound_to_other_x") {
    return {
      tone: "error",
      text: "This Sigma account is already bound to a different X account, and an account can't switch X accounts.",
    };
  }
  switch (code) {
    case "connected":
      return { tone: "ok", text: handle ? `X connected — @${handle}.` : "X connected." };
    case "already_linked":
      return { tone: "error", text: "That X account is already linked to another Sigma account." };
    case "error":
      return { tone: "error", text: "Couldn't connect X. Try again." };
    default:
      return null;
  }
}
