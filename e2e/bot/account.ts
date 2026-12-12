// Creates (once) and returns the bot's test account on beta's Supabase.
// Credentials live OUTSIDE git, in ~/.sigma-keys/e2e/bot-account.json (0600).
import { existsSync, readFileSync, writeFileSync, chmodSync } from "fs";
import { randomBytes } from "crypto";

export const SUPABASE_URL = "https://ugnnugggyshpwukkthfc.supabase.co";
const FILE = `${process.env.HOME}/.sigma-keys/e2e/bot-account.json`;

export type BotAccount = { email: string; password: string; publishableKey: string };

export async function ensureAccount(publishableKey: string): Promise<BotAccount> {
  if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, "utf8"));
  const tag = randomBytes(3).toString("hex");
  const acct = { email: `e2e-bot-${tag}@sigma-e2e.dev`, password: randomBytes(18).toString("base64url"), publishableKey };
  const r = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: publishableKey, "content-type": "application/json" },
    body: JSON.stringify({ email: acct.email, password: acct.password }),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`signUp failed ${r.status}: ${JSON.stringify(body).slice(0, 200)}`);
  if (!body.access_token) throw new Error("signUp returned no session (autoconfirm off?)");
  writeFileSync(FILE, JSON.stringify(acct, null, 2));
  chmodSync(FILE, 0o600);
  return acct;
}
