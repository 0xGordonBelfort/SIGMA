"use client";

// Step 3 · "Who invited you?" (founder, 2027-01-01: "referrals should have the
// opportunity to present that during sign up"). Their @handle or invite code, and the
// person it belongs to shown under it in the picked tile of the Platforms step. Whoever
// came through an invite link finds that person here already. Optional: × and an empty
// field both go on.
//
// Nothing is kept for good here. The answer is saved on the account (ProfileSteps) and
// attached when the steps end, by POST /api/me/bootstrap, the one place that does.
import { useState, type FormEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { FIELD_CLASS, LABEL_CLASS } from "@/components/signin/tokens";
import { CheckIcon } from "./icons";
import { cleanInvite, type Inviter } from "./invite";
import { ContinueButton, StepHeading, StepShell, type StepNav } from "./StepShell";
import { inviteAllowsContinue, useInviter, type InviterStatus } from "./useInviter";

/** The canvas sets no line-height on labels: "normal", not the app's 1.5. */
const LABEL = `${LABEL_CLASS} leading-[normal]`;
const FORM_ID = "onboarding-invite-form";

export function InviteStep({
  nav,
  value,
  onValue,
  known,
  onContinue,
}: {
  nav: StepNav;
  value: string;
  onValue: (v: string) => void;
  /** Whoever this account already names: the link's sender, or the last answer. */
  known: Inviter | null;
  /** The person the field names; null when it names nobody. `asTyped` stands in for a
   *  name that could not be looked up. */
  onContinue: (answer: { person: Inviter | null; asTyped: string | null }) => Promise<void>;
}) {
  const status = useInviter(value, known);
  const [saving, setSaving] = useState(false);
  const ready = inviteAllowsContinue(status);
  const wrong = status.state === "NOBODY" || status.state === "SELF";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    await onContinue({
      person: status.state === "FOUND" ? status.person : null,
      asTyped: status.state === "UNKNOWN" ? value : null,
    });
    setSaving(false);
  }

  return (
    <StepShell
      {...nav}
      navDisabled={nav.navDisabled || saving}
      footer={<ContinueButton form={FORM_ID} disabled={!ready} busy={saving} />}
    >
      <div className="pt-[30px]">
        <StepHeading title="Who invited you?" sub="Add their @handle or invite code." />
      </div>

      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex flex-col gap-3 pt-[26px]">
        <div className="flex flex-col gap-2">
          <label htmlFor="onboarding-invite" className={LABEL}>
            Invited by
          </label>
          <input
            id="onboarding-invite"
            type="text"
            value={value}
            onChange={(e) => onValue(cleanInvite(e.target.value))}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="@handle or code"
            aria-invalid={wrong || undefined}
            aria-describedby="onboarding-invite-status"
            readOnly={saving}
            className={cn(FIELD_CLASS, "font-normal", wrong && "border-[#fca5a5]/60")}
          />
        </div>
        <InviterLine status={status} />
      </form>
    </StepShell>
  );
}

/** What the field found: the person, or one line. Always in the tree, so a screen reader
 *  hears each change. */
function InviterLine({ status }: { status: InviterStatus }) {
  let content: ReactNode = null;
  if (status.state === "FOUND") content = <PersonTile person={status.person} />;
  else if (status.state === "CHECKING") content = <span className="text-[#a1a1aa]">Looking…</span>;
  else if (status.state === "NOBODY") content = <span className="text-[#fca5a5]">Nobody has that @handle or code.</span>;
  else if (status.state === "SELF") content = <span className="text-[#fca5a5]">That&apos;s you. Add the person who invited you.</span>;
  return (
    <div
      id="onboarding-invite-status"
      role="status"
      aria-live="polite"
      className="text-[14px] font-normal leading-[normal] empty:-mt-3"
    >
      {content}
    </div>
  );
}

/** The Platforms step's picked tile, with a person in it. */
function PersonTile({ person }: { person: Inviter }) {
  return (
    <div className="relative mt-1 flex h-[72px] min-w-0 items-center gap-3 rounded-[18px] border border-[#4ade80] bg-[#141416] px-3 shadow-[inset_0_0_0_1px_#4ade80]">
      <Avatar src={person.avatarUrl} alt={person.username} size={48} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[17px] font-bold leading-[22px] text-white">{person.displayName || person.username}</span>
        <span className="block truncate text-[15px] leading-5 text-[#a1a1aa]">@{person.username}</span>
      </span>
      <span
        aria-hidden="true"
        className="absolute -right-[7px] -top-[7px] flex h-5 w-5 items-center justify-center rounded-full bg-[#4ade80] shadow-[0_0_0_2px_#000000]"
      >
        <CheckIcon size={11} weight={3.6} />
      </span>
    </div>
  );
}
