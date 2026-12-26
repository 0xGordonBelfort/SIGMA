import type { ComponentProps } from "react";
import type { ProfileHeader } from "@/app/(app)/profile/[username]/ProfileHeader";

/** Whose profile it is: the page makes it once and hands it to both of its
 *  layouts, so the phone's and the desktop's can never say different things. */
export type ProfilePerson = ComponentProps<typeof ProfileHeader>["user"];

/** What a follower is told about: the three the server keeps. */
export type NotifyOn = ProfilePerson["notifyOn"];
