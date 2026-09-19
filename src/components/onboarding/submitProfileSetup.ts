// The ONE write path for "the user just chose their handle, avatar,
// banner and bio". Shared by signup step 2 and /onboarding so the two
// screens cannot drift apart.
//
// ── Two calls, one authoritative ─────────────────────────────────────
//
// 1. POST /api/me/bootstrap — BEST EFFORT.
//    Bootstrap owns the things that only ever happen once per account:
//    linking the Privy embedded wallet, resolving the affiliate referrer
//    (inside its 30-minute account-age window) and auto-following the
//    founder. We still call it so those keep working, but it must NEVER
//    be able to block onboarding, because its `firstTime` fingerprint is
//    a heuristic: it can answer 409 ALREADY_BOOTSTRAPPED to a genuinely
//    fresh account and, before this, that silently stranded the user with
//    a machine-minted handle. So the only bootstrap failures that stop us
//    are the ones the USER can act on — a handle verdict. Everything else
//    (ALREADY_BOOTSTRAPPED, a wallet already linked elsewhere, a 5xx, a
//    dropped connection) is warned about and stepped over.
//
// 2. PATCH /api/me — AUTHORITATIVE.
//    This is the call that actually satisfies the gate: it writes
//    username + displayName + bio + avatarUrl + bannerUrl, and it
//    re-runs the full server-side handle validation (format + static
//    reserved list + admin BlacklistedHandle + uniqueness, with a 409 on
//    the write race). It has no first-time heuristic, so it cannot
//    spuriously refuse. If it fails, that failure is surfaced verbatim
//    and the user retries — nothing here dead-ends.
//
// There is deliberately NO client-side handle validator in this file or
// its callers. Format, reserved, blacklist and uniqueness are decided by
// the server only; a client copy drifts and lets blocked handles through.

export interface ProfileSetupPayload {
  /** Lowercased handle the user typed. Validated server-side, not here. */
  username: string;
  /** Required by the gate. */
  bio: string;
  /** Required by the gate — an absolute URL from POST /api/upload/avatar. */
  avatarUrl: string;
  /** Required by the gate — an absolute URL from POST /api/upload/banner. */
  bannerUrl: string;
  /** Optional cosmetic. Not part of the gate. */
  displayName?: string;
  /** Signup only: the Privy-provisioned embedded wallet, if it arrived. */
  embeddedWalletAddress?: string;
  /** Signup only: the `?ref=` affiliate code carried from the landing. */
  referrer?: string;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** A bootstrap rejection the user can fix by editing the handle field.
 *  Everything else is operational noise we step over. */
function isActionableBootstrapError(status: number, error: unknown): boolean {
  if (error === "ALREADY_BOOTSTRAPPED") return false;
  // 400 from bootstrap is either INVALID_BODY (our bug, and PATCH will say
  // something useful anyway) or validateHandleFull's public message.
  if (status === 400) return typeof error === "string" && error !== "INVALID_BODY";
  // 409s: only the username one is the user's problem. The wallet ones mean
  // somebody else already linked that address — annoying, not blocking.
  if (status === 409) return error === "Username already taken";
  return false;
}

export async function submitProfileSetup(
  payload: ProfileSetupPayload
): Promise<{ username: string }> {
  /* ── 1. bootstrap: wallet + referral + founder follow (best effort) ── */
  // Only the fetch itself is wrapped: a transport failure here is not the
  // user's problem (PATCH below fails loudly if the API is truly down), so
  // we step over it. A *response* we get back is inspected outside the
  // catch, so an actionable handle verdict propagates instead of being
  // swallowed by our own error handling.
  let bootRes: Response | null = null;
  try {
    bootRes = await fetch("/api/me/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: payload.username,
        embeddedWalletAddress: payload.embeddedWalletAddress || undefined,
        referrer: payload.referrer || undefined,
      }),
    });
  } catch (err) {
    console.warn("[onboarding] bootstrap unreachable — continuing", err);
  }
  if (bootRes && !bootRes.ok) {
    const data = await readJson(bootRes);
    if (isActionableBootstrapError(bootRes.status, data.error)) {
      throw new Error(String(data.error));
    }
    console.warn(
      "[onboarding] bootstrap did not complete — continuing, PATCH /api/me is the authoritative write",
      bootRes.status,
      data.error
    );
  }

  /* ── 2. PATCH /api/me: the write the gate actually reads ───────────── */
  const res = await fetch("/api/me", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: payload.username,
      displayName: payload.displayName?.trim() || undefined,
      bio: payload.bio.trim(),
      avatarUrl: payload.avatarUrl,
      bannerUrl: payload.bannerUrl,
    }),
  });
  const data = await readJson(res);
  if (!res.ok) {
    // PATCH /api/me answers handle problems with human-readable prose and
    // everything else with an opaque SCREAMING_CODE. Show prose verbatim —
    // it is the server's own copy and it points at the handle field.
    const err = data.error;
    const human = typeof err === "string" && /[a-z] /i.test(err);
    throw new Error(
      human ? err : "Couldn't save your profile — please try again."
    );
  }
  const saved = (data.user ?? {}) as { username?: string };
  return { username: saved.username || payload.username };
}
