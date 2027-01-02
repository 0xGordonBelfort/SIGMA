// The phone's settings as rules: what stands in grey at the end of a row, what an address opens, and
// what is said of a refusal. Pure: settings.check.ts runs them.

import type { NotifPrefs } from "@/app/(app)/settings/useNotifSettings";

/* ── the alerts ── */

/** In the order of the desktop's card, in shorter words. */
export const ALERTS: readonly (readonly [keyof NotifPrefs, string])[] = [
  ["notifLikes", "Likes"],
  ["notifComments", "Comments"],
  ["notifReposts", "Reposts"],
  ["notifQuotes", "Quote posts"],
  ["notifMentions", "Mentions"],
  ["notifFollowsLive", "Live rooms"],
  ["notifNewFollower", "New followers"],
];

export function alertsWords(prefs: NotifPrefs): string {
  const on = ALERTS.filter(([key]) => prefs[key]).length;
  return on === ALERTS.length ? "On" : on === 0 ? "Off" : `${on} of ${ALERTS.length}`;
}

/* ── counts ── */

/** Blank while it is not known. */
export const howMany = (n: number | null): string => (n === null ? "" : n === 0 ? "None" : n.toLocaleString("en-US"));

/** One goes by its name, more are counted. */
export const oneOrMany = (names: readonly string[]): string => (names.length === 1 ? names[0] : howMany(names.length));

/** How an organization's plan stands, and what its date is. */
export function orgStatus(status: string): { words: string; late: boolean; day: string } {
  switch (status) {
    case "ACTIVE":
      return { words: "Active", late: false, day: "Renews" };
    case "PAST_DUE":
      return { words: "Payment overdue", late: true, day: "Was due" };
    case "PENDING_PAYMENT":
      return { words: "Not paid yet", late: true, day: "Renews" };
    default:
      return { words: "Ended", late: false, day: "Ended" };
  }
}

/* ── what an address opens ── */

export type EmailLanding = "pending" | "confirmed" | "error";

export type Opened =
  /** Back from the card's checkout (api/subscriptions), with the plan paid or not. */
  | { drawer: "matrix"; paid: boolean }
  | { drawer: "plan"; cannot: boolean }
  /** Back from a link in a mail (auth/callback). */
  | { drawer: "email"; landed: EmailLanding }
  | { drawer: "alerts" | "stream" };

export function openedBy(search: string, hash: string): Opened | null {
  const asked = new URLSearchParams(search);
  const matrix = asked.get("matrix");
  if (matrix === "success" || matrix === "cancel") return { drawer: "matrix", paid: matrix === "success" };
  if (matrix === "unconfigured" || matrix === "already") return { drawer: "plan", cannot: matrix === "unconfigured" };
  const landed = asked.get("email_change");
  if (landed === "pending" || landed === "confirmed" || landed === "error") return { drawer: "email", landed };
  if (hash === "#reminders") return { drawer: "alerts" };
  if (hash === "#stream-setup") return { drawer: "stream" };
  return null;
}

/** The same address without what opened a drawer: a reload does not open it again. */
export function cleaned(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("matrix");
  url.searchParams.delete("email_change");
  url.hash = "";
  return `${url.pathname}${url.search}`;
}

/* ── the e-mail ── */

export const looksLikeEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

export const LANDED: Record<EmailLanding, { ok: boolean; words: string }> = {
  pending: { ok: true, words: "Now open the link in your other inbox" },
  confirmed: { ok: true, words: "Your email is changed" },
  error: { ok: false, words: "That link no longer works. Change it again" },
};

/** By the server's own name for it (api/me/email). */
export function emailProblem(code: string | null): string {
  switch (code) {
    case "EMAIL_IN_USE":
      return "That email belongs to another account";
    case "EMAIL_NOT_ALLOWED":
      return "That email can't be used here";
    case "RATE_LIMITED":
      return "Too many tries. Wait a minute";
    default:
      return "Couldn't change it. Try again";
  }
}

/* ── the password ── */

/** What is still missing, as the slide says it. Null when it can go. */
export function passwordNeeds(password: string, again: string): string | null {
  if (password.length < 8) return "At least 8 characters";
  if (again === "") return "Type it again";
  return password === again ? null : "The two don't match";
}

/** By Supabase's own name for it. */
export function passwordProblem(code: string | null): string {
  switch (code) {
    case "same_password":
      return "That is already your password";
    case "weak_password":
      return "Pick a stronger password";
    case "reauthentication_needed":
    case "session_expired":
    case "session_not_found":
      return "Log in again, then change it";
    case "over_request_rate_limit":
      return "Too many tries. Wait a minute";
    default:
      return "Couldn't change it. Try again";
  }
}

/* ── the account ── */

/** By the server's own name for it (api/me/delete, lib/accountDeletion). */
const KEEPS: Record<string, string> = {
  CONFIRM_MISMATCH: "That isn't your username",
  STRIPE_CANCEL_FAILED: "Couldn't stop your plan, so nothing was deleted. Try again",
  VAULT_SCAN_IN_PROGRESS: "Your Vault scan is still running. Try again in a few minutes",
  LEDGER_BALANCE_NONZERO: "Cash out your balance first",
  MODEL_TRADE_UNDER_WAY: "Maxx is still on a trade. Try again in a minute",
  MODEL_WALLET_UNREAD: "Couldn't check your AI models' wallets. Try again",
  MODEL_WALLET_NOT_EMPTY: "Take your money back from your AI models first",
  HAS_WITHDRAWALS: "Can't delete it right now. This account has cashed out before",
  HAS_AUCTION_HISTORY: "Can't delete it right now. This account has auctions or bids",
  HAS_PREDICTION_HISTORY: "Can't delete it right now. This account has thesis bets",
  HAS_LIVE_BOUNTIES: "Close your open jobs first",
  HAS_LIVE_BOUNTY_CLAIMS: "Finish or leave your job first",
  HAS_AUTHORED_GRANTS: "Can't delete it right now. Others use codes this account made",
};
export const deleteProblem = (code: string | null): string => (code !== null && KEEPS[code]) || "Couldn't delete it. Try again";
