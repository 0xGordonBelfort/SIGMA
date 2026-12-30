// Called after signup to set username, register wallets, and link the
// affiliate relationship. Replay-hardened: repeat calls are an idempotent
// MERGE, not a blind overwrite. The signup client legitimately retries
// this route after a network error (see submitProfile in
// src/app/(auth)/signup/page.tsx — it re-submits the identical payload),
// so a second call with the SAME username succeeds and only fills wallet
// columns that are still empty. A replayed call can never null out a
// linked wallet, swap it for a different address, change the username,
// or re-point affiliate attribution.
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { createNotification } from "@/lib/notifications";
import {
  isValidSolana,
  isValidBitcoin,
  isValidEthereum,
} from "@/lib/wallets";
import { validateHandleFull } from "@/lib/handle-validation";
import { getFounderUser } from "@/lib/admin";
import { referralField } from "@/lib/payments/referral";
import { resolveReferrer } from "@/lib/referral";

const Schema = z.object({
  username: z.string().min(3).max(20).regex(/^[a-z0-9_]+$/),
  // The embedded Sigma Wallet address Privy provisioned during signup.
  // Required on new accounts post-Privy migration; the signup flow
  // always passes it. Privy uses standard Solana base58 addresses,
  // so we validate the same way as the legacy `walletAddress` field.
  embeddedWalletAddress: z
    .string()
    .min(32)
    .max(44)
    .refine(isValidSolana, "Invalid embedded wallet address")
    .optional(),
  // Legacy external Solana wallet — kept optional for back-compat.
  // Older clients sent this as the primary; new clients omit it
  // entirely (the Privy embedded wallet replaces it).
  walletAddress: z
    .string()
    .min(32)
    .max(44)
    .optional()
    .refine(
      (v) => !v || isValidSolana(v),
      "Invalid Solana wallet address"
    ),
  bitcoinAddress: z
    .string()
    .optional()
    .refine(
      (v) => !v || isValidBitcoin(v),
      "Invalid Bitcoin wallet address"
    ),
  ethereumAddress: z
    .string()
    .optional()
    .refine(
      (v) => !v || isValidEthereum(v),
      "Invalid Ethereum wallet address"
    ),
  // Either an affiliate referral code or a username (with or without leading @)
  referrer: referralField,
});

// SECURITY: only attach a referrer to an account whose row was created
// within this window of `now`. The `firstTime` heuristic (placeholder
// username + no wallet + no referredByCode) is SELF-RESETTABLE — an
// established owner can PATCH /api/me back to a placeholder username and
// blank wallets, then re-POST bootstrap with a colluder's referral code
// to retroactively mint an Affiliate row and skim the 40% DEX-fee payout
// to an alt. Account age is NOT self-resettable (createdAt is immutable
// through the app), so gating referrer resolution + affiliate.upsert on it
// closes that hole. A genuine first-time signup bootstraps within seconds,
// so 30 minutes is comfortably generous while still fatal to the attack.
const REFERRER_ATTACH_WINDOW_MS = 30 * 60 * 1000;

// resolveReferrer (code-or-@username, self-blocking) used to live here as
// a private helper; it moved VERBATIM to src/lib/referral.ts so the badge
// checkouts' purchase-time referral entry resolves exactly like signup.

/** The ROOTS getCurrentUser() builds an auto-provisioned handle from when
 *  it lazily creates a brand-new User row (src/lib/auth.ts): the email
 *  local-part, the first 8 chars of the Supabase id (no-email signups
 *  store `${supabaseId}@anon.sigma` as the email but derive from the raw
 *  id), and the `user_<id8>` fallback used when the local-part strips down
 *  to nothing ("总裁@qq.com"). These are INPUTS, not output shapes — see
 *  looksAutoProvisioned for why that distinction matters. */
function derivedRoots(user: {
  email: string;
  supabaseId: string | null;
}): string[] {
  const derive = (raw: string) =>
    raw.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20);
  const roots = new Set<string>();
  const local = derive(user.email.split("@")[0] ?? "");
  if (local) roots.add(local);
  if (user.supabaseId) {
    const idRoot = derive(user.supabaseId.slice(0, 8));
    if (idRoot) {
      roots.add(idRoot);
      roots.add(`user_${idRoot}`.slice(0, 20));
    }
  }
  return [...roots];
}

/** A short machine-generated tail: auth.ts's `_${id.slice(0,6)}` reserved
 *  suffix and its `_${random}` collision-retry suffix, plus a bare numeric
 *  tail so an ordinary change of suffix style there doesn't re-break this. */
const MACHINE_TAIL = /^_[a-z0-9]{1,12}$|^[0-9]{1,6}$/;

/** Does this row still carry the handle the system minted for it, rather
 *  than one the user typed?
 *
 *  This used to EXACT-match the two PLAIN derivations. auth.ts, however,
 *  also writes SUFFIXED forms — `${rawBase}_${id.slice(0,6)}` when the base
 *  is a reserved handle, and `${base.slice(0,15)}_${random}` when another
 *  account already holds it (max@gmail vs max@yahoo, which auth.ts's own
 *  comment calls ordinary). Every account whose auto-handle got suffixed
 *  therefore failed the exact match, looked "already bootstrapped" on its
 *  VERY FIRST bootstrap call, got 409 ALREADY_BOOTSTRAPPED, and — because
 *  the signup client reconciles that code as success — was silently stuck
 *  with a machine handle it never chose.
 *
 *  So test the SHAPE instead of mirroring the expressions: a handle counts
 *  as auto-provisioned when it IS a derived root, or a prefix of one (auth
 *  truncates before suffixing) plus a short machine tail. That keeps
 *  working if the suffix format drifts again.
 *
 *  Erring toward "auto-provisioned" is the safe direction: it only ever
 *  widens `firstTime`, which is guarded by three other fingerprints below,
 *  and the payout-relevant part (affiliate attach) is separately gated on
 *  immutable account age. The cost of a false positive is that a
 *  wallet-less, referrer-less account can rename through this route as
 *  well as through PATCH /api/me — where the identical handle validation
 *  runs. The cost of a false negative is a user permanently stuck with a
 *  handle they never picked. */
function looksAutoProvisioned(user: {
  username: string;
  email: string;
  supabaseId: string | null;
}): boolean {
  const u = (user.username ?? "").trim().toLowerCase();
  if (!u) return true;
  for (const root of derivedRoots(user)) {
    if (u === root) return true;
    // Walk back from the full root to a meaningful prefix, because auth.ts
    // truncates the base (to 15) before appending its suffix.
    const shortest = Math.min(root.length, 8);
    for (let cut = root.length; cut >= shortest; cut--) {
      const stem = root.slice(0, cut);
      if (u.startsWith(stem) && MACHINE_TAIL.test(u.slice(stem.length)))
        return true;
    }
  }
  return false;
}

/** True only for a unique-constraint violation that names the `username`
 *  column. Prisma puts the offending column(s) in `meta.target` — a field
 *  array on most connectors, a raw constraint name ("User_username_key")
 *  on some. Narrow on purpose: the wallet columns are unique too and each
 *  has its own 409 message. */
function isUsernameConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code !== "P2002") return false;
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  const names = Array.isArray(target)
    ? target.map((t) => String(t))
    : typeof target === "string"
      ? [target]
      : [];
  return names.some((n) => n.toLowerCase().includes("username"));
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof Schema>;
  try {
    data = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Only accounts still inside the attach window may gain a referrer. See
  // REFERRER_ATTACH_WINDOW_MS — this defeats the self-resettable-fingerprint
  // attack where an old account fakes a first-time state to backfill an
  // Affiliate row. Older accounts skip referrer attachment entirely.
  const withinAttachWindow =
    Date.now() - user.createdAt.getTime() <= REFERRER_ATTACH_WINDOW_MS;

  // Replay gate. An account that already bootstrapped must not be able
  // to change its username through this route — deliberate handle
  // changes go through PATCH /api/me with its own validation. "Already
  // bootstrapped" = the username has left its auto-provisioned shape, OR
  // a prior bootstrap left another fingerprint: a linked wallet, or a
  // stored referrer (this route is the only writer of referredByCode).
  // The fingerprints cover the corner where a user picked their
  // placeholder as their real handle. A retry carrying the SAME username
  // falls through and succeeds idempotently — the signup client
  // re-submits the identical payload after a network blip, and that
  // retry must not 409.
  //
  // The account-age term is the second half of the fix for suffixed auto
  // handles: a row created minutes ago that has linked no wallet and
  // stored no referrer is manifestly still mid-signup, whatever its
  // username looks like, and bootstrap is the call that finishes it.
  // createdAt is immutable through the app (see the note above), so
  // unlike the username heuristic this term is NOT self-resettable — it
  // widens `firstTime` only for genuinely fresh rows and cannot be used
  // by an old account to fake one.
  const firstTime =
    (looksAutoProvisioned(user) || withinAttachWindow) &&
    !user.embeddedWalletAddress &&
    !user.walletAddress &&
    !user.referredByCode;
  if (!firstTime && data.username !== user.username) {
    // Carry the already-persisted handle so the signup client can recover
    // gracefully instead of dead-ending: a retry that arrives with a
    // DIFFERENT username (e.g. the user edited the field before a queued
    // retry fired) still 409s, but the client can reconcile its local
    // state to `currentUsername` and treat the account as bootstrapped.
    return NextResponse.json(
      { error: "ALREADY_BOOTSTRAPPED", currentUsername: user.username },
      { status: 409 }
    );
  }

  // Validate handle against format + static reserved + DB blacklist
  const handleProblem = await validateHandleFull(data.username);
  if (handleProblem) {
    return NextResponse.json({ error: handleProblem }, { status: 400 });
  }

  // Uniqueness checks for each wallet — including the new embedded
  // Sigma Wallet address. Privy guarantees uniqueness at the SDK
  // level, but a malicious client could replay an address from
  // another account, so we re-check server-side.
  // ── THE SOLANA COLUMNS SHARE ONE ADDRESS SPACE; CHECK THEM AS ONE ──
  // These were two independent findUniques against two independent @unique
  // indexes, so nothing stopped one user claiming ANOTHER's address in the
  // OTHER column: victim V holds it as embeddedWalletAddress, attacker A
  // submits it as walletAddress, no index is violated, 200.
  //
  // Every consumer then folds the pair with an OR and disagrees about who owns
  // it: points.ts:462 credits V's ENTIRE trade volume to A while V keeps
  // earning it, computePointsForUsers collapses the address to one user so the
  // profile and the leaderboard silently differ, resolveWalletIdentities
  // returns both rows and picks nondeterministically — rendering A's handle and
  // avatar on V's wallet across holders, trades and callouts — and
  // communities/gate.ts reads the same columns.
  //
  // Surveyed before changing: zero cross-user collisions exist today, so this
  // gate has nothing to reconcile. (PATCH /api/me is already closed by its
  // attestation requirement — an address must be attested to the caller, and
  // Wallet's @@unique([caip2, address]) allows only one owner. Bootstrap does
  // not require attestation, because at signup the Wallet row may not exist
  // yet, so it needs this check of its own.)
  const solanaClaims = [data.embeddedWalletAddress, data.walletAddress].filter(
    (a): a is string => typeof a === "string" && a.length > 0
  );
  const crossColumn = solanaClaims.length
    ? await prisma.user.findFirst({
        where: {
          id: { not: user.id },
          OR: solanaClaims.flatMap((a) => [
            { embeddedWalletAddress: a },
            { walletAddress: a },
          ]),
        },
        select: { id: true },
      })
    : null;
  if (crossColumn) {
    // Same shape as the per-column 409s below — this route answers with a
    // human-readable string, not a code, and the client renders it directly.
    return NextResponse.json(
      { error: "Solana wallet already linked to another account" },
      { status: 409 }
    );
  }

  const dupeChecks = await Promise.all([
    data.embeddedWalletAddress
      ? prisma.user.findUnique({
          where: { embeddedWalletAddress: data.embeddedWalletAddress },
        })
      : Promise.resolve(null),
    data.walletAddress
      ? prisma.user.findUnique({ where: { walletAddress: data.walletAddress } })
      : Promise.resolve(null),
    data.bitcoinAddress
      ? prisma.user.findUnique({ where: { bitcoinAddress: data.bitcoinAddress } })
      : Promise.resolve(null),
    data.ethereumAddress
      ? prisma.user.findUnique({ where: { ethereumAddress: data.ethereumAddress } })
      : Promise.resolve(null),
    prisma.user.findUnique({ where: { username: data.username } }),
  ]);
  const [dupEmbedded, dupSol, dupBtc, dupEth, dupUsername] = dupeChecks;
  if (dupEmbedded && dupEmbedded.id !== user.id)
    return NextResponse.json(
      { error: "Sigma Wallet already linked to another account" },
      { status: 409 }
    );
  if (dupSol && dupSol.id !== user.id)
    return NextResponse.json(
      { error: "Solana wallet already linked to another account" },
      { status: 409 }
    );
  if (dupBtc && dupBtc.id !== user.id)
    return NextResponse.json(
      { error: "Bitcoin wallet already linked to another account" },
      { status: 409 }
    );
  if (dupEth && dupEth.id !== user.id)
    return NextResponse.json(
      { error: "Ethereum wallet already linked to another account" },
      { status: 409 }
    );
  if (dupUsername && dupUsername.id !== user.id)
    return NextResponse.json(
      { error: "Username already taken" },
      { status: 409 }
    );

  // Resolve referrer (optional) — FIRST-TIME ONLY, and only for young
  // accounts. Re-running this on a retry could re-point affiliate
  // attribution to whatever code a replayed request happens to carry.
  // Store the original input in referredByCode so we always have a paper
  // trail of what they typed.
  //
  // FALLBACK: the auth user's metadata. Email signup writes `referrer` there
  // at step 1 and /auth/callback writes it for OAuth signups, precisely so
  // attribution survives a confirmation link opened in another tab/browser
  // and the /onboarding gate (which has no `?ref=` to send). Nothing used to
  // read it back, so those referees were never linked. Same first-time +
  // attach-window gate as a body-supplied code.
  if (firstTime && withinAttachWindow && !data.referrer?.trim()) {
    try {
      const sb = await createSupabaseServerClient();
      const {
        data: { user: authUser },
      } = await sb.auth.getUser();
      const metaRef = authUser?.user_metadata?.referrer;
      if (typeof metaRef === "string" && metaRef.trim()) {
        data = { ...data, referrer: metaRef.trim().slice(0, 40) };
      }
    } catch {
      /* best effort — attribution only */
    }
  }
  const referrer =
    firstTime && withinAttachWindow
      ? await resolveReferrer(data.referrer, user.id)
      : null;

  // Build the update as a MERGE, never a blind overwrite. The old code
  // wrote `data.x ?? null` for every wallet column, so a second call
  // that omitted a field nulled out the linked wallet. Rules:
  //   - wallets: written only when provided AND the column is empty (or
  //     already holds the same value — a no-op retry). A provided value
  //     that CONFLICTS with a different already-linked address is
  //     silently kept as-is rather than swapped — moving a payout
  //     wallet requires the deliberate Settings → Wallet flow
  //     (PATCH /api/me), not a signup replay.
  //   - username / referredByCode: first-time only.
  const updateData: Prisma.UserUpdateInput = {};
  const mergeWallet = (
    field:
      | "embeddedWalletAddress"
      | "walletAddress"
      | "bitcoinAddress"
      | "ethereumAddress",
    incoming: string | undefined
  ) => {
    if (!incoming) return;
    const current = user[field];
    if (current === null || current === incoming) updateData[field] = incoming;
  };
  // ══════════════════════════════════════════════════════════════════════
  //  THE SOLANA COLUMNS NEED ATTESTATION HERE TOO
  // ══════════════════════════════════════════════════════════════════════
  // PATCH /api/me now requires a Solana address to be ATTESTED — present in
  // the Wallet table for this user, which only /api/wallets/link writes, after
  // Privy confirms ownership against an identity token. This route was the
  // gap between that fix and the cross-column check above: mergeWallet writes
  // whenever the column is null, with no attestation and no first-time gate,
  // and the cross-column findFirst only excludes addresses held by another
  // SIGMA USER — it proves nothing about the caller.
  //
  // Post-Privy accounts have walletAddress null, and the replay gate at :222
  // only fires when the username CHANGES, so an established account could
  // re-POST its own handle with a whale's address and get 200. That bought
  // token-gated rooms (streams/access.ts:138), token-gated communities
  // (communities/gate.ts:88), and points.ts crediting the whale's entire
  // uncapped lifetime volume as trading diamonds. Addresses are free to find:
  // GET /api/launchpad/<mint>/trades marks unclaimed ones with handle: null.
  //
  // Two changes, both needed: the Solana columns may only be written on a
  // genuinely first-time bootstrap (an established account links through the
  // attested PATCH path), AND even then the address must already be attested.
  // The BTC/ETH columns keep the old behaviour — they are not read by any
  // gate or by points.ts, and /api/wallets/link is Solana-only, so requiring
  // attestation there would block linking with nothing to gain.
  const solanaClaimed = [data.embeddedWalletAddress, data.walletAddress].filter(
    (a): a is string => typeof a === "string" && a.length > 0
  );
  //
  // ⚠️ SKIPPED, NOT REFUSED. An unattested address must not FAIL the request:
  // this route is the SIGNUP path, and Privy provisions the wallet
  // asynchronously — bootstrap can easily run before EmbeddedWalletLinker has
  // attested it. Rejecting would break account creation outright, which is far
  // worse than the hole. Dropping just the Solana columns lets signup complete,
  // and usePrivyWallet's backfill then mirrors the address through PATCH
  // /api/me once it IS attested — which is the same convergent path an account
  // whose Privy wallet arrives late already takes.
  const solanaAttested =
    solanaClaimed.length === 0
      ? 0
      : await prisma.wallet.count({
          where: { userId: user.id, address: { in: solanaClaimed } },
        });
  const mayWriteSolana =
    solanaClaimed.length > 0 &&
    firstTime &&
    solanaAttested === solanaClaimed.length;
  if (solanaClaimed.length > 0 && !mayWriteSolana) {
    console.warn(
      `[me/bootstrap] not writing Solana columns for ${user.id}: ` +
        `firstTime=${firstTime} attested=${solanaAttested}/${solanaClaimed.length}. ` +
        `They are mirrored later by the attested PATCH path.`
    );
  }

  if (mayWriteSolana) {
    mergeWallet("embeddedWalletAddress", data.embeddedWalletAddress);
    mergeWallet("walletAddress", data.walletAddress);
  }
  mergeWallet("bitcoinAddress", data.bitcoinAddress);
  mergeWallet("ethereumAddress", data.ethereumAddress);
  if (firstTime) {
    updateData.username = data.username;
    updateData.referredByCode = data.referrer?.trim() || null;
  }

  // The dupUsername pre-check above is NOT atomic with this write: two
  // signups can both see the handle free in the same tick and only one
  // UPDATE can win. Without this, the loser hit an unhandled P2002 and got
  // a generic 500 instead of the 409 this route already defines for exactly
  // that case — so the signup client showed "Failed to set up account"
  // rather than "Username already taken". `null` is the race-lost sentinel;
  // every other error (including a P2002 on a unique WALLET column, which
  // has its own message) still bubbles rather than being mislabelled.
  const updated =
    Object.keys(updateData).length > 0
      ? await prisma.user
          .update({
            where: { id: user.id },
            data: updateData,
          })
          .catch((err: unknown) => {
            if (updateData.username !== undefined && isUsernameConflict(err))
              return null;
            throw err;
          })
      : // Pure no-op retry — everything is already persisted, so skip
        // the empty UPDATE and answer with the row we already loaded.
        user;
  if (updated === null)
    return NextResponse.json({ error: "Username already taken" }, { status: 409 });

  // Register the affiliate relationship (referrer is non-null only on
  // first-time calls, so a replay can never rewrite attribution here).
  if (referrer) {
    await prisma.affiliate.upsert({
      where: { referredId: user.id },
      update: {
        referrerId: referrer.id,
        code: referrer.referralCode,
      },
      create: {
        referrerId: referrer.id,
        referredId: user.id,
        code: referrer.referralCode,
      },
    });
  } else if (!firstTime && user.referredByCode && withinAttachWindow) {
    // Self-heal a lost Affiliate row. Resolution runs only when firstTime,
    // so a crash BETWEEN the user.update that wrote referredByCode and the
    // affiliate.upsert above would permanently orphan the referral: the
    // retry sees referredByCode set → firstTime=false → skips resolution.
    // Here we re-resolve from the STORED user.referredByCode (never the
    // request payload, so a replay can never re-point attribution) and
    // upsert only if no Affiliate row exists yet — inside the attach
    // window, so the same age gate that guards first attach also guards
    // repair. Idempotent: a healthy account with an existing row is a
    // cheap read that no-ops.
    const existingAff = await prisma.affiliate.findUnique({
      where: { referredId: user.id },
    });
    if (!existingAff) {
      const storedReferrer = await resolveReferrer(
        user.referredByCode,
        user.id
      );
      if (storedReferrer) {
        await prisma.affiliate.upsert({
          where: { referredId: user.id },
          update: {
            referrerId: storedReferrer.id,
            code: storedReferrer.referralCode,
          },
          create: {
            referrerId: storedReferrer.id,
            referredId: user.id,
            code: storedReferrer.referralCode,
          },
        });
      }
    }
  }

  // Auto-follow the founder. Runs on EVERY bootstrap, not just `firstTime`.
  //
  // It used to be gated on `firstTime`, which requires the account to have
  // NO wallet and NO referrer. Both are wrong gates for this:
  //   • every signup is supposed to end up with a Privy embedded wallet, so
  //     the wallet term makes the gate progressively harder to satisfy as
  //     provisioning gets more reliable — the better wallet linking works,
  //     the less often the follow fires;
  //   • referral signups carry `referredByCode` and were excluded outright,
  //     which is precisely the cohort you most want following the founder.
  // The upsert is idempotent, so running it unconditionally costs one
  // no-op query on repeat calls and cannot produce a duplicate follow.
  //
  // Failures are logged rather than swallowed: this used to end in a bare
  // `.catch(() => {})`, so a founder row that never resolved (unset
  // FOUNDER_EMAIL, founder account not yet created) looked identical to
  // success and left `followedFounder: false` as the only, unexamined clue.
  let followedFounder = false;
  const founder = await getFounderUser();
  if (!founder) {
    console.warn(
      "[bootstrap] no founder resolved (FOUNDER_EMAIL unset, or no user with that email) — skipping auto-follow"
    );
  } else if (founder.id !== user.id) {
    try {
      // First time only: the founder's bell rings for every new signup
      // (beta item 4). This path wrote the Follow row directly and never
      // rang the bell, so the founder saw no alert for anyone who joined —
      // and a later Follow click on the founder found the row and skipped
      // the bell too. Same NEW_FOLLOWER funnel as the follow route
      // (self / block / preference rules apply inside createNotification).
      const already = await prisma.follow.findUnique({
        where: {
          followerId_followingId: {
            followerId: user.id,
            followingId: founder.id,
          },
        },
        select: { id: true },
      });
      await prisma.follow.upsert({
        where: {
          followerId_followingId: {
            followerId: user.id,
            followingId: founder.id,
          },
        },
        update: {},
        create: { followerId: user.id, followingId: founder.id },
      });
      followedFounder = true;
      if (!already) {
        await createNotification({
          recipientId: founder.id,
          actorId: user.id,
          type: "NEW_FOLLOWER",
        }).catch((e) =>
          console.error(
            `[bootstrap] founder NEW_FOLLOWER bell failed for user ${user.id}:`,
            e instanceof Error ? e.message : e
          )
        );
      }
    } catch (e) {
      console.error(
        `[bootstrap] founder auto-follow failed for user ${user.id}:`,
        e instanceof Error ? e.message : e
      );
    }
  }

  return NextResponse.json({
    // greenDiamonds Number()-wrapped: BigInt post-migration; JSON can't
    // carry BigInt (values ≪ 2^53).
    user: { ...updated, greenDiamonds: Number(updated.greenDiamonds ?? 0) },
    referrerLinked: !!referrer,
    followedFounder,
  });
}
