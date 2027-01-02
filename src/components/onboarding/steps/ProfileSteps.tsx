"use client";

// The profile steps after sign-in, at /onboarding (founder-approved canvas,
// 2026-12-20): 1 Platforms · 2 Name and @handle · 3 Who invited you ·
// 4 Picture and banner · 5 Bio, then the signup award at /welcome. The same
// for every account. Who invited you joined them on 2027-01-01 (founder:
// "referrals should have the opportunity to present that during sign up").
// Connect X moved to the welcome tour's Connected Apps slide, right after
// MAXX AI (founder, 2026-12-21); ConnectXStep.tsx is no longer mounted.
//
// Founder decisions this follows (2026-12-20, "Handle required, rest
// optional"):
//   · × (Skip) on Platforms goes to the Name step; the Name step has no ×;
//     × on Who invited you goes on to the picture step; × there or on Bio
//     finishes the steps.
//   · A skipped picture or banner gets a preset (graphite picture, Ripple
//     banner): POST /api/me/onboarded fills them in.
//
// Finishing (after Bio, or × on the picture step or Bio): POST
// /api/me/bootstrap (best effort), POST /api/me/onboarded, then a full page
// load of /welcome?next=… — the award page decides whether the account gets
// the 1,000 Diamond Points.
//
// Every step's state lives here, so Back and forward keep what was typed.
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { finishOnboarding, saveUserMeta, welcomeHref } from "./api";
import {
  PLATFORMS_META_KEY,
  avatarChoiceFrom,
  bannerChoiceFrom,
  cleanPlatformIds,
  type AvatarChoice,
  type BannerChoice,
  type PlatformId,
} from "./presets";
import { STEP_IDS, STEP_TITLES, isStepId, type ProfileStepsProps, type StepId } from "./steps";
import type { StepNav } from "./StepShell";
import type { Inviter } from "./invite";
import { PlatformsStep } from "./PlatformsStep";
import { NameStep } from "./NameStep";
import { InviteStep } from "./InviteStep";
import { PhotosStep } from "./PhotosStep";
import { BioStep } from "./BioStep";

type FinishMessage = { tone: "error" | "note"; text: string } | null;

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function ProfileSteps({
  mode = "live",
  next,
  initialStep = "platforms",
  account,
}: ProfileStepsProps) {
  const preview = mode === "preview";

  // Anything that is not a step (the retired Connect X id among them) opens
  // Platforms.
  const [step, setStep] = useState<StepId>(() => (isStepId(initialStep) ? initialStep : "platforms"));
  // Becomes true on the first move, so each later step takes focus.
  const [entered, setEntered] = useState(false);

  // 1 · Platforms
  const [picks, setPicks] = useState<PlatformId[]>(account.platforms);
  const [savedPicks, setSavedPicks] = useState<PlatformId[]>(account.platforms);
  const [savingPicks, setSavingPicks] = useState(false);
  const [switching, setSwitching] = useState(false);

  // 2 · Name and @handle
  const [name, setName] = useState(account.displayName);
  const [savedName, setSavedName] = useState(account.displayName);
  const [handle, setHandle] = useState(account.prefillHandle);
  const [savedHandle, setSavedHandle] = useState(account.username);

  // 3 · Who invited them: the field, whoever it last found, and the answer
  const [invite, setInvite] = useState(account.invitedBy ? `@${account.invitedBy.username}` : "");
  const [inviter, setInviter] = useState<Inviter | null>(account.invitedBy);
  const [invitedBy, setInvitedBy] = useState<string | null>(invite || null);

  // 4 · Picture and banner
  const [banner, setBanner] = useState<BannerChoice>(() => bannerChoiceFrom(account.bannerUrl));
  const [avatar, setAvatar] = useState<AvatarChoice>(() => avatarChoiceFrom(account.avatarUrl));

  // 5 · Bio
  const [bio, setBio] = useState(account.bio);
  const [savedBio, setSavedBio] = useState(account.bio);

  // The end
  const [finishing, setFinishing] = useState(false);
  const [finishMessage, setFinishMessage] = useState<FinishMessage>(null);

  useEffect(() => {
    document.title = STEP_TITLES[step];
  }, [step]);

  // A page restored from the back-forward cache can come back mid-spinner;
  // un-stick it.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setSwitching(false);
      setFinishing(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  function go(to: StepId | undefined) {
    if (!to) return;
    setEntered(true);
    setFinishMessage(null);
    setStep(to);
  }
  const after = (id: StepId) => STEP_IDS[STEP_IDS.indexOf(id) + 1];

  const locked = finishing || switching || savingPicks;
  function navFor(id: StepId, onSkip?: () => void): StepNav {
    const i = STEP_IDS.indexOf(id);
    return {
      index: i + 1,
      count: STEP_IDS.length,
      onBack: i > 0 ? () => go(STEP_IDS[i - 1]) : undefined,
      onSkip,
      navDisabled: locked,
      focusHeading: entered,
    };
  }

  /* ── 1 · Platforms ── */

  function togglePick(id: PlatformId) {
    setPicks((cur) => cleanPlatformIds(cur.includes(id) ? cur.filter((v) => v !== id) : [...cur, id]));
  }

  async function platformsContinue() {
    if (savingPicks) return;
    if (!preview && !sameIds(picks, savedPicks)) {
      setSavingPicks(true);
      await saveUserMeta({ [PLATFORMS_META_KEY]: picks });
      setSavedPicks(picks);
      setSavingPicks(false);
    }
    go(after("platforms"));
  }

  // The way out of the WRONG account (ProfileSetupForm's escape hatch, same
  // mechanism): sign out, wipe the per-user sigma:* storage, then a hard load
  // of /login?switch=1, which the middleware lets a live session reach and
  // which signs out again on arrival if the call above failed.
  async function switchAccount() {
    if (switching || preview) return;
    setSwitching(true);
    try {
      await createClient().auth.signOut();
    } catch {
      /* best effort: /login?switch=1 signs out again */
    }
    clearUserLocalState();
    window.location.replace("/login?switch=1");
  }

  /* ── 2 · Name ── */

  function nameSaved(username: string, displayName: string | null) {
    setSavedHandle(username);
    setHandle(username);
    if (displayName) setSavedName(displayName);
    go(after("name"));
  }

  /* ── 3 · Who invited them ── */

  // Parked on the account, where an invite link's code stands too, so it is still
  // there when they come back another day. It is attached at the end.
  async function inviteContinue({ person, asTyped }: { person: Inviter | null; asTyped: string | null }) {
    const answer = person ? `@${person.username}` : asTyped;
    if (!preview && answer !== invitedBy) await saveUserMeta({ referrer: answer });
    setInvitedBy(answer);
    if (person) setInviter(person);
    go(after("invite"));
  }

  /* ── The end ── */

  async function finish() {
    if (finishing) return;
    setFinishMessage(null);
    setFinishing(true);
    if (preview) {
      setFinishing(false);
      setFinishMessage({
        tone: "note",
        text: `Preview: signed in, this would mark the profile done and open ${welcomeHref(next)}.`,
      });
      return;
    }
    try {
      await finishOnboarding(savedHandle, invitedBy);
    } catch (e) {
      setFinishMessage({
        tone: "error",
        text: e instanceof Error ? e.message : "Couldn't finish setting up your profile. Try again.",
      });
      setFinishing(false);
      return;
    }
    // A full page load: the award and the app render against the finished
    // account, never a payload cached from before.
    window.location.replace(welcomeHref(next));
  }


  switch (step) {
    case "platforms":
      return (
        <PlatformsStep
          key="platforms"
          nav={navFor("platforms", () => go("name"))}
          picks={picks}
          onToggle={togglePick}
          onContinue={platformsContinue}
          busy={savingPicks}
          onSwitchAccount={switchAccount}
          switching={switching}
        />
      );
    case "name":
      return (
        <NameStep
          key="name"
          nav={navFor("name")}
          preview={preview}
          name={name}
          onName={setName}
          currentName={savedName}
          handle={handle}
          onHandle={setHandle}
          currentHandle={savedHandle}
          banner={banner}
          avatar={avatar}
          onSaved={nameSaved}
        />
      );
    case "invite":
      return (
        <InviteStep
          key="invite"
          nav={navFor("invite", () => go(after("invite")))}
          value={invite}
          onValue={setInvite}
          known={inviter}
          onContinue={inviteContinue}
        />
      );
    case "photos":
      return (
        <PhotosStep
          key="photos"
          nav={navFor("photos", finish)}
          preview={preview}
          name={name}
          handle={handle || savedHandle}
          banner={banner}
          onBanner={setBanner}
          avatar={avatar}
          onAvatar={setAvatar}
          finishing={finishing}
          finishMessage={finishMessage}
          onSaved={() => go(after("photos"))}
        />
      );
    case "bio":
      return (
        <BioStep
          key="bio"
          nav={navFor("bio", finish)}
          preview={preview}
          bio={bio}
          onBio={setBio}
          currentBio={savedBio}
          onBioSaved={setSavedBio}
          finishing={finishing}
          finishMessage={finishMessage}
          onDone={finish}
        />
      );
  }
}
