"use client";

// Settings → Notifications, without its looks: the switch for each kind of alert, and the accounts
// the reader asked to hear from. The desktop's card (NotificationsSettings.tsx) and the phone's
// drawer (components/settings/phone/Notifications.tsx) draw the same one.

import { useState } from "react";

export type NotifyOn = "NONE" | "POSTS" | "POSTS_AND_REPLIES";

export interface NotifPrefs {
  notifLikes: boolean;
  notifComments: boolean;
  notifReposts: boolean;
  notifQuotes: boolean;
  notifMentions: boolean;
  notifFollowsLive: boolean;
  notifNewFollower: boolean;
}

export interface ReminderRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  notifyOn: NotifyOn;
}

/** `ask` is what a save is sent with: a practice run on the phone hands in one that sends nothing. */
export function useNotifSettings(initialPrefs: NotifPrefs, initialReminders: ReminderRow[], ask: typeof fetch = fetch) {
  const [prefs, setPrefs] = useState(initialPrefs);
  const [reminders, setReminders] = useState(initialReminders);
  /** The last switch went back: it could not be saved. */
  const [failed, setFailed] = useState(false);

  // AWAIT the response and put the switch back unless it is ok. A bare .catch() only fires on a
  // network throw, and both routes answer 400 INVALID_BODY / 401 on an expired session: those
  // RESOLVE, so the switch stayed in its new position and silently reverted on next load.
  async function patch(url: string, body: object): Promise<boolean> {
    setFailed(false);
    const ok = await ask(url, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(
      (res) => res.ok,
      () => false
    );
    if (!ok) setFailed(true);
    return ok;
  }

  async function togglePref(key: keyof NotifPrefs) {
    const next = !prefs[key];
    setPrefs((p) => ({ ...p, [key]: next }));
    if (!(await patch("/api/me", { [key]: next }))) setPrefs((p) => ({ ...p, [key]: !next }));
  }

  /** One that is turned off stays here as NONE: whoever draws the list says whether it still shows. */
  async function setReminder(username: string, notifyOn: NotifyOn) {
    const was = reminders.find((r) => r.username === username)?.notifyOn ?? "NONE";
    const put = (to: NotifyOn) => setReminders((rs) => rs.map((r) => (r.username === username ? { ...r, notifyOn: to } : r)));
    put(notifyOn);
    if (!(await patch(`/api/users/${username}/follow`, { notifyOn }))) put(was);
  }

  return { prefs, reminders, failed, togglePref, setReminder };
}
