"use client";

// Two stacked widgets:
//   1. Per-type notification toggles — sent to PATCH /api/me.
//   2. Reminders list — every account the viewer has Follow.notifyOn != NONE
//      for, with a quick toggle to turn it off.
import { useState } from "react";
import Link from "next/link";
import { Bell, BellOff } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";

type NotifyOn = "NONE" | "POSTS" | "POSTS_AND_REPLIES";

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

const PREF_LABELS: { key: keyof NotifPrefs; title: string; sub: string }[] = [
  {
    key: "notifLikes",
    title: "Likes",
    sub: "When someone likes your post.",
  },
  {
    key: "notifComments",
    title: "Comments",
    sub: "When someone replies to your post.",
  },
  {
    key: "notifReposts",
    title: "Reposts",
    sub: "When someone reposts you.",
  },
  {
    key: "notifQuotes",
    title: "Quote posts",
    sub: "When someone quote-posts you.",
  },
  {
    key: "notifMentions",
    title: "Mentions",
    sub: "When someone tags you in a post or reply.",
  },
  {
    key: "notifFollowsLive",
    title: "Live spaces from people you follow",
    sub: "When a follow goes live with a space.",
  },
  {
    key: "notifNewFollower",
    title: "New followers",
    sub: "When someone starts following you.",
  },
];

export function NotificationsSettings({
  prefs: initialPrefs,
  reminders: initialReminders,
}: {
  prefs: NotifPrefs;
  reminders: ReminderRow[];
}) {
  const [prefs, setPrefs] = useState(initialPrefs);
  const [reminders, setReminders] = useState(initialReminders);

  async function togglePref(key: keyof NotifPrefs) {
    const next = !prefs[key];
    setPrefs({ ...prefs, [key]: next });
    // Mirrors setReminder below: AWAIT the response and revert unless it is
    // ok. A bare .catch() only fires on a network throw, and /api/me answers
    // 400 INVALID_BODY / 401 on an expired session — both RESOLVE, so the
    // switch stayed in its new position and silently reverted on next load.
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [key]: next }),
      });
      if (!res.ok) setPrefs((p) => ({ ...p, [key]: !next }));
    } catch {
      setPrefs((p) => ({ ...p, [key]: !next }));
    }
  }

  async function setReminder(username: string, notifyOn: NotifyOn) {
    const prev = reminders;
    setReminders((rs) =>
      rs
        .map((r) => (r.username === username ? { ...r, notifyOn } : r))
        // Drop the row if user turned it off — frees up the list.
        .filter((r) => r.notifyOn !== "NONE")
    );
    const res = await fetch(`/api/users/${username}/follow`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notifyOn }),
    });
    if (!res.ok) setReminders(prev);
  }

  return (
    <div className="space-y-6">
      {/* Pref toggles */}
      <section>
        <h3 className="font-bold text-sm uppercase tracking-wider text-ink-300 mb-3">
          Notification preferences
        </h3>
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700">
          {PREF_LABELS.map(({ key, title, sub }) => (
            <ToggleRow
              key={key}
              title={title}
              subtitle={sub}
              checked={prefs[key]}
              onChange={() => togglePref(key)}
            />
          ))}
        </div>
      </section>

      {/* Reminders list */}
      <section id="reminders" className="scroll-mt-16">
        <h3 className="font-bold text-sm uppercase tracking-wider text-ink-300 mb-3">
          Reminders
        </h3>
        <p className="text-xs text-ink-400 mb-3">
          Specific accounts you've asked to be notified about. Turn off the
          bell to stop reminders.
        </p>
        {reminders.length === 0 ? (
          <div className="rounded-2xl border border-ink-600 px-4 py-8 text-center text-ink-400 text-sm">
            No reminders yet — open any profile and tap the bell to enable.
          </div>
        ) : (
          <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700">
            {reminders.map((r) => (
              <ReminderListRow
                key={r.id}
                row={r}
                onSet={(notifyOn) => setReminder(r.username, notifyOn)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ToggleRow({
  title,
  subtitle,
  checked,
  onChange,
}: {
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex items-center gap-4 px-4 py-3 cursor-pointer">
      <div className="flex-1 min-w-0">
        <div className="font-bold text-sm">{title}</div>
        <div className="text-xs text-ink-400">{subtitle}</div>
      </div>
      <button
        type="button"
        onClick={onChange}
        aria-pressed={checked}
        className={
          // before: = invisible hit area (≈60x40) around the 44x24 pill.
          "relative h-6 w-11 rounded-full border transition shrink-0 before:absolute before:-inset-x-2 before:-inset-y-2 before:content-[''] " +
          (checked
            ? "bg-white border-white"
            : "bg-transparent border-ink-500")
        }
      >
        <span
          className={
            "absolute top-0.5 h-5 w-5 rounded-full transition " +
            (checked ? "left-5 bg-black" : "left-0.5 bg-ink-300")
          }
        />
      </button>
    </label>
  );
}

function ReminderListRow({
  row,
  onSet,
}: {
  row: ReminderRow;
  onSet: (notifyOn: NotifyOn) => void;
}) {
  const isOn = row.notifyOn !== "NONE";
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <Link
        href={`/profile/${row.username}`}
        className="flex items-center gap-3 flex-1 min-w-0 hover:opacity-80 transition"
      >
        <Avatar
          src={row.avatarUrl}
          alt={row.username}
          size={36}
          className="!rounded-xl"
        />
        <div className="min-w-0">
          <div className="font-bold truncate">
            {row.displayName ?? row.username}
          </div>
          <div className="text-xs text-ink-400 truncate">@{row.username}</div>
        </div>
      </Link>
      <div className="flex items-center gap-1">
        <Pill
          label="Posts"
          active={row.notifyOn === "POSTS"}
          onClick={() => onSet("POSTS")}
        />
        <Pill
          label="+ replies"
          active={row.notifyOn === "POSTS_AND_REPLIES"}
          onClick={() => onSet("POSTS_AND_REPLIES")}
        />
        <button
          type="button"
          onClick={() => onSet("NONE")}
          className="h-8 w-8 rounded-full border border-ink-500 text-ink-300 hover:bg-ink-800 inline-flex items-center justify-center"
          aria-label="Turn off"
        >
          {isOn ? <Bell size={14} /> : <BellOff size={14} />}
        </button>
      </div>
    </div>
  );
}

function Pill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        "h-8 px-2.5 rounded-full text-[11px] font-bold transition border " +
        (active
          ? "bg-white text-black border-white"
          : "bg-transparent text-ink-200 border-ink-600 hover:bg-ink-800")
      }
    >
      {label}
    </button>
  );
}
