"use client";

// useStageVoice — Web Speech API hook for the Max stage-chat path.
//
// Wraps `SpeechRecognition` / `webkitSpeechRecognition` in a clean
// start/stop interface that posts final transcripts to
// `/api/streams/{streamId}/max-stage-chat` automatically. Used by:
//
//   • The video-side title-row mic button (host can talk to Max
//     without opening any drawer — quick voice path).
//   • The MaxStageChatDrawer's mic button (long-form voice chat
//     with the drawer open so they can see Max's replies).
//
// Browser support: Chrome / Edge / Safari (with prefix) all have
// `webkitSpeechRecognition`. Firefox doesn't. The hook returns
// `supported: false` when neither global exists; callers should
// hide the mic UI in that case.
//
// Architecture: continuous mode + interim results. On every final
// result we POST it as a stage message. Interim results are
// exposed via the `interimTranscript` state so the mic UI can show
// a live preview if it wants ("listening… 'tell max about presales'").

import { useCallback, useEffect, useRef, useState } from "react";

// `webkitSpeechRecognition` is a vendor-prefixed alias for the
// standard SpeechRecognition. TypeScript's lib.dom.d.ts doesn't
// declare either by default, so we type-cast the window check.
interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((this: SpeechRecognitionLike, ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((this: SpeechRecognitionLike, ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
}
interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
    length: number;
  }>;
}
interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

function getRecognitionCtor():
  | (new () => SpeechRecognitionLike)
  | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface UseStageVoiceOptions {
  streamId: string;
  /** Called after every successful POST to the stage-chat endpoint
   *  so the caller can do optimistic-UI things (e.g., add the just-
   *  posted message to a local list before the realtime broadcast
   *  echoes back). Receives the trimmed final transcript. */
  onSent?: (finalTranscript: string) => void;
  /** Called on any error from the recognition engine or the
   *  POST. Receives a human-readable string. The hook stops itself
   *  on error to avoid a stuck "listening" indicator. */
  onError?: (reason: string) => void;
  /** Read at POST time — when true, dictated messages are flagged
   *  `private: true` so the server skips the Max LLM round-trip
   *  and the receiving drawers render them in blue. The hook
   *  reads this via a getter so a mid-utterance flip doesn't
   *  affect the in-flight transcript. */
  getPrivate?: () => boolean;
}

export interface UseStageVoiceResult {
  /** True when SpeechRecognition is available on this client. The
   *  caller should hide the mic UI when false. */
  supported: boolean;
  /** True while the engine is actively listening (mic LED on). */
  listening: boolean;
  /** True while the mic permission prompt is showing OR while
   *  `getUserMedia` is being awaited. Use this to show a loading
   *  state on the mic button before the recognizer is up. */
  requesting: boolean;
  /** Live interim transcript — what the engine THINKS the user is
   *  saying right now, before final result. Cleared when listening
   *  stops or a final result is sent. */
  interimTranscript: string;
  /** Last human-readable error from either the permission prompt
   *  or the recognition engine. Cleared on each `start()` attempt.
   *  Renderers can surface this to the user. */
  error: string | null;
  /** Start the engine. Idempotent — no-op when already listening. */
  start: () => void;
  /** Stop the engine. Idempotent — no-op when already stopped. */
  stop: () => void;
  /** Convenience toggle for one-button-fits-all UI. */
  toggle: () => void;
  /** Manually dismiss the current error (e.g., when the user taps
   *  the mic again to retry after a permission denial). */
  clearError: () => void;
}

/** Map SpeechRecognition error codes to friendly messages. The
 *  raw `error` field is one of: `not-allowed`, `service-not-allowed`,
 *  `no-speech`, `audio-capture`, `network`, `aborted`, `bad-grammar`,
 *  `language-not-supported`. We surface the common ones with
 *  actionable copy and fall through to a generic message for the
 *  rest. */
function humanizeRecognitionError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access blocked. Tap the mic icon in your browser's address bar to allow it, then try again.";
    case "no-speech":
      return "Didn't catch that. Try speaking a bit louder.";
    case "audio-capture":
      return "No microphone detected. Plug one in or check your audio settings.";
    case "network":
      return "Network error during speech recognition. Check your connection.";
    case "aborted":
      // Aborted is usually a benign self-stop; no user-visible error.
      return "";
    default:
      return `Speech recognition error: ${code}`;
  }
}

/** Map common `getUserMedia` errors to friendly messages. */
function humanizeGetUserMediaError(err: unknown): string {
  if (!(err instanceof Error)) return "Microphone access failed.";
  // Permission denied — the user (or browser policy) said no.
  if (
    err.name === "NotAllowedError" ||
    err.name === "PermissionDeniedError"
  ) {
    return "Microphone access blocked. Tap the mic icon in your browser's address bar to allow it, then try again.";
  }
  // No device.
  if (
    err.name === "NotFoundError" ||
    err.name === "DevicesNotFoundError"
  ) {
    return "No microphone detected. Plug one in or check your audio settings.";
  }
  // Other devices using the mic exclusively.
  if (err.name === "NotReadableError" || err.name === "TrackStartError") {
    return "Microphone is in use by another app. Close other audio apps and try again.";
  }
  // Insecure context — Speech API requires HTTPS or localhost.
  if (err.name === "SecurityError") {
    return "Microphone requires a secure connection (HTTPS).";
  }
  return `Microphone access failed: ${err.message || err.name}`;
}

export function useStageVoice({
  streamId,
  onSent,
  onError,
  getPrivate,
}: UseStageVoiceOptions): UseStageVoiceResult {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onSentRef = useRef(onSent);
  const onErrorRef = useRef(onError);
  const getPrivateRef = useRef(getPrivate);
  // Smooth-render plumbing for the interim transcript. The
  // SpeechRecognition engine fires `onresult` many times per
  // second while the user is mid-utterance; calling `setState` on
  // every event causes React to schedule a re-render for each one
  // and the live preview visibly jitters. Instead we stash the
  // latest interim in a ref and rAF-coalesce setState to at most
  // one update per frame. The user sees a smooth, paint-tied
  // stream of partial transcripts.
  const pendingInterimRef = useRef<string>("");
  const interimRafRef = useRef<number | null>(null);
  const lastInterimRef = useRef<string>("");
  const flushInterim = useCallback(() => {
    interimRafRef.current = null;
    const next = pendingInterimRef.current;
    // Skip the state write if the value is identical — prevents
    // unnecessary re-renders when the engine emits the same
    // partial twice in a row.
    if (next === lastInterimRef.current) return;
    lastInterimRef.current = next;
    setInterimTranscript(next);
  }, []);
  const queueInterim = useCallback(
    (next: string) => {
      pendingInterimRef.current = next;
      if (interimRafRef.current !== null) return;
      if (typeof window === "undefined") {
        flushInterim();
        return;
      }
      interimRafRef.current = window.requestAnimationFrame(flushInterim);
    },
    [flushInterim]
  );
  // Cached "user has already granted mic permission" flag so a
  // SECOND tap on the mic doesn't trigger another `getUserMedia`
  // round-trip (which on some browsers can re-prompt or briefly
  // show a permission-check spinner). Once granted in this
  // session, we go straight to SpeechRecognition.
  const permissionGrantedRef = useRef(false);

  const clearError = useCallback(() => setError(null), []);
  const reportError = useCallback((msg: string) => {
    if (!msg) return;
    setError(msg);
    onErrorRef.current?.(msg);
  }, []);

  // Keep refs fresh so the closures inside the recognition handlers
  // don't capture stale callbacks across re-renders.
  useEffect(() => {
    onSentRef.current = onSent;
    onErrorRef.current = onError;
    getPrivateRef.current = getPrivate;
  }, [onSent, onError, getPrivate]);

  // Probe for support on mount. The constructor lives on `window`
  // so SSR has to skip; defer to a client-side useEffect.
  useEffect(() => {
    setSupported(getRecognitionCtor() !== null);
  }, []);

  const postFinal = useCallback(
    async (text: string) => {
      const body = text.trim();
      if (!body) return;
      try {
        const res = await fetch(
          `/api/streams/${streamId}/max-stage-chat`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
            body,
            viaSTT: true,
            private: getPrivateRef.current?.() ?? false,
          }),
          }
        );
        if (!res.ok) {
          onErrorRef.current?.(`POST failed status=${res.status}`);
          return;
        }
        onSentRef.current?.(body);
      } catch (err) {
        onErrorRef.current?.(
          err instanceof Error ? err.message : "POST threw"
        );
      }
    },
    [streamId]
  );

  const start = useCallback(async () => {
    if (listening || requesting) return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      reportError("Speech recognition isn't supported in this browser.");
      return;
    }

    setError(null);

    // ── Step 1: explicit microphone permission ─────────────────
    // SpeechRecognition by itself doesn't reliably prompt for mic
    // permission across browsers (Safari and some Chromium builds
    // skip the prompt silently and fail with `not-allowed`). Calling
    // `getUserMedia({audio:true})` FIRST guarantees a prompt the
    // first time, and surfaces a clear error if the user denies.
    //
    // We immediately stop the tracks after the prompt resolves
    // because SpeechRecognition has its own mic-capture pipeline
    // — we don't want two consumers grabbing the input. The
    // grant lives on the page session, so subsequent `start()`
    // calls skip this round-trip via `permissionGrantedRef`.
    if (!permissionGrantedRef.current) {
      if (!navigator?.mediaDevices?.getUserMedia) {
        reportError(
          "Microphone API isn't available. The page may need to be served over HTTPS."
        );
        return;
      }
      setRequesting(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        // Release the tracks immediately — SpeechRecognition will
        // open its own capture.
        stream.getTracks().forEach((t) => t.stop());
        permissionGrantedRef.current = true;
      } catch (err) {
        reportError(humanizeGetUserMediaError(err));
        setRequesting(false);
        return;
      }
      setRequesting(false);
    }

    // ── Step 2: start the recognizer ───────────────────────────
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";

    rec.onresult = (ev) => {
      // Walk new results from the resultIndex onward. Final ones
      // get POSTed; interim ones get rAF-coalesced into a single
      // smooth state update per frame.
      let interim = "";
      let didSendFinal = false;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) {
          void postFinal(transcript);
          didSendFinal = true;
        } else {
          interim += transcript;
        }
      }
      // Clear interim if we just finalized — the live preview
      // shouldn't linger after the message lands.
      queueInterim(didSendFinal ? "" : interim);
    };

    rec.onerror = (ev) => {
      const msg = humanizeRecognitionError(ev.error);
      if (msg) reportError(msg);
      setListening(false);
      pendingInterimRef.current = "";
      lastInterimRef.current = "";
      setInterimTranscript("");
    };

    rec.onend = () => {
      // The engine ends itself on long silences or on stop().
      // Reflect that in state so the UI can clear its "listening"
      // glow.
      setListening(false);
      pendingInterimRef.current = "";
      lastInterimRef.current = "";
      setInterimTranscript("");
    };

    try {
      rec.start();
      recognitionRef.current = rec;
      setListening(true);
    } catch (err) {
      reportError(
        err instanceof Error
          ? `Couldn't start mic: ${err.message}`
          : "Couldn't start mic."
      );
    }
  }, [listening, requesting, postFinal, reportError]);

  const stop = useCallback(() => {
    if (!listening) return;
    try {
      recognitionRef.current?.stop();
    } catch {
      /* engine might already be stopped — ignore */
    }
    recognitionRef.current = null;
    setListening(false);
    // Cancel any pending interim flush so a stale partial doesn't
    // pop into view AFTER the user already stopped listening.
    if (interimRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(interimRafRef.current);
      interimRafRef.current = null;
    }
    pendingInterimRef.current = "";
    lastInterimRef.current = "";
    setInterimTranscript("");
  }, [listening]);

  const toggle = useCallback(() => {
    if (listening) stop();
    else start();
  }, [listening, start, stop]);

  // Cleanup on unmount — never leave a recognizer running after
  // the host navigates away.
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
      if (interimRafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(interimRafRef.current);
      }
      interimRafRef.current = null;
    };
  }, []);

  return {
    supported,
    listening,
    requesting,
    interimTranscript,
    error,
    start,
    stop,
    toggle,
    clearError,
  };
}
