"use client";

// Step 3 · "What should we call you?" (canvas boards Name and Web-Name). The
// profile card on top previews the name and handle as they are typed. The
// @handle is the one thing the steps require (founder, 2026-12-20: "Handle
// required, rest optional"), so this step has no × and Continue waits for a
// handle the server will take. The canvas's Web-Name board left Continue
// ungated by a generator bug; both layouts are gated here, as the spec says.
//
// The field keeps the canvas's input rule (lower case, a leading @ dropped,
// only a–z 0–9 and _, 20 at most); everything else about a handle (reserved,
// blacklisted, taken) is the server's verdict, shown in its own words.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { FIELD_CLASS, LABEL_CLASS } from "@/components/signin/tokens";
import type { AvatarChoice, BannerChoice } from "./presets";
import { HANDLE_CHOSEN_META_KEY } from "./account";
import { patchMe, saveUserMeta } from "./api";
import { CheckIcon } from "./icons";
import { ProfileCard } from "./ProfileCard";
import { ContinueButton, StepError, StepHeading, StepShell, type StepNav } from "./StepShell";
import { handleAllowsContinue, useHandleStatus, type HandleStatus } from "./useHandleStatus";

/** The canvas sets no line-height on labels: "normal", not the app's 1.5. */
const LABEL = `${LABEL_CLASS} leading-[normal]`;

const NAME_MAX = 80; // PatchSchema.displayName
const HANDLE_MAX = 20; // HANDLE_REGEX /^[a-z0-9_]{3,20}$/
const FORM_ID = "onboarding-name-form";

/** The canvas's handle input rule (gen.py NAME_SCRIPT onHandle). */
export function cleanHandleInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, HANDLE_MAX);
}

export function NameStep({
  nav,
  preview,
  name,
  onName,
  currentName,
  handle,
  onHandle,
  currentHandle,
  banner,
  avatar,
  onSaved,
}: {
  nav: StepNav;
  /** Dev preview: no writes, the step just moves on. */
  preview: boolean;
  name: string;
  onName: (v: string) => void;
  /** The name the account shows now: only a changed name is sent. */
  currentName: string;
  handle: string;
  onHandle: (v: string) => void;
  /** The handle the account holds now (answers CURRENT without a request). */
  currentHandle: string;
  banner: BannerChoice;
  avatar: AvatarChoice;
  onSaved: (username: string, displayName: string | null) => void;
}) {
  const [status, setStatus] = useHandleStatus(handle, currentHandle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refocus, setRefocus] = useState(false);
  const handleRef = useRef<HTMLInputElement>(null);
  const ready = handleAllowsContinue(status);

  // After the server turns the handle down, put the cursor back in it.
  useEffect(() => {
    if (!refocus || saving) return;
    setRefocus(false);
    handleRef.current?.focus();
  }, [refocus, saving]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready || saving) return;
    setError(null);
    setSaving(true);
    const username = handle.trim().toLowerCase();
    // Only a name that was typed and changed is sent. An empty one is left out
    // rather than sent as "", which would blank a name the account already
    // shows (the profile form never clears it either).
    const typed = name.trim();
    const displayName = typed && typed !== currentName.trim() ? typed : null;
    if (preview) {
      setSaving(false);
      onSaved(username, displayName);
      return;
    }
    try {
      const saved = await patchMe({ username, ...(displayName ? { displayName } : {}) });
      void saveUserMeta({ [HANDLE_CHOSEN_META_KEY]: true });
      onSaved(saved.username ?? username, displayName);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't save your profile — please try again.";
      // A handle verdict belongs on the handle field, in the server's words.
      if (/handle|username/i.test(message)) {
        setStatus({ state: "UNAVAILABLE", code: /taken/i.test(message) ? "TAKEN" : "", reason: message });
        setRefocus(true);
      } else {
        setError(message);
      }
      setSaving(false);
    }
  }

  const invalid = status.state === "UNAVAILABLE" || status.state === "SHORT";

  return (
    <StepShell
      {...nav}
      navDisabled={nav.navDisabled || saving}
      footer={<ContinueButton form={FORM_ID} disabled={!ready} busy={saving} />}
    >
      <div className="pt-[18px] md:pt-[30px]">
        <ProfileCard variant="name" banner={banner} avatar={avatar} name={name} handle={handle} />
      </div>
      <div className="pt-[22px] md:pt-[26px]">
        <StepHeading size={28} title="What should we call you?" sub="This is how people find you on Sigma." />
      </div>

      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex flex-col gap-4 pt-5 md:gap-5 md:pt-[26px]">
        <div className="flex flex-col gap-2">
          <label htmlFor="onboarding-name" className={LABEL}>
            Name
          </label>
          <input
            id="onboarding-name"
            type="text"
            value={name}
            onChange={(e) => onName(e.target.value.slice(0, NAME_MAX))}
            maxLength={NAME_MAX}
            autoComplete="name"
            placeholder="Your name"
            readOnly={saving}
            className={cn(FIELD_CLASS, "font-normal")}
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <label htmlFor="onboarding-handle" className={LABEL}>
              @handle
            </label>
            <span aria-hidden="true" className="text-[13px] font-normal leading-[normal] tabular-nums text-[#a1a1aa]">
              {handle.length}/{HANDLE_MAX}
            </span>
          </div>
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[17px] font-normal text-[#a1a1aa]"
            >
              @
            </span>
            <input
              ref={handleRef}
              id="onboarding-handle"
              type="text"
              value={handle}
              onChange={(e) => onHandle(cleanHandleInput(e.target.value))}
              maxLength={HANDLE_MAX}
              required
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="yourhandle"
              aria-invalid={invalid || undefined}
              aria-describedby="onboarding-handle-status"
              readOnly={saving}
              className={cn(FIELD_CLASS, "pl-[34px] font-normal", invalid && "border-[#fca5a5]/60")}
            />
          </div>
          <HandleLine status={status} handle={handle} />
        </div>

        {error ? <StepError>{error}</StepError> : null}
      </form>
    </StepShell>
  );
}

/** The one line under the handle: the canvas's two (available, too short),
 *  the profile form's "Checking availability…", and the server's verdicts in
 *  its own words. The account's own handle needs no line (no helper text
 *  under controls). Always in the tree, so screen readers hear each change. */
function HandleLine({ status, handle }: { status: HandleStatus; handle: string }) {
  let content: ReactNode = null;
  switch (status.state) {
    case "AVAILABLE":
      content = (
        <>
          <span
            aria-hidden="true"
            className="flex h-[18px] w-[18px] flex-none items-center justify-center rounded-full bg-[#4ade80]"
          >
            <CheckIcon size={12} weight={3.4} />
          </span>
          <span className="text-[#d4d4d8]">@{handle} is available.</span>
        </>
      );
      break;
    case "SHORT":
      content = <span className="text-[#fca5a5]">Handle must be at least 3 characters.</span>;
      break;
    case "CHECKING":
      content = <span className="text-[#a1a1aa]">Checking availability…</span>;
      break;
    case "UNAVAILABLE":
      content = <span className="text-[#fca5a5]">{status.reason}</span>;
      break;
    default:
      content = null;
  }
  return (
    <p
      id="onboarding-handle-status"
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 text-[14px] font-normal leading-[normal] empty:-mt-2"
    >
      {content}
    </p>
  );
}
