// What the saves of these pages are handed to on a practice run (token/phone/practice) in place of the
// real thing: every drawer can be walked to its end, and nothing is sent.

import type { AuthSession } from "@/app/(app)/settings/usePasswordSessions";

/** As long as a save takes. */
export const nap = () => new Promise<void>((done) => window.setTimeout(done, 900));

/** A yes, with whatever else the answer says of what was sent. */
export const pretend = (more: (sent: Record<string, string>) => object = () => ({})): typeof fetch => {
  return async (_at, init) => {
    await nap();
    return Response.json({ ok: true, ...more(JSON.parse(String(init?.body ?? "{}"))) });
  };
};

const yes = () => nap().then(() => ({ error: null }));
export const pretendSession = (): AuthSession => ({ updateUser: yes, signOut: yes });
