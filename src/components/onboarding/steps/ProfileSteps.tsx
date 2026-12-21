"use client";

// The profile steps after sign-in, at /onboarding (founder-approved canvas,
// 2026-12-20): 1 Platforms · 2 Connect X · 3 Name and @handle · 4 Picture and
// banner · 5 Bio, then the signup award at /welcome.
//
// Founder decisions this follows (2026-12-20, "Handle required, rest
// optional"):
//   · × (Skip) on Platforms and Connect X goes to the Name step; the Name step
//     has no ×; × on the picture step or on Bio finishes the steps.
//   · A skipped picture or banner gets a preset (graphite picture, Ripple
//     banner): POST /api/me/onboarded fills them in.
//   · An account that signed in with X and already has X linked does not see
//     the Connect X step (spec), so it has four steps.
//
// Finishing (after Bio, or × on the picture step or Bio): POST
// /api/me/bootstrap (best effort), POST /api/me/onboarded, then a full page
// load of /welcome?next=… — the award page decides whether the account gets
// the 1,000 Diamond Points.
//
// Every step's state lives here, so Back and forward keep what was typed.
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { noticeFor } from "@/components/marketing/XConnectButton";
import { ONBOARDING_PATH } from "@/app/onboarding/onboarding-state";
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
import { STEP_TITLES, type ProfileStepsProps, type StepId, type XResult } from "./steps";
import type { StepNav } from "./StepShell";
import { PlatformsStep } from "./PlatformsStep";
import { ConnectXStep } from "./ConnectXStep";
import { NameStep } from "./NameStep";
import { PhotosStep, type PhotoUploads } from "./PhotosStep";
import { BioStep } from "./BioStep";

type FinishMessage = { tone: "error" | "note"; text: string } | null;

/** The X round trip's failure in the app's own words (XConnectButton). */
function xErrorText(result: XResult | null): string | null {
  if (!result || result.code === "connected") return null;
  return noticeFor(result.code, null, result.reason)?.text ?? null;
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function ProfileSteps({
  mode = "live",
  next,
  initialStep = "platforms",
  account,
  x,
}: ProfileStepsProps) {
  const preview = mode === "preview";

  const skipConnectX = account.signInMethod === "x" && x.connected;
  const steps = useMemo<StepId[]>(
    () => (skipConnectX ? ["platforms", "name", "photos", "bio"] : ["platforms", "connectx", "name", "photos", "bio"]),
    [skipConnectX]
  );

  const [step, setStep] = useState<StepId>(() =>
    steps.includes(initialStep) ? initialStep : initialStep === "connectx" ? "name" : "platforms"
  );
  // Becomes true on the first move, so each later step takes focus.
  const [entered, setEntered] = useState(false);

  // 1 · Platforms
  const [picks, setPicks] = useState<PlatformId[]>(account.platforms);
  const [savedPicks, setSavedPicks] = useState<PlatformId[]>(account.platforms);
  const [savingPicks, setSavingPicks] = useState(false);
  const [switching, setSwitching] = useState(false);

  // 2 · Connect X
  const [xConnected, setXConnected] = useState(x.connected || x.result?.code === "connected");
  const [xConnecting, setXConnecting] = useState(false);
  const [xError, setXError] = useState<string | null>(() => xErrorText(x.result));

  // 3 · Name and @handle
  const [name, setName] = useState(account.displayName);
  const [savedName, setSavedName] = useState(account.displayName);
  const [handle, setHandle] = useState(account.prefillHandle);
  const [savedHandle, setSavedHandle] = useState(account.username);

  // 4 · Picture and banner
  const [banner, setBanner] = useState<BannerChoice>(() => bannerChoiceFrom(account.bannerUrl));
  const [avatar, setAvatar] = useState<AvatarChoice>(() => avatarChoiceFrom(account.avatarUrl));
  const [uploads, setUploads] = useState<PhotoUploads>(() => {
    const b = bannerChoiceFrom(account.bannerUrl);
    const a = avatarChoiceFrom(account.avatarUrl);
    return { banner: b.kind === "custom" ? b.url : null, avatar: a.kind === "custom" ? a.url : null, x: null };
  });

  // 5 · Bio
  const [bio, setBio] = useState(account.bio);
  const [savedBio, setSavedBio] = useState(account.bio);

  // The end
  const [finishing, setFinishing] = useState(false);
  const [finishMessage, setFinishMessage] = useState<FinishMessage>(null);

  useEffect(() => {
    document.title = STEP_TITLES[step];
  }, [step]);

  // The X round trip lands here with ?x=…; drop it so a reload does not show
  // the result again. `null` state, so Next's router keeps its own.
  useEffect(() => {
    if (preview) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("x") && !url.searchParams.has("x_reason")) return;
    url.searchParams.delete("x");
    url.searchParams.delete("x_reason");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [preview]);

  // Back from X (or the sign-in page) can restore this page from the
  // back-forward cache mid-spinner; un-stick it.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setXConnecting(false);
      setSwitching(false);
      setFinishing(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  function go(to: StepId | undefined) {
    if (!to) return;
    setEntered(true);
    setXError(null);
    setFinishMessage(null);
    setStep(to);
  }
  const after = (id: StepId) => steps[steps.indexOf(id) + 1];

  const locked = finishing || switching || savingPicks || xConnecting;
  function navFor(id: StepId, onSkip?: () => void): StepNav {
    const i = steps.indexOf(id);
    return {
      index: i + 1,
      count: steps.length,
      onBack: i > 0 ? () => go(steps[i - 1]) : undefined,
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

  /* ── 2 · Connect X ── */

  function connectX() {
    setXError(null);
    if (preview) {
      setXConnected(true);
      return;
    }
    if (!x.configured) {
      setXError("X linking isn't available on this deployment yet.");
      return;
    }
    setXConnecting(true);
    const back = next === "/feed" ? ONBOARDING_PATH : `${ONBOARDING_PATH}?next=${encodeURIComponent(next)}`;
    window.location.assign(`/api/x/connect?next=${encodeURIComponent(back)}`);
  }

  /* ── 3 · Name ── */

  function nameSaved(username: string, displayName: string | null) {
    setSavedHandle(username);
    setHandle(username);
    if (displayName) setSavedName(displayName);
    go(after("name"));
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
      await finishOnboarding(savedHandle);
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
    case "connectx":
      return (
        <ConnectXStep
          key="connectx"
          nav={navFor("connectx", () => go("name"))}
          method={account.signInMethod}
          connected={xConnected}
          connecting={xConnecting}
          error={xError}
          onConnect={connectX}
          onContinue={() => go(after("connectx"))}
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
          uploads={uploads}
          onUploads={setUploads}
          xPictureUrl={x.pictureUrl}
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
