"use client";

// The API key sheet on the tour's Connected apps slide (founder, 2026-12-21):
// Grok or Claude. Paste a key; the server checks it with the provider,
// encrypts it under its own key and stores it (POST /api/me/ai-keys/<provider>,
// which asks for MAXX AI again); afterwards the browser only ever sees the
// key's last four characters. Connected: Replace key, or Remove (DELETE).
//
// The consent sheet's recipe (src/components/signin/ConsentSheet.tsx): a
// native <dialog> opened with showModal(), a bottom sheet on phones and a
// centred modal from 480px, closed by the dim and Escape. It is rendered
// inside the tour's root, which makes everything else inert, and the tour's
// own keys and swipes stand back while it is open (TourOverlay).
//
// The key never sits in React state: the field is uncontrolled, read once on
// Save and emptied at once, so the key lives only as long as the request. It
// is never logged.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { cn } from "@/lib/utils";
import {
  FIELD_CLASS,
  LABEL_CLASS,
  PRIMARY_CLASS,
  PRIMARY_DISABLED_CLASS,
  STEP_ERROR_CLASS,
} from "@/components/signin/tokens";
import sheet from "@/components/signin/consent.module.css";
import {
  APP_LABEL,
  aiKeyUrl,
  looksLikeProviderKey,
  normalizeKey,
  type KeyProvider,
  type KeyRouteError,
  type KeyStatus,
} from "@/lib/connected-apps/providers";
import s from "./tour.module.css";

export interface KeyModalProps {
  provider: KeyProvider;
  /** The stored key as the browser may see it (connected, last four). */
  status: KeyStatus;
  open: boolean;
  /** The dim, Escape, Cancel or the browser closed it. */
  onClose: () => void;
  /** The provider accepted the key and the server stored it. */
  onSaved: (s: KeyStatus) => void;
  /** The stored key is gone. */
  onRemoved: () => void;
}

const PLACEHOLDER: Record<KeyProvider, string> = {
  grok: "xai-\u2026",
  claude: "sk-ant-api\u2026",
};

/** The onboarding steps' dark secondary button (ConnectXStep's Connect X). */
const SECONDARY_CLASS =
  "flex h-14 w-full items-center justify-center gap-2.5 rounded-[18px] border border-[#2c2c31] bg-[#1c1c1f] text-[17px] font-semibold text-white transition-colors hover:bg-[#232327] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none disabled:cursor-default disabled:opacity-60";

const ROUTE_ERRORS: ReadonlySet<string> = new Set<KeyRouteError>([
  "INVALID_KEY",
  "KEY_BLOCKED",
  "NO_PERMISSION",
  "PROVIDER_UNREACHABLE",
  "RATE_LIMITED",
  "UNAUTHENTICATED",
  "FORBIDDEN_ORIGIN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "WRONG_PROVIDER",
  "NOT_SUBSCRIBED",
  "NOT_MIGRATED",
  "NOT_CONFIGURED",
  "SERVER_ERROR",
]);

const REMOVE_FAILED = "Couldn\u2019t remove the key. Try again.";

/** "Too many tries", with the wait the server gave (its limit runs ten
 *  minutes, so "a minute" would often be wrong), or none when it gave none
 *  (the provider's own limit). */
function rateLimitedText(retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null || !(retryAfterSeconds > 0)) {
    return "Too many tries. Try again in a few minutes.";
  }
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes <= 1
    ? "Too many tries. Try again in a minute."
    : `Too many tries. Try again in ${minutes} minutes.`;
}

/** Why a save failed, in the slide's words. Anything unknown, or no answer
 *  at all, is the plain "Couldn't save". */
function saveErrorText(
  provider: KeyProvider,
  code: KeyRouteError | null,
  retryAfterSeconds: number | null = null
): string {
  const name = APP_LABEL[provider];
  switch (code) {
    case "WRONG_PROVIDER":
      return provider === "grok"
        ? "Grok API keys start with xai-."
        : "Use an API key from the Claude Console. It starts with sk-ant-api.";
    case "INVALID_KEY":
      return "That key didn\u2019t work. Check it and try again.";
    case "KEY_BLOCKED":
      return "That key is blocked or disabled.";
    case "NO_PERMISSION":
      return "That key doesn\u2019t have the access Sigma needs.";
    case "PROVIDER_UNREACHABLE":
      return `Couldn\u2019t reach ${name} to check the key. Try again.`;
    case "RATE_LIMITED":
      return rateLimitedText(retryAfterSeconds);
    case "NOT_SUBSCRIBED":
      return `Connecting ${name} needs MAXX AI.`;
    case "NOT_MIGRATED":
    case "NOT_CONFIGURED":
      return "Saving keys isn\u2019t available yet.";
    case "UNAUTHENTICATED":
      return "Sign in again to connect.";
    case "BAD_REQUEST":
      return "Paste the whole key.";
    default:
      return "Couldn\u2019t save the key. Try again.";
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** A KeyStatus as the contract shapes it. */
export function isKeyStatus(v: unknown): v is KeyStatus {
  return (
    isRecord(v) &&
    typeof v.connected === "boolean" &&
    (v.hint === null || typeof v.hint === "string")
  );
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** The route's error code, or, when the body says nothing, what the status
 *  alone can say. */
function routeError(body: unknown, status: number): KeyRouteError | null {
  const code = isRecord(body) && body.ok === false ? body.error : null;
  if (typeof code === "string" && ROUTE_ERRORS.has(code)) return code as KeyRouteError;
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 429) return "RATE_LIMITED";
  return null;
}

export function KeyModal({ provider, status, open, onClose, onSaved, onRemoved }: KeyModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const fieldId = useId();
  const errorId = useId();
  const [hasText, setHasText] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A click on the dim counts only if the press also started there (a drag
  // out of the sheet must not close it).
  const pressOnDim = useRef(false);

  // The latest props, for the native close listener and for answers that
  // arrive after the sheet was closed.
  const latest = useRef({ open, onClose, onSaved, onRemoved });
  useEffect(() => {
    latest.current = { open, onClose, onSaved, onRemoved };
  });

  const name = APP_LABEL[provider];
  // The field: always when no key is stored; after Replace key when one is.
  const showForm = !status.connected || replacing;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      try {
        d.showModal();
      } catch {
        // Not modal-capable here: show it in place.
        d.setAttribute("open", "");
      }
      (inputRef.current ?? replaceRef.current)?.focus();
    } else if (!open && d.open) {
      d.close();
    }
    if (!open) {
      // Closed: the next open starts clean.
      if (inputRef.current) inputRef.current.value = "";
      setHasText(false);
      setReplacing(false);
      setError(null);
    }
  }, [open]);

  // The browser can close the dialog by itself (a repeated Escape, Android's
  // back gesture): report it, so the slide's state follows.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onNativeClose = () => {
      if (latest.current.open) latest.current.onClose();
    };
    d.addEventListener("close", onNativeClose);
    return () => d.removeEventListener("close", onNativeClose);
  }, []);

  // Replace key: straight to the field.
  useEffect(() => {
    if (replacing) inputRef.current?.focus();
  }, [replacing]);

  function fail(message: string) {
    setError(message);
    inputRef.current?.focus();
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const field = inputRef.current;
    const raw = field?.value ?? "";
    if (!raw.trim()) return;
    // The key leaves the field at once, whatever happens next.
    if (field) field.value = "";
    setHasText(false);
    const key = normalizeKey(raw);
    if (!key) {
      fail(saveErrorText(provider, "BAD_REQUEST"));
      return;
    }
    if (!looksLikeProviderKey(provider, key)) {
      fail(saveErrorText(provider, "WRONG_PROVIDER"));
      return;
    }
    setError(null);
    setSaving(true);
    let saved: KeyStatus | null = null;
    let message: string;
    try {
      const res = await fetch(aiKeyUrl(provider), {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ key }),
      });
      const body = await readJson(res);
      const answered = isRecord(body) && body.ok === true ? body.status : null;
      if (res.ok && isKeyStatus(answered)) saved = answered;
      const retryAfter =
        isRecord(body) && typeof body.retryAfterSeconds === "number" ? body.retryAfterSeconds : null;
      message = saveErrorText(provider, saved ? null : routeError(body, res.status), retryAfter);
    } catch {
      message = saveErrorText(provider, null);
    }
    setSaving(false);
    if (saved) {
      latest.current.onSaved(saved);
      return;
    }
    if (latest.current.open) fail(message);
  }

  async function remove() {
    if (removing) return;
    setError(null);
    setRemoving(true);
    let removed = false;
    try {
      const res = await fetch(aiKeyUrl(provider), {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      const body = await readJson(res);
      removed = res.ok && isRecord(body) && body.ok === true;
    } catch {
      removed = false;
    }
    setRemoving(false);
    if (removed) {
      latest.current.onRemoved();
      return;
    }
    if (latest.current.open) setError(REMOVE_FAILED);
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={sheet.dialog}
      // While a key is being checked the sheet stays open: closing it could
      // not stop the save, which would land after the sheet said "cancelled".
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
      onPointerDown={(e) => {
        pressOnDim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressOnDim.current && !saving) onClose();
      }}
    >
      <div className={sheet.inner}>
        <span aria-hidden="true" className={sheet.handle} />
        <h2 id={titleId} className="text-[26px] font-bold leading-[1.15] tracking-[-0.02em]">
          {`Connect ${name}`}
        </h2>
        {status.connected ? (
          <p className="text-[16px] font-semibold leading-[23px] text-[#4ade80]">
            Connected
            {status.hint ? (
              <>
                {" · "}
                <span aria-hidden="true">••••</span>
                <span className="sr-only">key ending in </span>
                {status.hint}
              </>
            ) : null}
          </p>
        ) : null}
        {showForm ? (
          <form noValidate onSubmit={(e) => void save(e)} className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <label htmlFor={fieldId} className={LABEL_CLASS}>
                API key
              </label>
              <input
                ref={inputRef}
                id={fieldId}
                type="password"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                placeholder={PLACEHOLDER[provider]}
                readOnly={saving}
                onChange={(e) => {
                  setHasText(e.currentTarget.value.trim().length > 0);
                  if (error) setError(null);
                }}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                data-1p-ignore
                data-lpignore="true"
                className={cn(FIELD_CLASS, "font-normal", error && "border-[#fca5a5]/60")}
              />
              {error ? (
                <p id={errorId} role="alert" className={STEP_ERROR_CLASS}>
                  {error}
                </p>
              ) : null}
            </div>
            {/* Busy, it stays focusable (aria-disabled; save() ignores a
                second press), so focus is not dropped mid-check. */}
            <button
              type="submit"
              disabled={!hasText && !saving}
              aria-disabled={saving || undefined}
              aria-busy={saving || undefined}
              className={hasText || saving ? PRIMARY_CLASS : PRIMARY_DISABLED_CLASS}
            >
              {saving ? "Checking\u2026" : "Save key"}
            </button>
            <button
              type="button"
              aria-disabled={saving || undefined}
              className={cn(s.textBtn, "self-center aria-disabled:cursor-default aria-disabled:opacity-60")}
              onClick={() => {
                if (!saving) onClose();
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <>
            <button
              ref={replaceRef}
              type="button"
              disabled={removing}
              onClick={() => {
                setError(null);
                setReplacing(true);
              }}
              className={SECONDARY_CLASS}
            >
              Replace key
            </button>
            {error ? (
              <p role="alert" className={STEP_ERROR_CLASS}>
                {error}
              </p>
            ) : null}
            <button
              type="button"
              aria-disabled={removing || undefined}
              aria-busy={removing || undefined}
              onClick={() => void remove()}
              className={cn(s.textBtn, "self-center aria-disabled:cursor-default")}
            >
              {removing ? "Removing\u2026" : "Remove"}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
