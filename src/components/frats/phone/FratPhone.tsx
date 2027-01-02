"use client";

// The phone's frat page and its room, each fetched only where it is shown: the desktop's stand at
// the same addresses (see alerts/phone/AlertsPhone).

import dynamic from "next/dynamic";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

export const FratPagePhone = dynamic(() => import("./FratPage").then((m) => m.FratPage), { loading: PhoneGround });
export const FratRoomPhone = dynamic(() => import("./Room").then((m) => m.Room), { loading: PhoneGround });
