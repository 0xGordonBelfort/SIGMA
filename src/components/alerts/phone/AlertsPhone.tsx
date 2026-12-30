"use client";

// The phone's alerts and their waiting page, fetched only where they are shown: the desktop's
// notifications stand at the same address (see leaderboard/phone/BoardPhone).

import dynamic from "next/dynamic";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

/** While it is on its way the route's own waiting page stays (loading.tsx). */
export const AlertsPhone = dynamic(() => import("./AlertsHome").then((m) => m.AlertsHome));

export const AlertsPhoneFrame = dynamic(() => import("./AlertsFrame").then((m) => m.AlertsFrame), { loading: PhoneGround });

/** The page itself, ahead of its turn. */
export const fetchAlertsPhone = () => void import("./AlertsHome");
