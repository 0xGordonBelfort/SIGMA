"use client";

// The phone's settings pages and the top they wait under, fetched only where they are shown: the
// desktop's stand at the same addresses, and the typeface that comes with these would change them
// (see alerts/phone/AlertsPhone).

import dynamic from "next/dynamic";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

/** While one is on its way the route's own waiting page stays (loading.tsx). */
export const SettingsPhone = dynamic(() => import("./SettingsHome").then((m) => m.SettingsHome));
export const WalletPhone = dynamic(() => import("./WalletPage").then((m) => m.WalletPage));
export const PrivacyPhone = dynamic(() => import("./PrivacyPage").then((m) => m.PrivacyPage));

/** Each of the pages asks for it once it stands, so that the next one's top is there with the tap. */
export const WaitingFrame = warmableLazy(
  () => import("./SettingsFrame"),
  (m) => m.SettingsFrame,
  PhoneGround
);

/** The page itself, ahead of its turn. */
export const fetchSettingsPhone = (pathname: string) => void (pathname === "/settings/wallet" ? import("./WalletPage") : pathname === "/settings/privacy" ? import("./PrivacyPage") : import("./SettingsHome"));
