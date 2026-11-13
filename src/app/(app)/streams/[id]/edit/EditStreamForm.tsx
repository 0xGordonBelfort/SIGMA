"use client";

// Client-side editor for a SCHEDULED stream. Lets the creator change the
// title, description, custom graphic, and scheduled date/time before the
// space goes live. Also exposes a "Go live now" shortcut.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2, X, Calendar, Save, Zap } from "lucide-react";
import { Input, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { apiErrorMessage, type ApiErrorBody } from "@/lib/ui/toast";

interface EditStreamFormProps {
  stream: {
    id: string;
    title: string;
    description: string | null;
    backgroundUrl: string | null;
    scheduledFor: string | null;
  };
  justCreated?: boolean;
}

/** PATCH /api/streams/[id] machine codes → readable copy. The inline error
 *  line used to print the raw code ("ONLY_SCHEDULED_CAN_GO_LIVE"). */
const STREAM_EDIT_ERRORS: Record<string, string> = {
  UNAUTHORIZED: "You've been signed out. Sign in again, then retry.",
  NOT_FOUND: "This space no longer exists.",
  FORBIDDEN: "Only the host can edit this space.",
  INVALID_BODY: "Some of these details aren't valid. Check them and try again.",
  BAD_REQUEST: "Some of these details aren't valid. Check them and try again.",
  ONLY_SCHEDULED_CAN_BE_EDITED: "This space has already started, so it can't be edited here.",
  ONLY_SCHEDULED_CAN_GO_LIVE: "This space has already started or ended.",
  ALREADY_LIVE: "This space is already live.",
};

// Pull initial date + time picker values from a UTC ISO string in the
// viewer's local timezone. Returns "" / "" if not scheduled yet.
function isoToLocalParts(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  if (isNaN(d.getTime())) return { date: "", time: "" };
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return { date: `${yyyy}-${mm}-${dd}`, time: `${hh}:${mi}` };
}

export function EditStreamForm({ stream, justCreated }: EditStreamFormProps) {
  const router = useRouter();
  const initial = isoToLocalParts(stream.scheduledFor);

  const [title, setTitle] = useState(stream.title);
  const [description, setDescription] = useState(stream.description ?? "");
  const [backgroundUrl, setBackgroundUrl] = useState(stream.backgroundUrl);
  const [scheduleDate, setScheduleDate] = useState(initial.date);
  const [scheduleTime, setScheduleTime] = useState(initial.time);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [goingLive, setGoingLive] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleBackground(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/stream-bg", {
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error(`Upload failed (HTTP ${res.status})`);
      const { publicUrl } = await res.json();
      setBackgroundUrl(publicUrl);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setError(null);

    let scheduledForIso: string | undefined;
    if (scheduleDate && scheduleTime) {
      const local = new Date(`${scheduleDate}T${scheduleTime}`);
      if (isNaN(local.getTime())) {
        setError("Pick a valid date and time.");
        return;
      }
      scheduledForIso = local.toISOString();
    }

    setSaving(true);
    let res: Response;
    try {
      res = await fetch(`/api/streams/${stream.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "edit",
          title,
          description,
          backgroundUrl: backgroundUrl ?? null,
          ...(scheduledForIso ? { scheduledFor: scheduledForIso } : {}),
        }),
      });
    } catch {
      // A network throw used to leave the button spinning forever.
      setSaving(false);
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    setSaving(false);
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
      setError(apiErrorMessage(data, STREAM_EDIT_ERRORS, "Couldn't save your changes. Try again."));
      return;
    }
    setSavedAt(Date.now());
  }

  async function goLiveNow() {
    if (!confirm("Start this space now? Followers will be notified.")) return;
    setError(null);
    setGoingLive(true);
    let res: Response;
    try {
      res = await fetch(`/api/streams/${stream.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "goLive" }),
      });
    } catch {
      setGoingLive(false);
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    setGoingLive(false);
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
      setError(apiErrorMessage(data, STREAM_EDIT_ERRORS, "Couldn't start the space. Try again."));
      return;
    }
    router.replace(`/streams/${stream.id}`);
  }

  return (
    <div className="max-w-xl mx-auto">
      <h1 className="text-2xl font-bold mb-1 inline-flex items-center gap-2">
        <Calendar size={20} />
        {justCreated ? "Space scheduled" : "Edit scheduled space"}
      </h1>
      <p className="text-sm text-ink-400 mb-6">
        {justCreated
          ? "Your space is on the timeline. Tweak details any time before it goes live."
          : "Update the title, graphic, or time. Changes are reflected on the timeline immediately."}
      </p>

      <div className="space-y-4">
        {/* Background graphic */}
        <div>
          <label className="text-sm text-ink-300 mb-1 block">
            Custom graphic
          </label>
          {backgroundUrl ? (
            <div className="relative rounded-2xl overflow-hidden border border-ink-600 aspect-[3/1] bg-ink-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={backgroundUrl}
                alt="background"
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setBackgroundUrl(null)}
                className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/70 text-white inline-flex items-center justify-center hover:bg-black"
                aria-label="Remove"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-full aspect-[3/1] rounded-2xl border border-dashed border-ink-600 hover:border-white transition flex flex-col items-center justify-center gap-2 bg-ink-800/40"
              disabled={uploading}
            >
              {uploading ? (
                <Loader2 size={20} className="animate-spin text-ink-400" />
              ) : (
                <>
                  <Camera size={20} className="text-ink-400" />
                  <span className="text-sm text-ink-400">
                    Add a background
                  </span>
                </>
              )}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={handleBackground}
          />
        </div>

        {/* Title */}
        <div>
          <label className="text-sm text-ink-300 mb-1 block">Title</label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What are we talking about?"
          />
        </div>

        {/* Description */}
        <div>
          <label className="text-sm text-ink-300 mb-1 block">Description</label>
          <Textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="A few words…"
          />
        </div>

        {/* Date + time */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm text-ink-300 mb-1 block">Date</label>
            <input
              type="date"
              value={scheduleDate}
              onChange={(e) => setScheduleDate(e.target.value)}
              className="h-11 w-full rounded-2xl bg-ink-800 border border-ink-600 px-3 text-white focus:outline-none focus:border-white transition"
            />
          </div>
          <div>
            <label className="text-sm text-ink-300 mb-1 block">Time</label>
            <input
              type="time"
              value={scheduleTime}
              onChange={(e) => setScheduleTime(e.target.value)}
              className="h-11 w-full rounded-2xl bg-ink-800 border border-ink-600 px-3 text-white focus:outline-none focus:border-white transition"
            />
          </div>
          <p className="col-span-2 text-[11px] text-ink-400">
            Times are in your local timezone (
            {Intl.DateTimeFormat().resolvedOptions().timeZone}).
          </p>
        </div>

        <div className="flex flex-col gap-2 pt-2">
          <Button
            onClick={save}
            disabled={!title || saving}
            className="w-full inline-flex items-center justify-center gap-2"
          >
            <Save size={16} />
            {saving
              ? "Saving…"
              : savedAt && Date.now() - savedAt < 4000
                ? "Saved"
                : "Save changes"}
          </Button>
          <button
            type="button"
            onClick={goLiveNow}
            disabled={goingLive}
            className="w-full h-11 rounded-2xl border border-white text-white bg-transparent font-bold text-sm hover:bg-ink-800 transition inline-flex items-center justify-center gap-2"
          >
            <Zap size={16} />
            {goingLive ? "Starting…" : "Go live now"}
          </button>
        </div>

        {error && <p className="text-red-400 text-sm">{error}</p>}
      </div>
    </div>
  );
}
