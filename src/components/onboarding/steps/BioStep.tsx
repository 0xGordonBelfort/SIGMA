"use client";

// Step 5 · "Add a bio" (canvas boards Bio and Web-Bio). Up to 280 characters
// (PatchSchema.bio), the counter inside the box. Continue is always enabled:
// an empty bio is fine (founder, 2026-12-20: everything but the handle is
// optional). A bio that was typed (and differs from the saved one) is saved
// first; then the steps finish.
import { useState } from "react";
import { LABEL_CLASS } from "@/components/signin/tokens";
import { patchMe } from "./api";
import { ContinueButton, StepError, StepHeading, StepShell, type StepNav } from "./StepShell";

/** The canvas sets no line-height on labels: "normal", not the app's 1.5. */
const LABEL = `${LABEL_CLASS} leading-[normal]`;

const BIO_MAX = 280;

export function BioStep({
  nav,
  preview,
  bio,
  onBio,
  currentBio,
  onBioSaved,
  finishing,
  finishMessage,
  onDone,
}: {
  nav: StepNav;
  preview: boolean;
  bio: string;
  onBio: (v: string) => void;
  /** The bio the account has now: only a changed one is sent. */
  currentBio: string;
  onBioSaved: (bio: string) => void;
  finishing: boolean;
  finishMessage: { tone: "error" | "note"; text: string } | null;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onContinue() {
    if (saving || finishing) return;
    setError(null);
    const text = bio.trim();
    if (text && text !== currentBio.trim() && !preview) {
      setSaving(true);
      try {
        await patchMe({ bio: text });
        onBioSaved(text);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't save your profile — please try again.");
        setSaving(false);
        return;
      }
      setSaving(false);
    }
    onDone();
  }

  return (
    <StepShell
      {...nav}
      navDisabled={nav.navDisabled || saving}
      footer={<ContinueButton onClick={onContinue} busy={saving || finishing} />}
    >
      <div className="pt-[30px]">
        <StepHeading title="Add a bio" sub="A line or two for your profile. You can change it any time." />
      </div>

      <div className="flex flex-col gap-4 pt-[26px]">
        <div className="flex flex-col gap-2">
          <label htmlFor="onboarding-bio" className={LABEL}>
            Bio
          </label>
          <div className="relative">
            <textarea
              id="onboarding-bio"
              value={bio}
              onChange={(e) => onBio(e.target.value.slice(0, BIO_MAX))}
              maxLength={BIO_MAX}
              placeholder="What do you trade, and why?"
              aria-describedby="onboarding-bio-count"
              readOnly={saving || finishing}
              className="block h-[150px] w-full resize-none rounded-[18px] border border-[#2c2c31] bg-[#141416] px-4 pb-[30px] pt-[14px] text-[17px] font-normal leading-6 text-white transition placeholder:text-[#8b8b94] focus:border-white focus:outline-none motion-reduce:transition-none"
            />
            <span
              id="onboarding-bio-count"
              className="pointer-events-none absolute bottom-[10px] right-[14px] text-[13px] font-normal leading-[normal] tabular-nums text-[#a1a1aa]"
            >
              {bio.length} / {BIO_MAX}
            </span>
          </div>
        </div>
        {error ? <StepError>{error}</StepError> : null}
        {finishMessage?.tone === "error" ? <StepError>{finishMessage.text}</StepError> : null}
        {finishMessage?.tone === "note" ? (
          <p role="status" className="text-[14px] font-normal leading-[20px] text-[#a1a1aa]">
            {finishMessage.text}
          </p>
        ) : null}
      </div>
    </StepShell>
  );
}
