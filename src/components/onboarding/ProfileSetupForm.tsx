"use client";

// The ONE profile-setup screen. Rendered by BOTH signup step 2
// (src/app/(auth)/signup/page.tsx) and the mandatory /onboarding gate
// (src/app/onboarding/page.tsx) so the two can never drift.
//
// It collects the four things the founder requires before anyone reaches
// the feed — @handle, profile picture, banner, bio — plus an optional
// display name. All four are REQUIRED here; the gate in the (app) layout
// reads exactly the same four fields back off the User row.
//
// ── Reused, not reinvented ───────────────────────────────────────────
//   · Handle availability: GET /api/users/check-handle (debounced,
//     race-guarded). There is NO client-side validator and NO client
//     copy of the reserved list — format, the static reserved list, the
//     admin BlacklistedHandle table and uniqueness are all the server's
//     verdict. A non-OK response (the route is rate-limited) is NOT a
//     verdict: it drops to UNKNOWN, which does not block Continue,
//     because PATCH /api/me re-validates authoritatively on submit.
//   · Images: POST /api/upload/avatar and POST /api/upload/banner — the
//     same multipart("file") → { publicUrl } path EditProfileModal uses,
//     with the same client-side 8MB / image-only pre-checks.
//   · Bio: 280 chars, mirroring PatchSchema in src/app/api/me/route.ts.
//   · Submit: submitProfileSetup() — bootstrap (best effort) then
//     PATCH /api/me (authoritative). See that file for why.
//
// ── Nobody gets stuck ────────────────────────────────────────────────
// Every failure is retryable in place: an upload error re-enables the
// picker, a rejected handle is mirrored into the field with the server's
// own copy, and a failed submit re-enables Continue. Continue is only
// disabled while something is genuinely in flight or a required field is
// empty — and when it is disabled, the line beneath it says exactly what
// is still missing, so it is never a dead control.
//
// ── The escape hatch ("Use a different account") ─────────────────────
// /onboarding is a MANDATORY gate: src/app/(app)/layout.tsx redirects any
// user missing handle/avatar/banner/bio straight back here, and this
// screen's only navigation is the Sigma mark → "/". /settings, /support and /terms all live inside the gated
// (app) group, and /login bounces an authenticated user to /feed → back
// to /onboarding. So without a sign-out control on THIS screen, anything
// that blocks completion — S3 down, a handle they can't get past, or
// simply having signed in with the wrong email — bricks the account until
// the user clears cookies by hand.
//
// So the form carries one, deliberately quiet, at the bottom. It is NOT a
// way to skip setup (it ends the session; you come back to this same
// screen after signing in again) — it is the way out of the WRONG
// ACCOUNT, which is the likeliest reason somebody is stuck here.
//
// Mechanism is the app's existing one, not a new one:
//   · `createClient().auth.signOut()` — exactly what src/app/frozen
//     /page.tsx does for the sibling deadlock (frozen account, valid
//     session, every route bounces).
//   · `clearUserLocalState()` — the same per-user `sigma:*` wipe both the
//     footer sign-out and /login?switch=1 run, so the next account on
//     this browser can't inherit the previous one's armed quickbuy.
//   · then a HARD nav to /login?switch=1. `switch=1` is the one value the
//     middleware lets through with a live session (see
//     src/lib/supabase/middleware.ts), and the login page signs out again
//     on arrival — so even if the client sign-out above failed, the user
//     still lands on a usable form instead of being bounced to /feed.

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import Image from "next/image";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { Avatar } from "@/components/ui/Avatar";
import { AlertCircle, Camera, Check, Loader2, Lock, X as XIcon } from "lucide-react";
import { submitProfileSetup } from "./submitProfileSetup";

/** Live availability state for the @handle field. UNKNOWN is the resting
 *  state while debouncing, and also the "check-handle didn't answer"
 *  state — neither blocks submission. */
type HandleStatus =
  | { state: "UNKNOWN" }
  | { state: "CHECKING" }
  | { state: "CURRENT" }
  | { state: "AVAILABLE" }
  | {
      state: "UNAVAILABLE";
      code: string;
      reason: string;
    };

export interface ProfileSetupInitial {
  username?: string | null;
  displayName?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
}

/** Extra one-time fields only signup can supply (the Privy embedded
 *  wallet address, the `?ref=` affiliate code). Returned lazily so the
 *  signup screen can wait on Privy at submit time rather than on mount. */
export type BootstrapExtras = () => Promise<{
  embeddedWalletAddress?: string;
  referrer?: string;
}>;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // mirrors the upload routes' cap
const HANDLE_DEBOUNCE_MS = 300;
const BIO_MAX = 280; // mirrors PatchSchema.bio in src/app/api/me/route.ts

export function ProfileSetupForm({
  initial,
  redirectTo = "/feed",
  submitLabel = "Continue",
  busyLabel = "Setting up…",
  getBootstrapExtras,
}: {
  /** Whatever the account already has — an established user filling gaps
   *  should not have to retype what is already on their profile. */
  initial?: ProfileSetupInitial;
  /** Where to land once the profile is saved. Same-origin path. */
  redirectTo?: string;
  submitLabel?: string;
  busyLabel?: string;
  getBootstrapExtras?: BootstrapExtras;
}) {
  const initialHandle = (initial?.username ?? "").trim().toLowerCase();

  const [username, setUsername] = useState(initialHandle);
  const [displayName, setDisplayName] = useState(initial?.displayName ?? "");
  const [bio, setBio] = useState(initial?.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState(initial?.avatarUrl ?? "");
  const [bannerUrl, setBannerUrl] = useState(initial?.bannerUrl ?? "");

  const [uploading, setUploading] = useState<"avatar" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const [handleStatus, setHandleStatus] = useState<HandleStatus>(
    initialHandle ? { state: "CURRENT" } : { state: "UNKNOWN" }
  );

  /* ── Live handle availability ─────────────────────────────────────── */

  // Sequence guard rather than AbortController so a slow early reply can
  // never land on top of a fast later one.
  //
  // The bump happens FIRST, before any early return. That is not tidiness:
  // the early-return branches (too short, back to the current handle) leave
  // an in-flight request for the PREVIOUS candidate outstanding, and if the
  // sequence isn't invalidated, that reply lands and paints a verdict for a
  // handle the user has already deleted. Observed: type "zzq9x_test_free",
  // cut back to "ab" before the reply arrives, and the field reported
  // "@ab is available." for a two-character handle the server would reject.
  const handleSeqRef = useRef(0);
  useEffect(() => {
    const seq = ++handleSeqRef.current;
    const candidate = username.trim().toLowerCase();
    if (candidate === initialHandle && candidate.length > 0) {
      setHandleStatus({ state: "CURRENT" });
      return;
    }
    if (candidate.length < 3) {
      setHandleStatus({ state: "UNKNOWN" });
      return;
    }
    setHandleStatus({ state: "CHECKING" });
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/check-handle?h=${encodeURIComponent(candidate)}`,
          { cache: "no-store" }
        );
        if (seq !== handleSeqRef.current) return;
        // A non-OK response is not a verdict on the handle (this route is
        // rate-limited and answers 429 with no `available` field). Treat
        // it exactly like a network blip: UNKNOWN, don't block.
        if (!res.ok) {
          setHandleStatus({ state: "UNKNOWN" });
          return;
        }
        const data = await res.json();
        if (seq !== handleSeqRef.current) return;
        if (data?.available) {
          setHandleStatus(
            data.reason === "current"
              ? { state: "CURRENT" }
              : { state: "AVAILABLE" }
          );
          return;
        }
        setHandleStatus({
          state: "UNAVAILABLE",
          code: typeof data?.code === "string" ? data.code : "",
          reason:
            typeof data?.reason === "string" && data.reason
              ? data.reason
              : "That handle isn't available.",
        });
      } catch {
        if (seq !== handleSeqRef.current) return;
        setHandleStatus({ state: "UNKNOWN" });
      }
    }, HANDLE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [username, initialHandle]);

  /* ── Uploads ──────────────────────────────────────────────────────── */

  async function handleFile(kind: "avatar" | "banner", file: File | null) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError("Only image files are supported.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError("Images must be under 8MB.");
      return;
    }
    setUploading(kind);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/upload/${kind}`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          typeof data.error === "string" && data.error !== "UNAUTHORIZED"
            ? data.error
            : `Upload failed (${res.status}) — try again.`
        );
      }
      const { publicUrl } = await res.json();
      if (kind === "avatar") setAvatarUrl(publicUrl);
      else setBannerUrl(publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed — try again.");
    } finally {
      // Always cleared, so a failed upload leaves the picker usable.
      setUploading(null);
    }
  }

  /* ── Escape hatch ─────────────────────────────────────────────────── */

  // Deliberately NOT disabled while `saving` / `uploading` is true. Every
  // other control on this screen locks during an in-flight request, but
  // this is the one that has to keep working when a request DOESN'T come
  // back — a submit that never resolves would otherwise leave the user
  // with a spinning Continue, no error, and nothing to click. Only a
  // second click of the hatch itself is blocked.
  async function useDifferentAccount() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await createClient().auth.signOut();
    } catch {
      /* clearing the session is best-effort — /login?switch=1 signs out
         again on arrival, so still send them there */
    }
    clearUserLocalState();
    // Hard nav (not router.replace) so nothing renders against a cached
    // RSC payload from the signed-in state. `replace` so Back doesn't
    // return them to a half-filled form belonging to a dead session.
    window.location.replace("/login?switch=1");
  }

  /* ── What's still missing (drives the hint + the disabled state) ──── */

  const trimmedHandle = username.trim().toLowerCase();
  const missing: string[] = [];
  if (trimmedHandle.length < 3) missing.push("a @handle");
  if (!avatarUrl) missing.push("a profile picture");
  if (!bannerUrl) missing.push("a banner");
  if (!bio.trim()) missing.push("a bio");

  const handleBlocks =
    handleStatus.state === "UNAVAILABLE" || handleStatus.state === "CHECKING";
  const canSubmit =
    !saving && uploading === null && missing.length === 0 && !handleBlocks;

  /* ── Submit ───────────────────────────────────────────────────────── */

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSaving(true);
    try {
      const extras = getBootstrapExtras ? await getBootstrapExtras() : {};
      await submitProfileSetup({
        username: trimmedHandle,
        bio: bio.trim(),
        avatarUrl,
        bannerUrl,
        displayName: displayName.trim() || undefined,
        embeddedWalletAddress: extras.embeddedWalletAddress,
        referrer: extras.referrer,
      });
      // Hard navigation, not router.replace: the (app) shell has to render
      // against the freshly written row (and, on signup, the new session
      // cookie) rather than an RSC payload cached for the pre-onboarding
      // state — otherwise the gate could bounce the user straight back.
      window.location.href = redirectTo;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Couldn't save your profile — please try again.";
      setError(message);
      // Mirror a server handle verdict into the field so the user can see
      // WHERE the problem is instead of only reading it at the bottom.
      if (/handle|username/i.test(message)) {
        setHandleStatus({
          state: "UNAVAILABLE",
          code: /taken/i.test(message) ? "TAKEN" : "",
          reason: message,
        });
      }
      setSaving(false);
    }
  }

  /* ── Render ───────────────────────────────────────────────────────── */
  // Styled to the approved sign-in design (founder, 2026-12-20: "charcoal
  // base, green primary buttons, the frosted glass card treatment,
  // square-rounded inputs. Same typography hierarchy, same spacing rhythm").
  // The values are the design canvas's own: #141416 fields and cards with a
  // #2c2c31 hairline, 16px field corners, 22px card corners, 14px semibold
  // labels, 17px text, the 56px green primary. Literal hex on purpose: the
  // ink scale is repainted on (app) routes.

  const fieldCls =
    "h-14 w-full rounded-[16px] border bg-[#141416] px-4 text-[17px] text-white placeholder:text-[#8b8b94] transition focus:outline-none";
  const labelCls = "text-[14px] font-semibold text-[#d4d4d8]";
  const handleShown = trimmedHandle || "yourhandle";
  const nameShown = displayName.trim() || "Your name";

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      {/* The profile card from the sign-in design, and also the picker:
          the banner and the picture upload in place. The banner keeps the
          live 3:1, so what they pick is what they get. */}
      <div className="overflow-hidden rounded-[22px] border border-[#2c2c31] bg-[#141416]">
        <div className="relative aspect-[3/1] w-full">
          {bannerUrl ? (
            <Image
              src={bannerUrl}
              alt="Banner preview"
              fill
              sizes="440px"
              className="object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="h-full w-full"
              style={{
                backgroundColor: "#0a0a0b",
                backgroundImage:
                  "radial-gradient(rgba(255,255,255,0.42) 1.1px, transparent 1.5px), radial-gradient(110% 95% at 30% 35%, rgba(255,255,255,0.10), transparent 70%)",
                backgroundSize: "9px 9px, 100% 100%",
              }}
            />
          )}
          <button
            type="button"
            onClick={() => bannerInputRef.current?.click()}
            disabled={uploading !== null || saving}
            className="absolute right-3 top-3 inline-flex h-9 items-center gap-2 rounded-full border border-white/10 bg-black/55 px-3.5 text-[13px] font-semibold text-white backdrop-blur-md transition hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-[0.98] disabled:opacity-60"
          >
            {uploading === "banner" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Camera size={14} />
            )}
            {bannerUrl ? "Change banner" : "Add a banner"}
          </button>
        </div>

        <div className="relative px-[18px] pb-[18px] pt-[46px]">
          {/* The picture overlaps the banner, as on the real profile. */}
          <div className="absolute left-[18px] top-[-36px]">
            <div className="relative h-[72px] w-[72px] overflow-hidden rounded-[9px] border-4 border-[#141416] bg-[#3f3f46]">
              {avatarUrl ? (
                <Avatar
                  src={avatarUrl}
                  alt={trimmedHandle || "Your profile"}
                  size={64}
                  className="!rounded-[5px]"
                />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="absolute inset-0 m-auto h-9 w-9"
                >
                  <circle cx="12" cy="9" r="4" fill="#ffffff" fillOpacity="0.92" />
                  <path
                    d="M4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5"
                    fill="#ffffff"
                    fillOpacity="0.92"
                  />
                </svg>
              )}
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                disabled={uploading !== null || saving}
                aria-label={
                  avatarUrl ? "Change profile picture" : "Add a profile picture"
                }
                className="absolute inset-0 grid place-items-center bg-black/35 text-white transition hover:bg-black/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white disabled:opacity-60"
              >
                {uploading === "avatar" ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Camera size={16} />
                )}
              </button>
            </div>
          </div>
          <div className="truncate text-[22px] font-bold tracking-[-0.01em] text-white">
            {nameShown}
          </div>
          <div className="mt-0.5 truncate text-[15px] text-[#a1a1aa]">
            @{handleShown}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {/* @handle: the identity decision. */}
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <label htmlFor="onboarding-handle" className={labelCls}>
              @handle
            </label>
            <span className="text-[13px] tabular-nums text-[#a1a1aa]">
              {trimmedHandle.length}/20
            </span>
          </div>
          <div className="relative">
            <span
              aria-hidden="true"
              className="absolute left-4 top-1/2 -translate-y-1/2 text-[17px] text-[#a1a1aa]"
            >
              @
            </span>
            <input
              id="onboarding-handle"
              value={username}
              onChange={(e) =>
                setUsername(
                  e.target.value.trim().replace(/^@+/, "").toLowerCase()
                )
              }
              maxLength={20}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="yourhandle"
              aria-invalid={handleStatus.state === "UNAVAILABLE" || undefined}
              aria-describedby="onboarding-handle-status"
              className={
                fieldCls +
                " pl-[34px] pr-11 " +
                (handleStatus.state === "UNAVAILABLE"
                  ? "border-red-500/70 focus:border-red-500"
                  : handleStatus.state === "AVAILABLE"
                    ? "border-[#4ade80]/70 focus:border-[#4ade80]"
                    : "border-[#2c2c31] focus:border-white")
              }
            />
            <span className="absolute right-4 top-1/2 inline-flex -translate-y-1/2">
              {handleStatus.state === "CHECKING" && (
                <Loader2 size={16} className="animate-spin text-[#a1a1aa]" />
              )}
              {handleStatus.state === "UNAVAILABLE" && (
                <XIcon size={16} className="text-red-400" />
              )}
            </span>
          </div>
          {/* One status line. Every negative verdict is the SERVER's copy. */}
          <p
            id="onboarding-handle-status"
            aria-live="polite"
            className="flex items-center gap-2 text-[14px] leading-snug empty:-mt-2"
          >
            {handleStatus.state === "CURRENT" && (
              <span className="text-[#a1a1aa]">
                This is the handle on your account. Keep it or pick a new one.
              </span>
            )}
            {handleStatus.state === "CHECKING" && (
              <span className="text-[#a1a1aa]">Checking availability…</span>
            )}
            {handleStatus.state === "AVAILABLE" && (
              <>
                <span
                  aria-hidden="true"
                  className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#4ade80]"
                >
                  <Check size={12} strokeWidth={3.4} className="text-[#052e16]" />
                </span>
                <span className="text-[#d4d4d8]">@{trimmedHandle} is available.</span>
              </>
            )}
            {handleStatus.state === "UNAVAILABLE" && (
              <>
                {handleStatus.code === "RESERVED" ||
                handleStatus.code === "BLACKLISTED" ? (
                  <Lock size={14} aria-hidden="true" className="shrink-0 text-red-400" />
                ) : (
                  <AlertCircle size={14} aria-hidden="true" className="shrink-0 text-red-400" />
                )}
                <span className="text-red-400">{handleStatus.reason}</span>
              </>
            )}
          </p>
        </div>

        {/* Name: cosmetic, optional. */}
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <label htmlFor="onboarding-name" className={labelCls}>
              Name
            </label>
            <span id="onboarding-name-optional" className="text-[13px] text-[#a1a1aa]">
              Optional
            </span>
          </div>
          <input
            id="onboarding-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={80}
            autoComplete="name"
            placeholder="Your name"
            aria-describedby="onboarding-name-optional"
            className={fieldCls + " border-[#2c2c31] focus:border-white"}
          />
        </div>

        {/* Bio: required by the gate. */}
        <div className="flex flex-col gap-2">
          <label htmlFor="onboarding-bio" className={labelCls}>
            Bio
          </label>
          <div className="relative">
            <textarea
              id="onboarding-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={BIO_MAX}
              required
              placeholder="What do you trade, and why?"
              aria-describedby="onboarding-bio-count"
              className="block h-[150px] w-full resize-none rounded-[18px] border border-[#2c2c31] bg-[#141416] px-4 pb-[30px] pt-3.5 text-[17px] leading-6 text-white placeholder:text-[#8b8b94] transition focus:border-white focus:outline-none"
            />
            <span
              id="onboarding-bio-count"
              className="pointer-events-none absolute bottom-3 right-4 text-[13px] tabular-nums text-[#a1a1aa]"
            >
              {bio.length} / {BIO_MAX}
            </span>
          </div>
        </div>
      </div>

      {error && (
        <p className="text-[14px] leading-snug text-red-400" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-3">
        <button
          type="submit"
          disabled={!canSubmit}
          className={
            "flex h-14 w-full items-center justify-center gap-2 rounded-[18px] text-[17px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black " +
            (canSubmit
              ? "bg-[#4ade80] text-[#052e16] hover:bg-[#5ee38f] active:scale-[0.99]"
              : "cursor-not-allowed bg-[#232723] text-[#8b938b]")
          }
        >
          {saving && <Loader2 size={16} className="animate-spin" />}
          {saving ? busyLabel : submitLabel}
        </button>
        {/* Never leave a disabled button unexplained. */}
        {!saving && missing.length > 0 && (
          <p className="text-center text-[13px] text-[#a1a1aa]" aria-live="polite">
            Still needed: {missing.join(", ")}.
          </p>
        )}
        {!saving && missing.length === 0 && handleStatus.state === "UNAVAILABLE" && (
          <p className="text-center text-[13px] text-[#a1a1aa]">
            Pick a different @handle to continue.
          </p>
        )}
        {/* The one reason the button can be disabled with every field
            filled: the availability check is still in flight. */}
        {!saving && missing.length === 0 && handleStatus.state === "CHECKING" && (
          <p className="text-center text-[13px] text-[#a1a1aa]">
            Checking your @handle…
          </p>
        )}
      </div>

      {/* The escape hatch: the way out of the WRONG account (see the header
          comment), in the quietest type on the page. */}
      <p className="text-center text-[13px] leading-snug text-[#71717a]">
        Signed in as the wrong account?{" "}
        <button
          type="button"
          onClick={useDifferentAccount}
          disabled={signingOut}
          className="font-semibold text-[#a1a1aa] underline underline-offset-2 transition hover:text-white disabled:cursor-default disabled:opacity-60"
        >
          {signingOut ? "Signing out…" : "Use a different account"}
        </button>
      </p>

      <input
        ref={avatarInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          handleFile("avatar", e.target.files?.[0] ?? null);
          // Reset so re-picking the SAME file after a failed upload still
          // fires a change event.
          e.target.value = "";
        }}
      />
      <input
        ref={bannerInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          handleFile("banner", e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
    </form>
  );
}
