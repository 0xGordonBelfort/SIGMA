// Who invited somebody, as the step asks it: what may stand in the field, and who
// that is. Pure, so invite.check.ts can hold it.

/** The person behind an @handle or a code, as GET /api/referrals/validate names them. */
export interface Inviter {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** A code is a generated id, a handle at most 20 letters: bootstrap takes 40. */
const MAX = 40;

/**
 * What was typed or pasted, as the routes take it: an @handle or a code. A whole link
 * gives what is in it, an invite link its code and a profile's its handle.
 */
export function cleanInvite(value: string): string {
  const inLink = /[?&]ref=([^&#\s]+)/i.exec(value) ?? /\/profile\/([^/?#\s]+)/i.exec(value);
  let v = value.trim();
  if (inLink) {
    try {
      v = decodeURIComponent(inLink[1]);
    } catch {
      v = inLink[1];
    }
  }
  const at = v.startsWith("@") ? "@" : "";
  return (at + v.replace(/[^A-Za-z0-9_-]/g, "")).slice(0, MAX);
}

/** Nothing to look up: an empty field, or only the "@" of a handle to come. */
export const isBlank = (value: string): boolean => value === "" || value === "@";

/** The field already names this person. */
export function names(value: string, person: Inviter | null): boolean {
  return person !== null && value.replace(/^@/, "").toLowerCase() === person.username.toLowerCase();
}
