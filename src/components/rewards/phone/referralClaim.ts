// Claims the referral money: POST /api/affiliates/claim, which pays every
// waiting reward in one transfer to the reader's Sigma wallet.

/** The least the route pays out at once (MIN_CLAIM_CENTS there). */
export const REFERRAL_CLAIM_MIN_CENTS = 1_000;

const WORDS: Record<string, string> = {
  CLAIMS_NOT_CONFIGURED: "Referral claims open soon. Your rewards keep adding up.",
  PAYOUTS_UNDERFUNDED: "Payouts are being topped up. Try again shortly.",
  CLAIM_IN_PROGRESS: "A claim is already on its way.",
  RATE_LIMITED: "That's a few claims in a row. Try again in a bit.",
  NO_PAYOUT_WALLET: "Set up your Sigma wallet first. That's where claims are paid.",
};
const NOTHING_SENT = "The claim didn't go through. Your rewards are still here.";

const ASK_MS = 2_500;
const ASKS = 8;

/** `was` is what waited, in cents: an answer that got lost is read back off
 *  the account, where a claim that went through has moved it. */
export async function claimReferralRewards(was: number): Promise<{ tx: string | null; state: "done" | "sent" }> {
  let res: Response;
  try {
    res = await fetch("/api/affiliates/claim", { method: "POST" });
  } catch {
    for (let i = 0; i < ASKS; i++) {
      await new Promise((r) => setTimeout(r, ASK_MS));
      const now = await accountNow();
      if (now && now.waiting < was) return { tx: null, state: now.moving > 0 ? "sent" : "done" };
    }
    throw new Error(NOTHING_SENT);
  }
  const body = (await res.json().catch(() => null)) as { error?: string; signature?: string; status?: string } | null;
  // First: this answer is also `ok` and also carries a signature, and it is a
  // transfer that has not settled. It is never told as a finished claim.
  if (res.status === 202 || body?.status === "processing") return { tx: body?.signature ?? null, state: "sent" };
  if (res.ok && body?.signature) return { tx: body.signature, state: "done" };
  throw new Error(WORDS[body?.error ?? ""] ?? NOTHING_SENT);
}

async function accountNow(): Promise<{ waiting: number; moving: number } | null> {
  try {
    const res = await fetch("/api/affiliates");
    const body = res.ok ? ((await res.json()) as { pendingUsdCents?: unknown; processingUsdCents?: unknown }) : null;
    return typeof body?.pendingUsdCents === "number" ? { waiting: body.pendingUsdCents, moving: Number(body.processingUsdCents) || 0 } : null;
  } catch {
    return null;
  }
}
