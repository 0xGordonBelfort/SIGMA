"use client";

// Global "create post" modal. Triggered via the global QuoteCompose context —
// `openCompose` (the left-nav "Create Post" item + mobile bottom-nav Σ button)
// for a fresh post, or `openQuoteModal` for quote-replies.
//
// Close behavior:
//   - Tapping the bordered Sigma button (top-left) follows the same
//     dirty-check as the backdrop click. If the body is empty AND no
//     media is attached the modal closes immediately. Otherwise an
//     inline confirmation sheet slides up offering two outcomes:
//       Delete post   → discard everything and close
//       Save to drafts → persist as a draft via /api/drafts (see TODO)
//
// Drafts backend isn't implemented yet — `saveDraft()` only stubs the
// call. When the API ships (Prisma `Post.isDraft` flag or a dedicated
// Draft table), wire the fetch where the comment indicates.

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ImagePlus,
  Film,
  Globe2,
  Loader2,
  Quote,
  Save,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { LaunchCueCard } from "@/components/launchpad/LaunchCueCard";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";

interface CreatePostModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: () => void;
  /** When set, modal is in "quote post" mode and embeds this post. */
  quotedPost?: PostCardData | null;
  /** When set, the modal quotes a TOKEN — embeds the launch as a Q-card
   *  preview and posts with `quotedLaunchMint`, so the timeline renders
   *  the token Q-card (LaunchCueCard). */
  quotedLaunch?: FakeSigmaLaunch | null;
  /** When set, prefills the composer with an existing draft so the
   *  user can finish + post (or re-save). The /drafts page wires this
   *  prop when the user taps a saved draft. */
  initialDraft?: { id: string; body: string } | null;
}

interface PendingMedia {
  file: File;
  preview: string;
  kind: "image" | "video";
}

/**
 * Where the post gets published.
 *   • EVERYONE  — the user's main timeline (followers' For You feeds)
 *   • CLIPS     — the platform Clips reel
 *   • COMMUNITIES — into one of the user's joined communities
 *
 * The selection is included in the submit payload, but the server
 * routing logic isn't wired up yet — the API still treats every post
 * as Timeline. Once the Clips + Communities publishing endpoints land
 * the selection drives where the row lives.
 */
type PostAudience = "EVERYONE" | "CLIPS" | "COMMUNITIES";

const AUDIENCE_OPTIONS: {
  id: PostAudience;
  label: string;
  hint: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}[] = [
  {
    id: "EVERYONE",
    label: "Everyone",
    hint: "Timeline · followers' feeds",
    icon: Globe2,
  },
  { id: "CLIPS", label: "Clips", hint: "Platform Clips reel", icon: Film },
  {
    id: "COMMUNITIES",
    label: "Communities",
    hint: "Pick a community to post into",
    icon: Users,
  },
];

export function CreatePostModal({
  open,
  onClose,
  onCreated,
  quotedPost,
  quotedLaunch,
  initialDraft,
}: CreatePostModalProps) {
  const [body, setBody] = useState("");
  const [media, setMedia] = useState<PendingMedia[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Confirmation sheet state — shown when the user taps the Sigma /
  // backdrop with content present. Both "Delete post" and "Save to
  // drafts" are independent terminal actions.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  // Audience picker — defaults to "Everyone" (the user's timeline).
  // Selection rides along in the submit payload as `audience`.
  const [audience, setAudience] = useState<PostAudience>("EVERYONE");
  const [audienceOpen, setAudienceOpen] = useState(false);
  const audienceRootRef = useRef<HTMLDivElement>(null);

  // Click-outside / Esc closes the audience dropdown.
  useEffect(() => {
    if (!audienceOpen) return;
    function onPointer(e: PointerEvent) {
      if (
        audienceRootRef.current &&
        !audienceRootRef.current.contains(e.target as Node)
      ) {
        setAudienceOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setAudienceOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [audienceOpen]);

  useEffect(() => {
    if (!open) {
      setBody("");
      setMedia([]);
      setError(null);
      setConfirmOpen(false);
      setAudience("EVERYONE");
      setAudienceOpen(false);
    } else if (initialDraft) {
      // Editing an existing draft → prefill the body. Media is not yet
      // round-tripped through drafts (see TODO in saveDraft).
      setBody(initialDraft.body);
    }
  }, [open, initialDraft]);

  if (!open) return null;

  // True whenever the user has typed anything OR attached media. Drives
  // the close-confirmation flow — empty composers close cleanly.
  const isDirty = body.trim().length > 0 || media.length > 0;

  /** Single entry point for every "close" gesture (Sigma button or
   *  backdrop click). Empty composer closes immediately; otherwise the
   *  confirmation sheet takes over and the user picks Delete vs Save. */
  function attemptClose() {
    if (!isDirty) {
      onClose();
      return;
    }
    setConfirmOpen(true);
  }

  /** Hard-discard path from the confirmation sheet. */
  function discard() {
    setConfirmOpen(false);
    onClose();
  }

  /** Save-to-drafts path from the confirmation sheet.
   *
   *  TODO: Backend draft logic hooks in here.
   *  Replace the in-memory stub below with a real call once the
   *  Drafts API ships. Suggested shape:
   *
   *    await fetch("/api/drafts", {
   *      method: initialDraft ? "PATCH" : "POST",
   *      headers: { "content-type": "application/json" },
   *      body: JSON.stringify({
   *        id: initialDraft?.id,
   *        body: body.trim() || null,
   *        media: <upload first, then attach urls>,
   *        quotedPostId: quotedPost?.id ?? null,
   *      }),
   *    });
   *
   *  Schema: either a new `Draft` table (recommended — keeps Post
   *  semantics clean) or a `Post.isDraft Boolean @default(false)` flag
   *  with `Post.publishedAt DateTime?`. Drafts table is preferred so
   *  the timeline / feed queries don't need a `where: { isDraft: false }`
   *  filter on every read.
   */
  async function saveDraft() {
    setSavingDraft(true);
    try {
      // --- BACKEND HOOK ---
      // Replace this no-op with a fetch to /api/drafts when the
      // Drafts API is implemented. For now we just close the modal
      // so the frontend flow can be validated end-to-end.
      await new Promise((r) => setTimeout(r, 250)); // simulate latency
      // ---------------------
      setConfirmOpen(false);
      onClose();
    } finally {
      setSavingDraft(false);
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files) return;
    const next: PendingMedia[] = [];
    for (const file of Array.from(files)) {
      if (media.length + next.length >= 4) break;
      const kind: "image" | "video" = file.type.startsWith("video/")
        ? "video"
        : "image";
      next.push({ file, preview: URL.createObjectURL(file), kind });
    }
    setMedia((m) => [...m, ...next]);
  }

  function removeMedia(idx: number) {
    setMedia((m) => m.filter((_, i) => i !== idx));
  }

  async function submit() {
    // Quote posts (a quoted post OR a token Q-card) are content-bearing
    // on their own, so an empty comment is allowed for those.
    if (
      !body.trim() &&
      media.length === 0 &&
      !quotedPost &&
      !quotedLaunch
    ) {
      return setError("Add some text or media.");
    }
    setSubmitting(true);
    setError(null);
    try {
      // 1. Upload any media to S3 via presigned URLs
      const uploadedMedia: { url: string; kind: string }[] = [];
      for (const m of media) {
        const form = new FormData();
        form.append("file", m.file);
        const res = await fetch("/api/upload/post-media", {
          method: "POST",
          body: form,
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(
            data.error ?? `Media upload failed (${res.status})`
          );
        }
        const { publicUrl } = await res.json();
        uploadedMedia.push({ url: publicUrl, kind: m.kind });
      }

      // 2. Create the post
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: body.trim() || null,
          media: uploadedMedia,
          quotedPostId: quotedPost?.id ?? null,
          quotedLaunchMint: quotedLaunch?.mint ?? null,
          // Where to publish — drives Timeline / Clips / Communities
          // routing once those endpoints land. The current /api/posts
          // handler ignores this field and still treats every post as
          // a Timeline entry; it's persisted on the wire so the
          // server can switch on it without another client round-trip
          // when the routing logic ships.
          audience,
          // TODO: when drafts ship, also pass `draftId: initialDraft?.id`
          // so the API can mark the source draft as posted/deleted.
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to post");
      }
      onCreated?.();
      onClose();
      // Reload the feed (simple approach)
      if (typeof window !== "undefined") window.location.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-start justify-center pt-10 px-4"
      onClick={(e) => e.target === e.currentTarget && attemptClose()}
    >
      <div className="@container relative w-full max-w-xl bg-ink-800 border border-ink-600 rounded-2xl">
        <div className="flex items-center justify-between p-3 border-b border-ink-600">
          <div className="flex items-center gap-2 min-w-0">
            {/* Bare SigmaMark — the wrapping circle/border frame is
                gone, just the logo by itself at the same 36px size
                the wrapping button used to occupy. Click still routes
                through attemptClose() so the dirty-check confirmation
                runs when there's unsaved content. */}
            <button
              onClick={attemptClose}
              className="inline-flex items-center justify-center transition hover:opacity-80 active:opacity-90"
              aria-label="Close"
              title="Close"
            >
              <SigmaMark size={36} />
            </button>

            {/* Audience dropdown — picks where the post is published.
                Defaults to "Everyone" (Timeline). Click → popover
                with the three destinations. The selection rides
                along in the submit payload as `audience`. */}
            <div className="relative" ref={audienceRootRef}>
              <button
                type="button"
                onClick={() => setAudienceOpen((v) => !v)}
                aria-expanded={audienceOpen}
                aria-haspopup="listbox"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-ink-500 hover:border-white text-white text-sm font-bold transition"
              >
                {(() => {
                  const sel =
                    AUDIENCE_OPTIONS.find((o) => o.id === audience) ??
                    AUDIENCE_OPTIONS[0];
                  const Icon = sel.icon;
                  return (
                    <>
                      <Icon size={13} className="text-ink-300" />
                      {sel.label}
                      <ChevronDown size={13} className="text-ink-300" />
                    </>
                  );
                })()}
              </button>
              {audienceOpen && (
                <div
                  role="listbox"
                  className="absolute z-50 left-0 top-11 min-w-[240px] rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1.5"
                >
                  {AUDIENCE_OPTIONS.map((o) => {
                    const Icon = o.icon;
                    const active = o.id === audience;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setAudience(o.id);
                          setAudienceOpen(false);
                        }}
                        className={
                          "w-full text-left px-3 py-2.5 hover:bg-ink-800 transition flex items-start gap-2.5 " +
                          (active ? "bg-ink-800/50" : "")
                        }
                      >
                        <Icon
                          size={15}
                          className={active ? "text-white mt-0.5" : "text-ink-300 mt-0.5"}
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-bold text-white">
                            {o.label}
                          </span>
                          <span className="block text-[11px] text-ink-400 leading-snug mt-0.5">
                            {o.hint}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Save to Drafts (secondary, ghost) + Post (primary)
              sit side-by-side on the right of the header so the
              user can pick "publish now" vs "stash for later"
              without leaving the composer. Save to Drafts shares
              the same disabled rule as Post — saving an empty
              draft would just create noise. */}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={saveDraft}
              disabled={
                savingDraft ||
                submitting ||
                (!body.trim() && media.length === 0)
              }
            >
              {savingDraft ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Saving…
                </>
              ) : (
                "Save to Drafts"
              )}
            </Button>
            <Button
              size="sm"
              onClick={submit}
              disabled={
                submitting ||
                savingDraft ||
                (!body.trim() && media.length === 0)
              }
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Posting…
                </>
              ) : (
                "Post"
              )}
            </Button>
          </div>
        </div>

        <div className="p-4">
          {(quotedPost || quotedLaunch) && (
            <div className="mb-2 inline-flex items-center gap-1 text-xs text-ink-400">
              <Quote size={12} />
              {quotedLaunch
                ? `Quoting $${quotedLaunch.ticker}`
                : `Quoting @${quotedPost?.author.username}`}
            </div>
          )}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              quotedPost || quotedLaunch
                ? "Add a comment…"
                : "What's happening on Sigma?"
            }
            rows={quotedPost || quotedLaunch ? 3 : 4}
            maxLength={500}
            className="w-full bg-transparent text-white text-lg placeholder:text-ink-400 focus:outline-none resize-none"
          />

          {/* Quoted post embedded preview */}
          {quotedPost && <PostCard post={quotedPost} embedded />}
          {/* Quoted token — the Q-card preview the timeline will render */}
          {quotedLaunch && (
            <div className="mt-1">
              <LaunchCueCard launch={quotedLaunch} compact />
            </div>
          )}

          {media.length > 0 && (
            <div className="mt-3 grid grid-cols-1 @[440px]:grid-cols-2 gap-2">
              {media.map((m, i) => (
                <div key={i} className="relative rounded-xl overflow-hidden border border-ink-600 bg-ink-800 aspect-video">
                  {m.kind === "video" ? (
                    <video src={m.preview} controls className="w-full h-full object-cover" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.preview} alt="" className="w-full h-full object-cover" />
                  )}
                  <button
                    type="button"
                    onClick={() => removeMedia(i)}
                    className="absolute top-1 right-1 h-7 w-7 rounded-full bg-black/70 text-white inline-flex items-center justify-center hover:bg-black"
                    aria-label="Remove"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        </div>

        <div className="px-4 py-3 border-t border-ink-600 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                if (fileRef.current) {
                  fileRef.current.accept = "image/*";
                  fileRef.current.click();
                }
              }}
              className="h-9 w-9 rounded-full text-white hover:bg-ink-700 inline-flex items-center justify-center"
              aria-label="Add image"
              disabled={media.length >= 4}
            >
              <ImagePlus size={18} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (fileRef.current) {
                  fileRef.current.accept = "video/*";
                  fileRef.current.click();
                }
              }}
              className="h-9 w-9 rounded-full text-white hover:bg-ink-700 inline-flex items-center justify-center"
              aria-label="Add video"
              disabled={media.length >= 4}
            >
              <Film size={18} />
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
          <span className="text-xs text-ink-400">{body.length}/500</span>
        </div>

        {/* Inline confirmation sheet — slides up over the modal content
            when the user taps Sigma / backdrop with unsaved work. Two
            terminal options: Delete (hard discard) or Save to drafts.
            Tap outside or Cancel returns to the composer. */}
        {confirmOpen && (
          <div
            className="absolute inset-0 z-10 rounded-2xl bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
            onClick={(e) =>
              e.target === e.currentTarget && setConfirmOpen(false)
            }
          >
            <div className="w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl overflow-hidden">
              <div className="px-5 pt-5 pb-3">
                <div className="text-base font-bold text-white">
                  Save your post?
                </div>
                <p className="text-[12px] text-ink-400 leading-relaxed mt-1">
                  You can save what you've written as a draft and come
                  back to finish it later, or discard everything.
                </p>
              </div>
              <div className="border-t border-ink-700">
                <button
                  type="button"
                  onClick={saveDraft}
                  disabled={savingDraft}
                  className="w-full px-5 py-3 text-left flex items-center gap-2.5 hover:bg-ink-800/60 transition disabled:opacity-50 border-b border-ink-700"
                >
                  {savingDraft ? (
                    <Loader2 size={14} className="animate-spin text-ink-300" />
                  ) : (
                    <Save size={14} className="text-white" />
                  )}
                  <span className="text-sm font-bold text-white">
                    Save to drafts
                  </span>
                </button>
                <button
                  type="button"
                  onClick={discard}
                  className="w-full px-5 py-3 text-left flex items-center gap-2.5 hover:bg-red-500/10 transition border-b border-ink-700"
                >
                  <Trash2 size={14} className="text-red-300" />
                  <span className="text-sm font-bold text-red-300">
                    Delete post
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  className="w-full px-5 py-3 text-left text-sm text-ink-300 hover:bg-ink-800/60 transition"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
