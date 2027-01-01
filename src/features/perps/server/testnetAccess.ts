// Who may use the shared test wallet's routes (/api/perps/testnet/*). Asked
// after the switches (executionBlockedReason) and after "did this come from
// our own page" (fromThisApp), and before the body is read:
//   reading the account (state, leverage)            a signed-in account
//   sending for it (order, close, cancel, tpsl,
//   leverage, the halt and its resume)               an admin
// A development build's preview session is whoever SIGMA_DEV_PREVIEW_USER
// names; FOUNDER_EMAIL, or the row's isAdmin, makes that account an admin.
import "server-only";
import { isAdminUser } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";

/** Why the caller is turned away, in the words the routes answer with. */
export interface Refused {
  status: 401 | 403;
  error: string;
}

const SIGN_IN: Refused = { status: 401, error: "Sign in first." };
const ADMINS_ONLY: Refused = { status: 403, error: "Only an admin can trade with this account." };

/** Null when the caller may read the shared wallet's account. */
export async function readRefused(): Promise<Refused | null> {
  return (await getCurrentUser()) ? null : SIGN_IN;
}

/** Null when the caller may send for the shared wallet's account. */
export async function sendRefused(): Promise<Refused | null> {
  const me = await getCurrentUser();
  if (!me) return SIGN_IN;
  return isAdminUser(me) ? null : ADMINS_ONLY;
}
