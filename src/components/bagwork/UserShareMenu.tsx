"use client";

// Bag Work — kebab share menu for a PERSON row (Top Earners / Recent
// payouts): Post · Quote Post · React · Send via DM · Pin to Live Room. Same
// primitives as BountyShareMenu (ItemActionsMenu + useShareDM + a quote
// composer), lazy-armed so rail rows stay cheap. Safe inside a <Link>:
// every trigger stops propagation.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, PenSquare, Quote, PictureInPicture2, Send, Radio, X } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { Avatar } from "@/components/ui/Avatar";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { makeReactionSource } from "@/lib/reaction-sources";

// Mirrors ItemActionsMenu's own trigger (h-7 w-7, icon 15, ink-400) so the
// swap from unarmed → armed causes zero layout shift in the rail row.
const TRIGGER_CLASS =
  "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white";

export interface ShareUser {
  username: string;
  avatarUrl: string | null;
  /** One-line context, e.g. "Top earner · ◎ 42.8" or "+$180 payout". */
  context: string;
}

function profileUrl(username: string) {
  return typeof window !== "undefined" ? `${window.location.origin}/profile/${username}` : `/profile/${username}`;
}
function shareLine(u: ShareUser) {
  return `🏆 @${u.username} — ${u.context} on BAGWORK`;
}

export function UserShareMenu({ user }: { user: ShareUser }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button
        type="button"
        aria-label={`Share @${user.username}`}
        title="Share"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setArmed(true);
        }}
        className={TRIGGER_CLASS}
      >
        <MoreVertical size={15} />
      </button>
    );
  }
  return <ActiveMenu user={user} />;
}

function ActiveMenu({ user }: { user: ShareUser }) {
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteOpen, setQuoteOpen] = useState(false);
  // Clip Studio in reaction mode over this earner (state-held: the studio
  // keys its reset on this reference).
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    wrapRef.current?.querySelector("button")?.click();
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  function flash(msg: string) {
    setNotice(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 2600);
  }

  async function postToFeed() {
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: `${shareLine(user)}\n${profileUrl(user.username)}` }),
      });
      flash(res.ok ? "Posted to your feed" : "Couldn't post. Try again.");
    } catch {
      flash("Couldn't post. Try again.");
    }
  }

  function sendDM() {
    shareViaDM({
      title: `@${user.username}`,
      subtitle: user.context,
      avatarUrl: user.avatarUrl ?? undefined,
      message: `Check out @${user.username} — ${user.context} on BAGWORK\n${profileUrl(user.username)}`,
    });
  }

  async function pinToRoom() {
    // Same stopgap as BountyShareMenu: no room-content pin endpoint exists
    // yet, so copy a paste-ready share line. Swap to the real pin action
    // when the Live Room content-slot endpoint lands.
    try {
      await navigator.clipboard.writeText(`${shareLine(user)}\n${profileUrl(user.username)}`);
      flash("Copied — pin it in your Live Room");
    } catch {
      flash("Couldn't copy the link.");
    }
  }

  function openReact() {
    setReactSource(
      makeReactionSource({
        id: `bagwork-user-${user.username}`,
        title: `@${user.username}`,
        postText: shareLine(user),
        author: { username: user.username, avatarUrl: user.avatarUrl },
      })
    );
  }

  const actions = [
    { label: "Post", icon: PenSquare, onClick: postToFeed },
    { label: "Quote Post", icon: Quote, onClick: () => setQuoteOpen(true) },
    { label: "React", icon: PictureInPicture2, onClick: openReact },
    { label: "Send via DM", icon: Send, onClick: sendDM },
    { label: "Pin to Live Room", icon: Radio, onClick: pinToRoom },
  ];

  return (
    <>
      <span
        ref={wrapRef}
        className="contents"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <ItemActionsMenu label={`@${user.username}`} actions={actions} dense />
      </span>
      {quoteOpen ? <UserQuoteModal user={user} onClose={() => setQuoteOpen(false)} onDone={() => flash("Quote posted")} /> : null}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
      {dmModal}
      {notice
        ? createPortal(
            <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[320] flex justify-center px-4" role="status">
              <div className="rounded-full border border-ink-700 bg-ink-800 px-4 py-2 text-sm font-semibold text-white shadow-2xl">
                {notice}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}

function UserQuoteModal({ user, onClose, onDone }: { user: ShareUser; onClose: () => void; onDone: () => void }) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit() {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      // /api/posts caps body at 500 chars — budget the comment around the tail.
      const tail = `${shareLine(user)}\n${profileUrl(user.username)}`;
      const comment = body.trim().slice(0, Math.max(0, 500 - tail.length - 2));
      const text = `${comment ? `${comment}\n\n` : ""}${tail}`;
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      if (!res.ok) throw new Error("post failed");
      onDone();
      onClose();
    } catch {
      setError("Couldn't post that. Please try again.");
      setSending(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-start justify-center bg-black/70 p-4 pt-[10vh] backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Quote @${user.username}`}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
          <h2 className="text-sm font-bold text-white">Quote this earner</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
        <div className="p-4">
          <textarea
            autoFocus
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={320}
            rows={3}
            placeholder="Add a comment…"
            className="w-full resize-none rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white/25 focus:outline-none"
          />
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/60 p-3">
            <Avatar src={user.avatarUrl} alt={user.username} size={36} className="shrink-0 ring-1 ring-ink-700" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-bold text-white">@{user.username}</div>
              <div className="truncate text-[11px] text-ink-400">{user.context}</div>
            </div>
          </div>
          {error ? <p className="mt-2 text-xs font-medium text-rose-300">{error}</p> : null}
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={submit}
              disabled={sending}
              className="inline-flex items-center gap-2 rounded-2xl bg-green-500 px-5 py-2 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.98] disabled:opacity-60"
            >
              {sending ? "Posting…" : "Post"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
