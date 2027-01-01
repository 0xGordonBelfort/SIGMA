// The profile steps' writes, all through routes and auth calls that already
// exist (no new endpoint except POST /api/me/onboarded). Browser-only: import
// it from client components.
import { createClient } from "@/lib/supabase/client";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // mirrors the upload routes' cap

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** fetch with a deadline, so a request that never answers cannot leave a
 *  step spinning with nothing to click. */
async function fetchWithin(input: string, init: RequestInit, ms: number): Promise<Response> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(t);
  }
}

/**
 * PATCH /api/me, the write the profile reads back. Handle problems come back
 * as the server's own sentences and are shown as they are (they point at the
 * handle field); anything else is an opaque code and gets a generic line.
 * Same reading as submitProfileSetup.ts.
 */
export async function patchMe(body: Record<string, unknown>): Promise<{ username: string | null }> {
  let res: Response;
  try {
    res = await fetchWithin(
      "/api/me",
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      20_000
    );
  } catch {
    throw new Error("Couldn't save your profile — please try again.");
  }
  const data = await readJson(res);
  if (!res.ok) {
    const err = data.error;
    const human = typeof err === "string" && /[a-z] /i.test(err);
    throw new Error(human ? err : "Couldn't save your profile — please try again.");
  }
  const user = (data.user ?? {}) as { username?: unknown };
  return { username: typeof user.username === "string" ? user.username : null };
}

/** The profile form's client-side checks: image files only, under 8 MB. */
export function checkImageFile(file: File): void {
  if (!file.type.startsWith("image/")) throw new Error("Only image files are supported.");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("Images must be under 8MB.");
}

/** Upload a picture or banner exactly as the profile form does: image files
 *  only, under 8 MB, multipart field "file", answered with { publicUrl }. */
export async function uploadImage(kind: "avatar" | "banner", file: File): Promise<string> {
  checkImageFile(file);
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetchWithin(`/api/upload/${kind}`, { method: "POST", body: form }, 60_000);
  } catch {
    throw new Error("Upload failed — try again.");
  }
  if (!res.ok) {
    const data = await readJson(res);
    throw new Error(
      typeof data.error === "string" && data.error !== "UNAUTHORIZED"
        ? data.error
        : `Upload failed (${res.status}) — try again.`
    );
  }
  const data = await readJson(res);
  if (typeof data.publicUrl !== "string") throw new Error("Upload failed — try again.");
  return data.publicUrl;
}

/** Copy the X profile picture into Sigma's storage (spec: "the X picture is
 *  copied into Sigma"), so the profile never hotlinks X. */
export async function copyXPicture(url: string): Promise<string> {
  let blob: Blob;
  try {
    const res = await fetchWithin(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" }, 20_000);
    if (!res.ok) throw new Error(String(res.status));
    blob = await res.blob();
  } catch {
    throw new Error("Couldn't copy your X picture. Upload it instead.");
  }
  const type = blob.type.startsWith("image/") ? blob.type : "image/jpeg";
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  return uploadImage("avatar", new File([blob], `x-picture.${ext}`, { type }));
}

/** Merge keys into the account's user_metadata. Best effort: a failure or a
 *  slow answer never holds a step up. */
export async function saveUserMeta(data: Record<string, unknown>, ms = 5000): Promise<void> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      createClient().auth.updateUser({ data }),
      new Promise((resolve) => {
        t = setTimeout(resolve, ms);
      }),
    ]);
  } catch {
    /* best effort */
  } finally {
    if (t) clearTimeout(t);
  }
}

/** The handle format the bootstrap route accepts. */
const BOOTSTRAP_HANDLE = /^[a-z0-9_]{3,20}$/;

/**
 * The end of the profile steps:
 *   1. POST /api/me/bootstrap, best effort and asked twice (the one-time account
 *      work: who invited them, following the founder). Sent the handle the
 *      account already holds, so it can never rename anyone.
 *   2. POST /api/me/onboarded: presets for a skipped picture or banner, then
 *      the durable "onboarded" flag. This one has to land; it throws if not.
 */
export async function finishOnboarding(username: string, invitedBy: string | null): Promise<void> {
  const body = JSON.stringify({ username, ...(invitedBy ? { referrer: invitedBy } : {}) });
  for (let tries = BOOTSTRAP_HANDLE.test(username) ? 2 : 0; tries > 0; tries--) {
    try {
      const res = await fetchWithin(
        "/api/me/bootstrap",
        { method: "POST", headers: { "content-type": "application/json" }, body },
        10_000
      );
      if (res.ok) break;
      const data = await readJson(res);
      console.warn("[onboarding] bootstrap did not complete — continuing", res.status, data.error);
      // A refusal is an answer; only a server in trouble is asked again.
      if (res.status < 500) break;
    } catch (err) {
      console.warn("[onboarding] bootstrap unreachable — continuing", err);
    }
  }

  let res: Response;
  try {
    res = await fetchWithin("/api/me/onboarded", { method: "POST" }, 20_000);
  } catch {
    throw new Error("Couldn't finish setting up your profile. Try again.");
  }
  if (!res.ok) throw new Error("Couldn't finish setting up your profile. Try again.");
}

/** The award page, carrying the destination. When the destination already IS
 *  the award page (it sent the account here with ?next=/welcome…), go back to
 *  it as it was, rather than pointing the award at itself. */
export function welcomeHref(next: string): string {
  const path = next.split(/[?#]/, 1)[0].replace(/\/+$/, "").toLowerCase();
  if (path === "/welcome") return next;
  return `/welcome?next=${encodeURIComponent(next)}`;
}
