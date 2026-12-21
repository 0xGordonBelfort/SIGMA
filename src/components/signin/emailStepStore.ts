// The address the email step sent a code to, kept in this tab's
// sessionStorage so a reload on the code step (a phone browser often reloads
// the tab after a trip to the mail app) comes back to the code boxes instead
// of the empty email field. Never in the URL.
//
// Under the `sigma:` prefix, so clearUserLocalState() (every sign-in, sign-out
// and account switch) sweeps it with the rest of the per-user browser state.
// Browser-only; every call is best effort (private modes can refuse storage).

const KEY = "sigma:signin-email";

export interface EmailStepState {
  email: string;
  /** When the last code was sent (ms since epoch). */
  sentAt: number;
}

export function readEmailStep(): EmailStepState | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (
      v &&
      typeof v === "object" &&
      typeof (v as EmailStepState).email === "string" &&
      typeof (v as EmailStepState).sentAt === "number"
    ) {
      return v as EmailStepState;
    }
  } catch {
    // Unreadable or refused: start at the email field.
  }
  return null;
}

export function saveEmailStep(state: EmailStepState): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Refused: a reload simply starts at the email field again.
  }
}

export function forgetEmailStep(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing stored, or storage refused.
  }
}
