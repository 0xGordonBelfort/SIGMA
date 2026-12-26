"use client";

// Edit Profile modal — the working editor the profile header's
// "Edit profile" button opens (it previously dead-ended at /settings,
// which has no profile editor). Follows the house small-modal recipe
// (portal → z-[300] → overlay-in backdrop + pop-in panel, Esc + body
// scroll lock) and the standard input/CTA styles.
//
// Persistence contract:
//   - Banner/avatar files upload immediately on select via
//     POST /api/upload/banner|avatar (multipart "file" → { publicUrl })
//     and are STAGED locally — nothing is saved until the green Save.
//   - Save sends only the changed fields to PATCH /api/me. Empty string
//     on websiteUrl/avatarUrl/bannerUrl is the API's explicit "clear"
//     sentinel (coerced to null server-side). displayName has no null
//     coercion on the API, so a blank name is rejected client-side
//     instead of saving as "".
//
// ── THE ONBOARDING GATE IS THE OTHER HALF OF THIS CONTRACT ───────────
// src/app/(app)/layout.tsx redirects any user missing handle / avatar /
// banner / bio to /onboarding, on the SERVER, at layout render. So the
// four gate fields are not ordinary optional profile fields: emptying one
// of them here does not just blank a row, it evicts the account from the
// whole app on its next full page load.
//
// This editor used to hand out two ways to do that — the "Remove banner"
// button (staged as "" → coerced to null by PATCH) and simply clearing the
// bio textarea (bio is NOT in that route's ""→null coercion list, so ""
// was written verbatim, and `filled()` rejects "" exactly like null). Both
// looked like they worked; the eviction landed later, on the next full
// load, with no connection to the edit that caused it.
//
// So the rule here is: a gate field that is ALREADY satisfied can be
// CHANGED but never EMPTIED. That is not this file inventing a validation
// rule — the product rule already exists, it just only existed on the
// server, and the two disagreeing is what produced the lockout. The lock
// is asked of missingOnboardingFields(), THE predicate the layout
// redirects on, so "filled" cannot drift between the two.
//   · Only fields the account already satisfies are locked, mirroring the
//     displayName rule below: you can only be stopped from UNDOING
//     something, never from finishing a profile that was already partial
//     (reachable when the ops kill switch SIGMA_ONBOARDING_GATE=off lets a
//     half-filled account past the gate).
//   · That switch is server-only and unreadable from here, so this editor
//     assumes the gate is ON — the conservative direction, since the cost
//     of assuming wrong is one unavailable "remove", not a lockout.
//   · The AVATAR needs no lock: it has no remove control at all (only
//     "Change profile picture"), and avatarUrl is only ever assigned an
//     uploaded publicUrl, so it cannot be staged empty once set.
//   · The HANDLE needs no lock either, and deliberately gets none — see
//     the handle note below for why no validation lives on this client.
//     PatchSchema's username.min(3) means a blank handle can never be
//     written, so there is no lockout path through it.
//
// Handle (@username) rename:
//   - There is NO client-side validator here on purpose. Every verdict
//     — format, reserved list, admin blacklist, uniqueness — comes from
//     GET /api/users/check-handle (debounced) and, authoritatively, from
//     PATCH /api/me. A client copy of those rules would drift from the
//     server and eventually let a blocked handle through the UI.
//   - check-handle is ADVISORY. It answers a moment before Save, so the
//     server can still reject (someone claims the handle in between); a
//     server rejection is mirrored back into the field verbatim.
//   - A successful rename hard-navigates. The current URL is
//     /profile/<old handle>, which 404s the instant the rename lands, so
//     a soft router.refresh() would re-render a dead route — and a full
//     load is also the only thing that refreshes every cached copy of the
//     old handle in the shell (top bar, left nav, wallet panel).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { Avatar } from "@/components/ui/Avatar";
import { missingOnboardingFields } from "@/app/onboarding/onboarding-state";
import {
  AlertCircle,
  Camera,
  Check,
  Loader2,
  Lock,
  Trash2,
  X,
} from "lucide-react";

export interface EditableProfile {
  displayName: string | null;
  bio: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // mirrors the upload routes' cap

/** Live availability verdict for the handle field. Every "not OK" state
 *  carries the SERVER's own message — we never author validation copy
 *  here. `code` is the check-handle category, used only to pick an icon. */
type HandleState =
  | { kind: "unchanged" } // their current handle — fine, not an error
  | { kind: "checking" }
  | { kind: "available" }
  | { kind: "unavailable"; code: string; reason: string }
  | { kind: "unknown" }; // check-handle unreachable — Save asks the server

const HANDLE_DEBOUNCE_MS = 400;

export interface ProfileEditorProps {
  username: string;
  initial: EditableProfile;
  /** The account finished the profile steps (app_metadata.sigma_onboarded,
   *  read on the server). The layout then lets it in whatever its bio or
   *  banner hold, so nothing here is locked for the gate. */
  onboardedByFlag?: boolean;
  onClose: () => void;
  onSaved: (next: EditableProfile) => void;
}

/** The editor without its looks: what is staged, what the server says of the
 *  handle, and the save. This window's, and the phone's drawer's
 *  (profile/phone/EditProfile). */
export function useProfileEditor({ username, initial, onboardedByFlag = false, onClose, onSaved }: ProfileEditorProps) {
  // Handles are stored lowercase server-side (auth.ts provisioning, the
  // signup form and PATCH /api/me all lowercase), so the baseline is too —
  // otherwise a purely cosmetic case difference would read as a change.
  const initialHandle = username.trim().toLowerCase();
  const [handle, setHandle] = useState(initialHandle);
  const [handleState, setHandleState] = useState<HandleState>({
    kind: "unchanged",
  });
  const [displayName, setDisplayName] = useState(initial.displayName ?? "");
  const [bio, setBio] = useState(initial.bio ?? "");
  const [website, setWebsite] = useState(initial.websiteUrl ?? "");
  // Staged image URLs — "" means "cleared", per the PATCH /api/me sentinel.
  const [avatarUrl, setAvatarUrl] = useState(initial.avatarUrl ?? "");
  const [bannerUrl, setBannerUrl] = useState(initial.bannerUrl ?? "");
  const [uploading, setUploading] = useState<"avatar" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleChanged = handle !== initialHandle;

  // ── Gate locks ─────────────────────────────────────────────────────
  // Which gate fields this account ALREADY satisfies, asked of the same
  // predicate the (app) layout redirects on so the two can never disagree
  // about what counts as filled (whitespace-only is not filled, there and
  // therefore here). Derived from `initial`, never from the staged edit:
  // the lock is on undoing what the account has, not on the value being
  // typed. See the gate note at the top of this file.
  const gateMissing = missingOnboardingFields({
    username,
    bio: initial.bio,
    avatarUrl: initial.avatarUrl,
    bannerUrl: initial.bannerUrl,
  });
  // Since 2026-12-20 the layout also lets in an account marked as having
  // finished the profile steps (founder: "Handle required, rest optional"),
  // whatever the four fields hold. Only an account without that mark is still
  // held to them, so only there would emptying one send it back to setup.
  const bannerLocked = !onboardedByFlag && !gateMissing.includes("banner");
  const bioLocked = !onboardedByFlag && !gateMissing.includes("bio");
  // The bio is a textarea, so unlike the banner it cannot be locked by
  // withholding a control — it is warned live here and refused at Save.
  const bioCleared = bioLocked && bio.trim().length === 0;

  // Debounced availability probe. The cleanup aborts the in-flight request
  // on every keystroke, which is also what keeps a slow early response from
  // landing on top of a fast later one (the classic autocomplete race).
  useEffect(() => {
    if (!handleChanged) {
      setHandleState({ kind: "unchanged" });
      return;
    }
    setHandleState({ kind: "checking" });
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/check-handle?q=${encodeURIComponent(handle)}`,
          { signal: ctrl.signal }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (ctrl.signal.aborted) return;
        if (data?.available) {
          // reason:"current" is the route telling us this is the signed-in
          // user's OWN handle — that is a fine state, never an error.
          setHandleState(
            data.reason === "current"
              ? { kind: "unchanged" }
              : { kind: "available" }
          );
          return;
        }
        setHandleState({
          kind: "unavailable",
          code: typeof data?.code === "string" ? data.code : "",
          reason:
            typeof data?.reason === "string" && data.reason
              ? data.reason
              : "That handle isn’t available.",
        });
      } catch {
        if (ctrl.signal.aborted) return;
        setHandleState({ kind: "unknown" });
      }
    }, HANDLE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [handle, handleChanged]);

  const normalizedSite = (() => {
    const s = website.trim();
    if (!s) return "";
    return /^https?:\/\//i.test(s) ? s : `https://${s}`;
  })();

  // Save waits for the advisory check to settle, and stays shut while the
  // server-supplied verdict is negative. An unreachable check ("unknown")
  // does NOT block — PATCH re-validates anyway, and a Save that can never
  // be pressed would be a dead control.
  const handleBlocksSave =
    handleChanged &&
    (handleState.kind === "checking" || handleState.kind === "unavailable");

  const hasChanges =
    handleChanged ||
    displayName.trim() !== (initial.displayName ?? "") ||
    bio.trim() !== (initial.bio ?? "") ||
    normalizedSite !== (initial.websiteUrl ?? "") ||
    avatarUrl !== (initial.avatarUrl ?? "") ||
    bannerUrl !== (initial.bannerUrl ?? "");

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
            : `Upload failed (${res.status})`
        );
      }
      const { publicUrl } = await res.json();
      if (kind === "avatar") setAvatarUrl(publicUrl);
      else setBannerUrl(publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed — try again.");
    } finally {
      setUploading(null);
    }
  }

  async function handleSave() {
    if (saving || uploading || handleBlocksSave) return;
    setError(null);
    const name = displayName.trim();
    // Only reject a blank name when the user actually CLEARED an existing
    // one — new accounts start with displayName = null (auth.ts sets none),
    // so an untouched empty field must not block avatar/bio/banner saves
    // (an unchanged name is never sent in the payload anyway).
    if (!name && (initial.displayName ?? "") !== "") {
      setError("Display name can’t be blank.");
      return;
    }
    // Same shape as the rule above — refuse only the UNDO — but for the two
    // gate fields the cost of letting it through is the account being
    // redirected out of the app, so the message says so instead of just
    // "can't be blank". The payload below can therefore never carry
    // bio:"" or bannerUrl:"" for an account that satisfies the gate.
    if (bioCleared) {
      setError(
        "Your bio is required — saving it empty would send you back to profile setup. Add a bio to continue."
      );
      return;
    }
    // Backstop, not a live path: the remove control is withheld while the
    // banner is locked, so nothing can stage "" today. It stands guard over
    // the invariant if another clear path is ever added above.
    if (bannerLocked && !bannerUrl) {
      setError(
        "Your banner is required — saving without one would send you back to profile setup. Choose a banner to continue."
      );
      return;
    }

    const payload: Record<string, string> = {};
    if (handleChanged) payload.username = handle;
    if (name !== (initial.displayName ?? "")) payload.displayName = name;
    if (bio.trim() !== (initial.bio ?? "")) payload.bio = bio.trim();
    if (normalizedSite !== (initial.websiteUrl ?? ""))
      payload.websiteUrl = normalizedSite;
    if (avatarUrl !== (initial.avatarUrl ?? "")) payload.avatarUrl = avatarUrl;
    if (bannerUrl !== (initial.bannerUrl ?? "")) payload.bannerUrl = bannerUrl;
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Handle-validation style errors arrive as human-readable strings;
        // codes (INVALID_BODY / UNAUTHORIZED) get a friendly fallback.
        const human =
          typeof data.error === "string" && /[a-z] /i.test(data.error);
        const msg = human ? data.error : "Couldn’t save changes — try again.";
        // Every human-readable 400/409 PATCH /api/me can return is a handle
        // verdict — validateHandleFull's message (400) or "already taken"
        // (409). Everything else it rejects is an opaque code. So when we
        // sent a username, mirror that verdict into the field verbatim: it
        // shows where the problem is and re-disables Save, instead of
        // leaving a stale green "available" over a rejected handle.
        if (handleChanged && human && (res.status === 400 || res.status === 409)) {
          setHandleState({
            kind: "unavailable",
            code: res.status === 409 ? "TAKEN" : "",
            reason: data.error,
          });
        }
        throw new Error(msg);
      }
      const u = data.user ?? {};
      if (handleChanged) {
        // Renamed — leave `saving` true (Save stays busy/disabled) and do a
        // full load of the new profile URL. See the header note: the current
        // /profile/<old handle> URL is dead the moment this lands.
        const savedHandle =
          typeof u.username === "string" && u.username ? u.username : handle;
        const path = window.location.pathname;
        window.location.assign(
          /^\/profile\//i.test(path) ? `/profile/${savedHandle}` : path
        );
        return;
      }
      onSaved({
        displayName: u.displayName ?? name,
        bio: u.bio ?? bio.trim(),
        websiteUrl: u.websiteUrl ?? (normalizedSite || null),
        avatarUrl: u.avatarUrl ?? (avatarUrl || null),
        bannerUrl: u.bannerUrl ?? (bannerUrl || null),
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Couldn’t save changes — try again."
      );
      setSaving(false);
    }
  }

  return {
    initialHandle,
    handle,
    setHandle,
    handleState,
    displayName,
    setDisplayName,
    bio,
    setBio,
    website,
    setWebsite,
    avatarUrl,
    bannerUrl,
    setBannerUrl,
    uploading,
    saving,
    error,
    bannerLocked,
    bioLocked,
    bioCleared,
    handleBlocksSave,
    hasChanges,
    handleFile,
    handleSave,
  };
}

export function EditProfileModal(props: ProfileEditorProps) {
  const { username, onClose } = props;
  const [mounted, setMounted] = useState(false);
  const {
    initialHandle,
    handle,
    setHandle,
    handleState,
    displayName,
    setDisplayName,
    bio,
    setBio,
    website,
    setWebsite,
    avatarUrl,
    bannerUrl,
    setBannerUrl,
    uploading,
    saving,
    error,
    bannerLocked,
    bioLocked,
    bioCleared,
    handleBlocksSave,
    hasChanges,
    handleFile,
    handleSave,
  } = useProfileEditor(props);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit profile"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-overlay-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />
      <div className="animate-sigma-pop-in relative flex w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-ink-700 bg-ink-900 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.85)] max-h-[min(720px,calc(100dvh-2rem))]">
        {/* Header — close / title / Save, X-style. */}
        <div className="flex shrink-0 items-center justify-between border-b border-ink-800 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
            >
              <X size={18} />
            </button>
            <h2 className="text-sm font-bold text-white">Edit profile</h2>
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={
              saving || uploading !== null || !hasChanges || handleBlocksSave
            }
            className="inline-flex h-8 items-center gap-2 rounded-full bg-green-500 px-4 text-sm font-bold text-green-950 transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-60"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* Banner — full-bleed preview with upload/remove overlay,
              same aspect-[3/1] geometry as the live ProfileBanner. */}
          <div className="relative aspect-[3/1] w-full overflow-hidden bg-ink-800">
            {bannerUrl ? (
              <Image
                src={bannerUrl}
                alt="Banner preview"
                fill
                sizes="512px"
                className="object-cover"
              />
            ) : (
              <div className="h-full w-full bg-gradient-to-br from-ink-700 to-ink-900" />
            )}
            <div className="absolute inset-0 flex items-center justify-center gap-3 bg-black/30">
              <button
                type="button"
                aria-label="Change banner"
                onClick={() => bannerInputRef.current?.click()}
                disabled={uploading !== null}
                className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80 active:scale-[0.98] disabled:opacity-60"
              >
                {uploading === "banner" ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <Camera size={17} />
                )}
              </button>
              {/* Remove is offered only when clearing cannot empty a
                  satisfied gate field. When the banner IS the gate's
                  banner, the button is withheld rather than shown-and-
                  refused (a control that never does what it says is a dead
                  control) — and its absence is explained in the note below
                  the avatar, so nothing goes missing silently. */}
              {bannerUrl && !bannerLocked && (
                <button
                  type="button"
                  aria-label="Remove banner"
                  onClick={() => setBannerUrl("")}
                  disabled={uploading !== null}
                  className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80 active:scale-[0.98] disabled:opacity-60"
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>

          {/* Avatar — overlaps the banner like the live profile. */}
          <div className="relative -mt-10 px-4">
            <div className="relative inline-block">
              <div className="rounded-2xl ring-4 ring-ink-900">
                <Avatar
                  src={avatarUrl || null}
                  alt={username}
                  size={80}
                  className="!rounded-2xl"
                />
              </div>
              <button
                type="button"
                aria-label="Change profile picture"
                onClick={() => avatarInputRef.current?.click()}
                disabled={uploading !== null}
                // Hover-reveal is DESKTOP-ONLY. This is the only avatar-edit
                // affordance (the banner has always-visible buttons above), so
                // on touch `opacity-0` left it invisible-but-hit-testable —
                // an unreachable control. Mobile shows it outright.
                className="absolute inset-0 grid place-items-center rounded-2xl bg-black/40 text-white opacity-100 md:opacity-0 transition md:hover:opacity-100 md:focus-visible:opacity-100 disabled:opacity-60"
              >
                {uploading === "avatar" ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Camera size={16} />
                )}
              </button>
            </div>
          </div>

          {/* Why there is no remove button on the banner. Sits directly
              under the banner/avatar block, where the missing control was. */}
          {bannerLocked && (
            <p className="px-4 pt-3 text-[11px] leading-snug text-ink-400">
              Your banner is required — you can swap it for another, but
              removing it would send you back to profile setup.
            </p>
          )}

          {error && (
            <p className="px-4 pt-3 text-[12px] text-red-400" role="alert">
              {error}
            </p>
          )}

          <div className="space-y-4 px-4 py-4">
            {/* Handle — free rename, gated only by live server availability. */}
            <div>
              <label htmlFor="edit-handle" className="block">
                <span className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                  Handle
                  <span className="tabular-nums normal-case tracking-normal text-ink-500">
                    {handle.length}/20
                  </span>
                </span>
              </label>
              <div
                className={`flex items-center rounded-xl border bg-ink-800 transition focus-within:border-white ${
                  handleState.kind === "unavailable"
                    ? "border-red-500/60"
                    : handleState.kind === "available"
                      ? "border-green-500/60"
                      : "border-ink-700"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="pl-3 pr-0.5 text-sm font-semibold text-ink-400"
                >
                  @
                </span>
                <input
                  id="edit-handle"
                  type="text"
                  value={handle}
                  // Normalization only — the same trim/lowercase PATCH /api/me
                  // and check-handle both apply, plus a stripped "@" since the
                  // prefix is rendered. No validation happens here.
                  onChange={(e) =>
                    setHandle(
                      e.target.value.trim().replace(/^@+/, "").toLowerCase()
                    )
                  }
                  maxLength={20}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={handleState.kind === "unavailable"}
                  aria-describedby="edit-handle-status"
                  placeholder="yourhandle"
                  className="min-w-0 flex-1 bg-transparent py-2 pr-3 text-sm text-white placeholder:text-ink-400 focus:outline-none"
                />
                {handleState.kind === "checking" && (
                  <Loader2
                    size={14}
                    aria-hidden="true"
                    className="mr-3 shrink-0 animate-spin text-ink-400"
                  />
                )}
              </div>
              {/* One status line, driven entirely by the server's verdict. */}
              <p
                id="edit-handle-status"
                aria-live="polite"
                className="mt-1.5 flex items-start gap-1.5 text-[12px] leading-snug"
              >
                {handleState.kind === "unchanged" && (
                  <span className="text-ink-400">
                    This is your current handle.
                  </span>
                )}
                {handleState.kind === "checking" && (
                  <span className="text-ink-400">Checking availability…</span>
                )}
                {handleState.kind === "available" && (
                  <>
                    <Check
                      size={14}
                      aria-hidden="true"
                      className="mt-px shrink-0 text-green-400"
                    />
                    <span className="text-green-400">
                      @{handle} is available.
                    </span>
                  </>
                )}
                {handleState.kind === "unavailable" && (
                  <>
                    {handleState.code === "RESERVED" ||
                    handleState.code === "BLACKLISTED" ? (
                      <Lock
                        size={14}
                        aria-hidden="true"
                        className="mt-px shrink-0 text-red-400"
                      />
                    ) : handleState.code === "TAKEN" ? (
                      <X
                        size={14}
                        aria-hidden="true"
                        className="mt-px shrink-0 text-red-400"
                      />
                    ) : (
                      <AlertCircle
                        size={14}
                        aria-hidden="true"
                        className="mt-px shrink-0 text-red-400"
                      />
                    )}
                    {/* Server copy, verbatim — never re-worded client-side. */}
                    <span className="text-red-400">{handleState.reason}</span>
                  </>
                )}
                {handleState.kind === "unknown" && (
                  <>
                    <AlertCircle
                      size={14}
                      aria-hidden="true"
                      className="mt-px shrink-0 text-amber-400"
                    />
                    <span className="text-amber-400">
                      Couldn’t check availability — Save will confirm with the
                      server.
                    </span>
                  </>
                )}
              </p>
              {handleState.kind === "available" && (
                <p className="mt-1 text-[11px] leading-snug text-ink-500">
                  Your profile moves to /profile/{handle}. Existing links and
                  @mentions of @{initialHandle} won’t follow you.
                </p>
              )}
            </div>

            <label className="block">
              <span className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Display name
                <span className="tabular-nums normal-case tracking-normal text-ink-500">
                  {displayName.length}/80
                </span>
              </span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={80}
                placeholder="Your name"
                className="w-full rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none"
              />
            </label>

            {/* Bio — a gate field. Labelled required up front, and warned
                the moment it goes empty rather than only at Save, so the
                consequence lands at the point of clearing. The status line
                is a SIBLING of the label, not a child: a button or a second
                control inside a label is a nested-interactive trap. */}
            <div>
              <label htmlFor="edit-bio" className="block">
                <span className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                  <span className="flex items-center gap-1.5">
                    Bio
                    {bioLocked && (
                      <span className="font-semibold normal-case tracking-normal text-ink-500">
                        · required
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums normal-case tracking-normal text-ink-500">
                    {bio.length}/280
                  </span>
                </span>
                <textarea
                  id="edit-bio"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={280}
                  rows={3}
                  aria-invalid={bioCleared}
                  aria-describedby={bioLocked ? "edit-bio-status" : undefined}
                  placeholder="Tell people about yourself"
                  className={`w-full resize-none rounded-xl border bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none ${
                    bioCleared ? "border-red-500/60" : "border-ink-700"
                  }`}
                />
              </label>
              {bioLocked && (
                <p
                  id="edit-bio-status"
                  aria-live="polite"
                  className={`mt-1.5 flex items-start gap-1.5 text-[11px] leading-snug ${
                    bioCleared ? "text-red-400" : "text-ink-400"
                  }`}
                >
                  {bioCleared && (
                    <AlertCircle
                      size={13}
                      aria-hidden="true"
                      className="mt-px shrink-0"
                    />
                  )}
                  <span>
                    {bioCleared
                      ? "Your bio is required — saving it empty would send you back to profile setup. Add a bio to continue."
                      : "Your bio is required — you can rewrite it, but it can’t be saved empty."}
                  </span>
                </p>
              )}
            </div>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Website
              </span>
              <input
                type="url"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                maxLength={200}
                placeholder="https://yoursite.com"
                className="w-full rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none"
              />
            </label>
          </div>
        </div>

        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleFile("avatar", e.target.files?.[0] ?? null);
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
      </div>
    </div>,
    document.body
  );
}
