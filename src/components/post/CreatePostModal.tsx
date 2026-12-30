"use client";

// Global "create post" modal — the Clip Studio-generation redesign.
//
// Triggered via the global QuoteCompose context — `openCompose` (the
// left-nav "Create Post" item + mobile bottom-nav Σ button) for a fresh
// post, or `openQuoteModal` for quote-replies.
//
// Layout follows the Clip Studio grammar: slim header (Σ close + title/
// context + audience chip) → composer canvas (textarea, quoted embeds,
// media grid) → tool dock (Image · Video · React-when-quoting) → footer
// (Save to Drafts ghost + glowing Σ Post CTA). Every mechanic of the
// previous modal is preserved:
//   • dirty-check close → confirmation sheet (Save to drafts / Delete /
//     Cancel); drafts persist to PostDraft (/api/drafts) — text + quote refs
//   • audience picker (Everyone / Subscribers-only) rides the payload
//   • up to 4 media, uploaded via /api/upload/post-media, then
//     POST /api/posts { body, media, quotedPostId, quotedLaunchMint,
//     audience } → onCreated(post) → close → `sigma:post-created` window
//     event (FeedTabs prepends it; no page reload — see submit())
//   • quote modes: quotedPost (embedded PostCard) / quotedLaunch
//     (LaunchCueCard Q-card); draft prefill via initialDraft
//
// New in this generation:
//   • React dock action (quote-post mode only): opens the Clip Studio in
//     reaction mode over the quoted post — camera green-screen/PiP, the
//     same system clips use — instead of a text quote.
//   • Under 1024px it is a drawer (post/phone/PostDrawer): the same post,
//     the same rules, the phone's look. There a position of the author's own
//     can go in it, and then it is posted as a thesis (post/phone/sendHeld).
//   • Fixed: quote-only submits (no text/media) were allowed by
//     validation but blocked by the CTA's disabled rule.

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  FileText,
  Film,
  Globe2,
  ImagePlus,
  Loader2,
  Lock,
  PictureInPicture2,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { PostDrawer } from "@/components/post/phone/PostDrawer";
import { sendHeld, THESIS_MAX, type HeldPick } from "@/components/post/phone/sendHeld";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { QUOTE_BLOCKED_MESSAGE } from "@/components/post/repostFailure";
import { practiceOn } from "@/components/token/phone/practice";
import { handToFeed } from "@/components/token/phone/sendThesis";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { TimelineLaunchCard } from "@/components/cuecards/TimelineCueCards";
import { reactionSourceFromPost } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/ui/toast";

interface CreatePostModalProps {
  open: boolean;
  onClose: () => void;
  /** Fired with the created post, already in PostCardData shape. Callers
   *  that ignore the argument (`() => …`) keep working. */
  onCreated?: (post: PostCardData | null) => void;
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
  /** Prefill the composer body WITHOUT draft semantics (no PATCH target)
   *  — e.g. a market share text from the cue-card ⋮ Quote Post, which
   *  has no quotable launch to embed. Ignored when initialDraft is set. */
  initialBody?: string | null;
  /** Fired with the saved draft row after "Save to drafts" succeeds (POST
   *  creates it, PATCH re-saves `initialDraft`). The /drafts list uses it to
   *  show the new text and "Saved just now" without a reload. */
  onDraftSaved?: (draft: SavedDraft) => void;
}

/** A PostDraft row as /api/drafts answers it (dates as ISO strings). */
export interface SavedDraft {
  id: string;
  body: string | null;
  quotedPostId: string | null;
  quotedLaunchMint: string | null;
  updatedAt: string;
}

interface PendingMedia {
  file: File;
  preview: string;
  kind: "image" | "video";
}

const BODY_MAX = 500;
const MEDIA_MAX = 4;

/**
 * Where the post gets published.
 *   • EVERYONE  — the user's main timeline (followers' For You feeds)
 *   • CLIPS     — the platform Clips reel
 *   • COMMUNITIES — into one of the user's joined communities
 *   • SUBSCRIBERS — the timeline, CONTENT locked to the author's paid
 *     subscribers (creator subs, phase 3). Only offered when the
 *     author's creator subscriptions are enabled; maps to
 *     { audience: "EVERYONE", contentAudience: "SUBSCRIBERS" } in the
 *     submit payload (destination vs readability are separate axes).
 *   • DRAFT — NOT published at all: the primary CTA becomes "Save draft"
 *     and routes to /api/drafts (the same store the footer button and the
 *     close-confirmation sheet write to). Never reaches POST /api/posts.
 *
 * The destination selection is included in the submit payload, but the
 * server routing logic isn't wired up yet — the API still treats every
 * post as Timeline. contentAudience IS live server-side. Until the
 * routing ships the picker only OFFERS Everyone / Subscribers-only:
 * Clips/Communities stay in the union so the options can return
 * without churn, but showing them published the post somewhere other
 * than promised (a "Clips" post never reached the reel, and
 * "Communities" never had its picker step).
 */
type PostAudience =
  | "EVERYONE"
  | "CLIPS"
  | "COMMUNITIES"
  | "SUBSCRIBERS"
  | "DRAFT";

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
  // Clips / Communities destinations are HIDDEN until the server
  // actually routes on `audience` (see the PostAudience doc above).
  {
    id: "SUBSCRIBERS",
    label: "Subscribers only",
    hint: "Locked to your paid subscribers",
    icon: Lock,
  },
  // DRAFT is a DESTINATION, not a visibility: picking it swaps the primary
  // CTA from Post to Save draft and routes to /api/drafts (the same store
  // the footer's "Save to Drafts" and the close-confirmation sheet use), so
  // nothing is published. Listed here because this chip is where users look
  // to decide where a post goes.
  {
    id: "DRAFT",
    label: "Save as draft",
    hint: "Private · finish it later in Drafts",
    icon: FileText,
  },
];

/**
 * POST /api/posts answers with SCREAMING_SNAKE error CODES, not prose —
 * "NOT_FOUND", "UNAUTHORIZED", "INVALID_BODY", "CREATOR_SUBS_NOT_ENABLED".
 * The submit handler used to `throw new Error(data.error ?? …)` and the catch
 * paints that string straight into the rose error line, so a failed quote
 * showed the user the literal token `NOT_FOUND`.
 *
 * NOT_FOUND specifically is the one a beta tester hits: the route validates
 * `quotedPostId` before anything else and 404s when the quoted post has no
 * row — which, with NEXT_PUBLIC_DEMO_MODE=1, is every fixture in the seeded
 * timeline. (The Quote item is now disabled on those posts, so this is the
 * second line of defence — a post genuinely deleted between page-load and
 * submit lands here too.)
 *
 * Unknown values fall through unchanged: a server that starts returning real
 * sentences must not have them swallowed.
 */
function postErrorMessage(code: unknown): string {
  switch (code) {
    case "NOT_FOUND":
      return "That post is no longer available.";
    // A block in either direction between the quoter and the quoted post's
    // author (403 from the quotedPostId path). Never "try again": retrying
    // can never succeed — and the raw token must never reach the error line.
    case "BLOCKED":
      return QUOTE_BLOCKED_MESSAGE;
    // The quoted TOKEN has no Sigma launch behind it (an external DEX pair,
    // or a mint that was never launched here). Not a transient failure, so
    // no "try again": retrying can never succeed.
    case "LAUNCH_NOT_FOUND":
      return "Only Sigma launches can be quoted.";
    case "UNAUTHORIZED":
      return "You need to be signed in to post.";
    // 429 from the post:create bucket (src/lib/rateLimit.ts rateLimited) —
    // the raw token must never reach the error line.
    case "RATE_LIMITED":
      return "You're posting too fast — wait a moment and try again.";
    case "INVALID_BODY":
      return "That post couldn't be sent — check the text and media.";
    case "INVALID_CURSOR":
      return "Something went wrong. Try again.";
    case "CREATOR_SUBS_NOT_ENABLED":
      return "Turn on creator subscriptions before posting subscriber-only content.";
    default:
      return typeof code === "string" && code.trim().length > 0
        ? code
        : "Failed to post";
  }
}

/** POST /api/posts answers with the raw Prisma row (author + media
 *  included, no counts/viewer/quote embeds). Fill in what a brand-new post
 *  is known to have so PostCard renders it like a fetched one: zero
 *  engagement, nothing liked by the viewer, and the quote embed the composer
 *  is already holding (the server only returns quotedPostId /
 *  quotedLaunchMint, which PostCard does not resolve on its own). */
function toCreatedPostCard(
  raw: PostCardData,
  quoted: { post?: PostCardData | null; launch?: FakeSigmaLaunch | null; subscribersOnly: boolean }
): PostCardData {
  return {
    ...raw,
    media: raw.media ?? [],
    quotedPost: raw.quotedPost ?? quoted.post ?? null,
    quotedLaunch: raw.quotedLaunch ?? quoted.launch ?? null,
    audience: quoted.subscribersOnly ? "SUBSCRIBERS" : raw.audience ?? "PUBLIC",
    counts: raw.counts ?? { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
    viewer: raw.viewer ?? {
      liked: false,
      bookmarked: false,
      reposted: false,
      reactionEmoji: null,
    },
    reactions: raw.reactions ?? [],
  };
}

export function CreatePostModal({
  open,
  onClose,
  onCreated,
  quotedPost,
  quotedLaunch,
  initialDraft,
  initialBody,
  onDraftSaved,
}: CreatePostModalProps) {
  const phone = usePhoneLayout();
  const [body, setBody] = useState("");
  const [media, setMedia] = useState<PendingMedia[]>([]);
  const [held, setHeld] = useState<HeldPick | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Confirmation sheet state — shown when the user taps the Sigma /
  // backdrop with content present. Both "Delete post" and "Save to
  // drafts" are independent terminal actions.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  // Audience picker — defaults to "Everyone" (the user's timeline).
  // Selection rides along in the submit payload as `audience`.
  const [audience, setAudience] = useState<PostAudience>("EVERYONE");
  const [audienceOpen, setAudienceOpen] = useState(false);
  const audienceRootRef = useRef<HTMLDivElement>(null);
  // "Subscribers only" is offered ONLY to creators with subs enabled
  // (GET /api/creator-subs/settings — one lazy fetch per modal open;
  // 401/pre-migration read as disabled and the option stays hidden).
  const [creatorSubsEnabled, setCreatorSubsEnabled] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/creator-subs/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { enabled?: boolean } | null) => {
        if (!cancelled) setCreatorSubsEnabled(!!data?.enabled);
      })
      .catch(() => {
        // Read as disabled: the "Subscribers only" audience stays hidden
        // (see the note above).
      });
    return () => {
      cancelled = true;
    };
  }, [open]);
  // Clip Studio in reaction mode over the quoted post (React dock tile).
  // State-held so the source reference stays stable while the studio is
  // open (its reset-on-open keys on the reactionTo reference).
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  // Mirror of `media` for the two cleanup paths that must revoke the
  // attachment blob URLs (the close/reset effect and unmount). Reading
  // it from a ref keeps `media` out of their dependency lists — a
  // reset effect that re-ran on every attach would wipe the composer.
  const mediaRef = useRef<PendingMedia[]>([]);
  useEffect(() => {
    mediaRef.current = media;
  }, [media]);
  useEffect(
    () => () => {
      mediaRef.current.forEach((m) => URL.revokeObjectURL(m.preview));
    },
    []
  );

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

  // ── Browser Back / reload guard ──────────────────────────────────────
  // attemptClose() only ever saw the IN-MODAL dismissals (Σ button,
  // backdrop). A browser Back — on a Mac, the two-finger back-swipe, i.e.
  // one gesture — unwound the route instead and took a finished post with
  // it; Forward did not bring the composer back. Same treatment the market
  // takeover got (PredictionMarketsPageLayout): opening pushes ONE history
  // marker at the CURRENT url (spreading the router's own state so Next's
  // internals ride along and app-router never sees a foreign entry), so the
  // first Back pops the marker instead of the page. A dirty composer
  // re-arms the marker and routes the gesture into the same confirmation
  // sheet; an empty one just closes. `beforeunload` covers reload / tab
  // close, which no in-app handler can see.
  const dirtyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    dirtyRef.current = body.trim().length > 0 || media.length > 0 || held !== null;
    onCloseRef.current = onClose;
  });
  // Advertise an unsaved post on <html> so the beta demo switch
  // (src/components/beta/DemoModeContext.tsx) never reloads over it: that
  // reload would trip the beforeunload guard below and, if the user stays,
  // be retried on every focus.
  const hasUnsavedPost = open && (body.trim().length > 0 || media.length > 0 || held !== null);
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-unsaved-post", hasUnsavedPost);
    return () => root.removeAttribute("data-unsaved-post");
  }, [hasUnsavedPost]);
  // `armed` = one of our markers is on top of the stack. Retiring it is
  // DEFERRED by a tick so React's Strict-Mode mount→unmount→mount can cancel
  // it: retiring synchronously pushed a marker, popped it back, and the pop
  // landed on the second mount's listener, which closed the composer the
  // instant it opened (dev only, but that is the only place it is testable).
  const guardArmedRef = useRef(false);
  const retireRef = useRef<number | null>(null);
  useEffect(() => {
    if (!open) return;
    if (retireRef.current !== null) {
      clearTimeout(retireRef.current);
      retireRef.current = null;
    }
    const arm = () => {
      window.history.pushState(
        { ...window.history.state, sigmaComposerGuard: true },
        ""
      );
      guardArmedRef.current = true;
    };
    if (!guardArmedRef.current) arm();
    const onPop = () => {
      // Back just consumed our marker.
      guardArmedRef.current = false;
      if (!dirtyRef.current) {
        onCloseRef.current();
        return;
      }
      arm();
      setConfirmOpen(true);
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      // The beta demo switch already warned that this reload discards the
      // post and the user confirmed there; a second prompt would only let a
      // "Stay" strand the switch half-flipped.
      if (document.documentElement.hasAttribute("data-demo-reload-accepted"))
        return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (!guardArmedRef.current) return;
      // Closed some other way (Σ, backdrop, post, discard, save): retire the
      // marker so the user's next Back is still a real one — but only while
      // it is the CURRENT entry, so a close riding a real navigation can't
      // cancel that navigation.
      retireRef.current = window.setTimeout(() => {
        retireRef.current = null;
        guardArmedRef.current = false;
        const state = window.history.state as {
          sigmaComposerGuard?: boolean;
        } | null;
        if (state?.sigmaComposerGuard) window.history.back();
      }, 0);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setBody("");
      // The modal stays mounted across the whole app session, so the
      // discarded previews have to be revoked here or every compose
      // leaks its blobs (video attachments are the expensive case).
      mediaRef.current.forEach((m) => URL.revokeObjectURL(m.preview));
      setMedia([]);
      setHeld(null);
      setError(null);
      setConfirmOpen(false);
      setDraftError(null);
      setAudience("EVERYONE");
      setAudienceOpen(false);
      setReactSource(null);
    } else if (initialDraft) {
      // Editing an existing draft → prefill the body. Drafts hold text +
      // quote refs only (no media column), see saveDraft.
      setBody(initialDraft.body);
    } else if (initialBody) {
      // Plain prefill (no draft semantics) — cue-card market quotes.
      setBody(initialBody);
    }
  }, [open, initialDraft, initialBody]);

  if (!open) return null;

  const isQuote = !!(quotedPost || quotedLaunch);
  // True whenever the user has typed anything OR attached media. Drives
  // the close-confirmation flow — empty composers close cleanly.
  const words = body.trim();
  const isDirty = words.length > 0 || media.length > 0 || held !== null;
  // Quote posts are content-bearing on their own — an empty comment is a
  // valid submit for those (matches the server's content rule). A thesis is
  // what its author has to say about what they hold.
  const canSubmit = held ? words.length > 0 && words.length <= THESIS_MAX : isDirty || isQuote;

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

  /** Save-to-drafts path from the confirmation sheet — persists to the
   *  real Drafts API (PostDraft table). Editing an existing draft
   *  PATCHes it; otherwise a new draft row is created. Media is not yet
   *  round-tripped (upload-then-attach still TODO) — text + quote refs
   *  are what a draft restores today. On failure the sheet stays open
   *  with an inline error so the user's content is never lost. */
  async function saveDraft() {
    // Drafts persist body + quote refs only — there is no media column, so a
    // media-only composer POSTed, got 400 EMPTY_DRAFT, and the UI showed
    // "Couldn't save the draft. Try again." forever: retrying could never
    // succeed. Say what's actually wrong instead of looping the user.
    if (!body.trim() && !quotedPost && !quotedLaunch && (media.length > 0 || held)) {
      setDraftError(
        held
          ? "A draft keeps your words. Write something to save it."
          : "Drafts can't hold photos or video yet — add a caption to save this as a draft, or post it now."
      );
      return;
    }
    setSavingDraft(true);
    setDraftError(null);
    try {
      const res = await fetch(
        initialDraft ? `/api/drafts/${initialDraft.id}` : "/api/drafts",
        {
          method: initialDraft ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            body: body.trim() || null,
            // Only send the quote refs when this composer actually carries
            // quote context. Editing a saved draft opens WITHOUT the quote
            // props, and the PATCH route writes `?? null` for any key that is
            // present — so sending them unconditionally silently destroyed the
            // stored quotedPostId/quotedLaunchMint on every re-save. Omitted
            // keys are left untouched by the route.
            ...(quotedPost || quotedLaunch || !initialDraft
              ? {
                  quotedPostId: quotedPost?.id ?? null,
                  quotedLaunchMint: quotedLaunch?.mint ?? null,
                }
              : {}),
          }),
        }
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          res.status === 401
            ? "Sign in to save drafts."
            : data.error === "DRAFT_LIMIT"
              ? "You've reached the drafts limit. Delete a draft on the Drafts page, then save again."
              : "Couldn't save the draft. Try again."
        );
      }
      // Both verbs answer `{ draft }` — the saved row.
      const saved = (await res.json().catch(() => null)) as {
        draft?: SavedDraft & { updatedAt: string | Date };
      } | null;
      if (saved?.draft && onDraftSaved) {
        onDraftSaved({
          id: saved.draft.id,
          body: saved.draft.body ?? null,
          quotedPostId: saved.draft.quotedPostId ?? null,
          quotedLaunchMint: saved.draft.quotedLaunchMint ?? null,
          updatedAt: new Date(saved.draft.updatedAt).toISOString(),
        });
      }
      setConfirmOpen(false);
      onClose();
    } catch (e) {
      setDraftError(
        e instanceof Error && e.message
          ? e.message
          : "Couldn't save the draft. Try again."
      );
    } finally {
      setSavingDraft(false);
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files) return;
    const next: PendingMedia[] = [];
    for (const file of Array.from(files)) {
      if (media.length + next.length >= MEDIA_MAX) break;
      const kind: "image" | "video" = file.type.startsWith("video/")
        ? "video"
        : "image";
      next.push({ file, preview: URL.createObjectURL(file), kind });
    }
    setMedia((m) => [...m, ...next]);
  }

  function removeMedia(idx: number) {
    const dropped = media[idx];
    if (dropped) URL.revokeObjectURL(dropped.preview);
    setMedia((m) => m.filter((_, i) => i !== idx));
  }

  function pickMedia(accept: "image/*" | "video/*") {
    if (fileRef.current) {
      fileRef.current.accept = accept;
      fileRef.current.click();
    }
  }

  async function submit() {
    // The Drafts destination never publishes — the CTA calls saveDraft()
    // instead. Guard here too so no future call site can publish a post the
    // user marked as a draft.
    if (audience === "DRAFT") return saveDraft();
    // Quote posts (a quoted post OR a token Q-card) are content-bearing
    // on their own, so an empty comment is allowed for those.
    if (!canSubmit) {
      return setError("Add some text or media.");
    }
    // A practice run on the phone writes nothing (token/phone/practice).
    if (phone && practiceOn()) {
      onClose();
      toast("Posted");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // 1. Upload any media to S3 via presigned URLs
      const uploadedMedia: { url: string; kind: PendingMedia["kind"] }[] = [];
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

      // 2. With a position in it, it is a thesis
      if (held) {
        const sent = await sendHeld(held, words, uploadedMedia);
        if (!sent.ok) throw new Error(sent.message);
        onCreated?.(sent.post);
        onClose();
        if (sent.post) handToFeed(sent.post);
        toast("Posted");
        return;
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
          // when the routing logic ships. "Subscribers only" is a
          // timeline post whose READABILITY is locked — that axis
          // rides the live contentAudience field below.
          audience: audience === "SUBSCRIBERS" ? "EVERYONE" : audience,
          contentAudience:
            audience === "SUBSCRIBERS" ? "SUBSCRIBERS" : "PUBLIC",
          // A post published from a draft does not carry the draft id: the
          // /drafts list deletes the source draft itself in onCreated.
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(postErrorMessage(data.error));
      }
      // NO window.location.reload() here any more. The composer is mounted
      // app-wide (AppShell) and inside live rooms, so the reload that used
      // to "refresh the feed" also tore down a LiveKit session, a trade view
      // or whatever else the poster was in the middle of. Instead the
      // created post is handed to whoever is listening: the caller through
      // onCreated, and any mounted feed through a window event
      // ("sigma:post-created" — FeedTabs prepends it, deduped by id).
      const data = (await res.json().catch(() => null)) as {
        post?: PostCardData;
      } | null;
      const created = data?.post
        ? toCreatedPostCard(data.post, {
            post: quotedPost,
            launch: quotedLaunch,
            subscribersOnly: audience === "SUBSCRIBERS",
          })
        : null;
      onCreated?.(created);
      onClose();
      if (created && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent<PostCardData>("sigma:post-created", { detail: created })
        );
      }
      // The reload used to be the only "it worked" signal; off the feed
      // (a live room, a token page) nothing else would show it.
      toast("Posted");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const selectedAudience =
    AUDIENCE_OPTIONS.find((o) => o.id === audience) ?? AUDIENCE_OPTIONS[0];
  const SelectedAudienceIcon = selectedAudience.icon;

  // Under 1024px: the phone's drawer, over the same post.
  if (phone) {
    return (
      <PostDrawer
        title={isQuote ? "Quote Post" : held ? "Create Thesis" : initialDraft ? "Edit Draft" : "Create Post"}
        ask={isQuote ? "Add a comment" : held ? "What's your thesis?" : "What's happening on Sigma?"}
        body={body}
        most={held ? THESIS_MAX : BODY_MAX}
        onBody={setBody}
        media={media}
        mostMedia={MEDIA_MAX}
        onPick={handleFiles}
        onDrop={removeMedia}
        quoted={
          quotedPost ? (
            <PostCard post={quotedPost} embedded />
          ) : quotedLaunch ? (
            <TimelineLaunchCard launch={quotedLaunch} />
          ) : undefined
        }
        held={held}
        onHeld={isQuote ? undefined : setHeld}
        reach={creatorSubsEnabled && !held ? (audience === "SUBSCRIBERS" ? "SUBSCRIBERS" : "EVERYONE") : null}
        onReach={setAudience}
        dirty={isDirty}
        ready={canSubmit}
        posting={submitting}
        saving={savingDraft}
        said={error ?? draftError}
        onPost={() => void submit()}
        asking={confirmOpen}
        onKeep={() => setConfirmOpen(false)}
        onDraft={() => void saveDraft()}
        onDelete={discard}
        onClose={attemptClose}
      />
    );
  }

  return (
    <div
      // z-[200] = the app's modal tier. At z-50 the mobile bottom nav
      // (z-[100], an inline sibling of this composer in AppShell with no
      // transformed ancestor) painted OVER the backdrop and the pinned
      // Save-to-Drafts/Post footer, and stayed tappable through them.
      className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-start justify-center pt-10 px-4"
      onClick={(e) => e.target === e.currentTarget && attemptClose()}
    >
      {/* Height-capped flex column: quote embeds + media grids grow the card
          past short laptop viewports, and the backdrop doesn't scroll — so
          the composer section scrolls INSIDE while header/dock/footer stay
          pinned (the Post button must never leave the screen). */}
      <div className="@container relative w-full max-w-xl rounded-3xl bg-ink-800 border border-ink-700 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-5rem)]">
        {/* ------------------------------ header ------------------------ */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-ink-700/60 bg-ink-800/95">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Σ close — routes through attemptClose() so the dirty-check
                confirmation runs when there's unsaved content. */}
            <button
              onClick={attemptClose}
              className="shrink-0 inline-flex items-center justify-center transition hover:opacity-80 active:opacity-90"
              aria-label="Close"
              title="Close"
            >
              <SigmaMark size={32} />
            </button>
            <div className="min-w-0">
              <h2 className="text-[15px] font-extrabold text-white tracking-tight truncate leading-tight">
                {isQuote ? "Quote Post" : "Create Post"}
              </h2>
              <p className="text-[10px] text-ink-400 font-semibold truncate leading-tight">
                {quotedLaunch
                  ? `Quoting $${quotedLaunch.ticker}`
                  : quotedPost
                    ? `Quoting @${quotedPost.author.username}`
                    : initialDraft
                      ? "Editing draft"
                      : "Share it with Sigma"}
              </p>
            </div>
          </div>

          {/* Audience chip — picks where the post is published. */}
          <div className="relative shrink-0" ref={audienceRootRef}>
            <button
              type="button"
              onClick={() => setAudienceOpen((v) => !v)}
              aria-expanded={audienceOpen}
              aria-haspopup="listbox"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-ink-700 bg-ink-900/60 text-[12px] font-bold text-white hover:border-ink-500 transition"
            >
              <SelectedAudienceIcon size={13} className="text-green-300" />
              {selectedAudience.label}
              <ChevronDown size={12} className="text-ink-400" />
            </button>
            {audienceOpen && (
              <div
                role="listbox"
                className="absolute z-50 right-0 top-10 min-w-[240px] rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1.5"
              >
                {AUDIENCE_OPTIONS.filter(
                  // "Subscribers only" appears only for enabled creators.
                  (o) => o.id !== "SUBSCRIBERS" || creatorSubsEnabled
                ).map((o) => {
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
                      className={cn(
                        "w-full text-left px-3 py-2.5 hover:bg-white/[0.06] transition flex items-start gap-2.5",
                        active && "bg-white/[0.04]"
                      )}
                    >
                      <Icon
                        size={15}
                        className={cn(
                          "mt-0.5",
                          active ? "text-green-300" : "text-ink-300"
                        )}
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

        {/* ------------------------------ composer ---------------------- */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-2">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              isQuote ? "Add a comment…" : "What's happening on Sigma?"
            }
            rows={isQuote ? 3 : 4}
            maxLength={BODY_MAX}
            className="w-full bg-transparent text-white text-[17px] font-medium placeholder:text-ink-500 focus:outline-none resize-none"
          />

          {/* Quoted post embedded preview — inert: the embed renders
              profile/post Links, and a click here would navigate away
              and destroy the draft mid-compose. */}
          {quotedPost && (
            <div aria-hidden className="pointer-events-none select-none">
              <PostCard post={quotedPost} embedded />
            </div>
          )}
          {/* Quoted token — the Q-card preview the timeline will render
              (the horizontal timeline cue card, matching the real feed). */}
          {quotedLaunch && (
            <div className="mt-1 rounded-2xl border border-ink-700 p-3">
              <TimelineLaunchCard launch={quotedLaunch} />
            </div>
          )}

          {media.length > 0 && (
            // 2-up only for MULTIPLE attachments — a single image keeps its
            // full-width preview (the @[440px] tier was dormant until the
            // container-queries plugin registration and would otherwise
            // halve the most common single-attachment case).
            <div
              className={cn(
                "mt-3 grid grid-cols-1 gap-2",
                media.length > 1 && "@[440px]:grid-cols-2"
              )}
            >
              {media.map((m, i) => (
                <div
                  key={i}
                  className="relative rounded-xl overflow-hidden border border-ink-700 bg-ink-900 aspect-video"
                >
                  {m.kind === "video" ? (
                    <video
                      src={m.preview}
                      controls
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={m.preview}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => removeMedia(i)}
                    className="absolute top-1.5 right-1.5 h-7 w-7 rounded-full bg-black/70 backdrop-blur border border-white/25 text-white inline-flex items-center justify-center hover:bg-black transition"
                    aria-label="Remove"
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <p className="mt-2 text-[12.5px] font-bold text-rose-300">
              {error}
            </p>
          )}
          {/* Draft-save failures surface HERE too, not only inside the
              close-confirmation sheet: the Drafts destination saves straight
              from this footer, so a failure there would otherwise leave the
              modal open with no explanation. */}
          {draftError && (
            <p className="mt-2 text-[12.5px] font-bold text-rose-300">
              {draftError}
            </p>
          )}
        </div>

        {/* ------------------------------ tool dock --------------------- */}
        <div className="flex items-center gap-1 px-3 py-2 border-t border-ink-700/60">
          <DockTile
            label="Image"
            icon={<ImagePlus size={16} />}
            onClick={() => pickMedia("image/*")}
            disabled={media.length >= MEDIA_MAX}
          />
          <DockTile
            label="Video"
            icon={<Film size={16} />}
            onClick={() => pickMedia("video/*")}
            disabled={media.length >= MEDIA_MAX}
          />
          {quotedPost && (
            <DockTile
              label="React"
              icon={<PictureInPicture2 size={16} />}
              title="React with your camera instead — green screen / PiP over this post"
              onClick={() =>
                setReactSource(reactionSourceFromPost(quotedPost))
              }
            />
          )}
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
          <span
            className={cn(
              "ml-auto text-[11px] font-semibold tabular-nums pr-1",
              body.length >= BODY_MAX - 20 ? "text-orange-300" : "text-ink-500"
            )}
          >
            {body.length}/{BODY_MAX}
          </span>
        </div>

        {/* ------------------------------ footer ------------------------ */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-ink-700/60">
          <button
            type="button"
            onClick={saveDraft}
            disabled={savingDraft || submitting || !isDirty}
            className="h-10 px-4 rounded-xl border border-ink-600 bg-ink-900/50 text-[13px] font-bold text-ink-200 hover:text-white hover:border-ink-400 transition inline-flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {savingDraft ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Saving…
              </>
            ) : (
              <>
                <Save size={14} /> Save to Drafts
              </>
            )}
          </button>
          <button
            type="button"
            onClick={audience === "DRAFT" ? saveDraft : submit}
            disabled={submitting || savingDraft || !canSubmit}
            className="h-10 px-6 rounded-xl bg-green-500 hover:bg-green-400 active:bg-green-600 text-white font-extrabold text-sm tracking-wide transition inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              boxShadow:
                "0 0 18px rgba(34, 197, 94, 0.5), 0 0 36px rgba(34, 197, 94, 0.22)",
            }}
          >
            {submitting || (savingDraft && audience === "DRAFT") ? (
              <>
                <Loader2 size={16} className="animate-spin" />{" "}
                {audience === "DRAFT" ? "Saving…" : "Posting…"}
              </>
            ) : audience === "DRAFT" ? (
              <>
                <Save size={16} /> Save draft
              </>
            ) : (
              <>
                <span className="font-black leading-none" style={{ fontSize: 16 }}>
                  Σ
                </span>
                Post
              </>
            )}
          </button>
        </div>

        {/* Inline confirmation sheet — slides up over the modal content
            when the user taps Sigma / backdrop with unsaved work. Two
            terminal options: Delete (hard discard) or Save to drafts.
            Tap outside or Cancel returns to the composer. */}
        {confirmOpen && (
          <div
            className="absolute inset-0 z-10 rounded-3xl bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
            onClick={(e) =>
              e.target === e.currentTarget && setConfirmOpen(false)
            }
          >
            <div className="w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-900 shadow-2xl overflow-hidden">
              <div className="px-5 pt-5 pb-3">
                <div className="text-base font-extrabold text-white tracking-tight">
                  Save your post?
                </div>
                <p className="text-[12px] text-ink-400 leading-relaxed mt-1">
                  You can save what you&apos;ve written as a draft and come
                  back to finish it later, or discard everything.
                </p>
                {draftError && (
                  <p className="text-[12px] font-bold text-rose-300 mt-2">
                    {draftError}
                  </p>
                )}
              </div>
              <div className="border-t border-ink-700">
                <button
                  type="button"
                  onClick={saveDraft}
                  disabled={savingDraft}
                  className="w-full px-5 py-3 text-left flex items-center gap-2.5 hover:bg-white/[0.05] transition disabled:opacity-50 border-b border-ink-700"
                >
                  {savingDraft ? (
                    <Loader2 size={14} className="animate-spin text-ink-300" />
                  ) : (
                    <Save size={14} className="text-green-300" />
                  )}
                  <span className="text-sm font-bold text-white">
                    Save to drafts
                  </span>
                </button>
                <button
                  type="button"
                  onClick={discard}
                  className="w-full px-5 py-3 text-left flex items-center gap-2.5 hover:bg-rose-500/10 transition border-b border-ink-700"
                >
                  <Trash2 size={14} className="text-rose-300" />
                  <span className="text-sm font-bold text-rose-300">
                    Delete post
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  className="w-full px-5 py-3 text-left text-sm font-semibold text-ink-300 hover:bg-white/[0.05] transition"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Clip Studio in reaction mode over the quoted post — opened from
          the React dock tile. Renders above the composer (z-200) so the
          user lands back here on close. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </div>
  );
}

/* Studio-dock-style tool tile: icon square + 9px uppercase label. */
function DockTile({
  label,
  icon,
  onClick,
  disabled = false,
  title,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
      className="w-[52px] shrink-0 flex flex-col items-center gap-1 py-0.5 group disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <span className="h-9 w-9 rounded-lg inline-flex items-center justify-center border bg-ink-800 text-ink-300 border-ink-700 transition group-hover:text-white group-hover:border-ink-500 group-enabled:group-active:scale-95">
        {icon}
      </span>
      <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500 group-hover:text-ink-300 whitespace-nowrap">
        {label}
      </span>
    </button>
  );
}
