import type { ComponentProps } from "react";
import type { ProfileHeader } from "@/app/(app)/profile/[username]/ProfileHeader";

/** Whose profile it is: the page makes it once and hands it to both of its
 *  layouts, so the phone's and the desktop's can never say different things. */
export type ProfilePerson = ComponentProps<typeof ProfileHeader>["user"] & {
  /** One of the Demo switch's cast: nobody's account, so nothing about them is sent. */
  sample?: boolean;
};

/** The head of it: who they are, and what the reader can do about them. Their drawer has no more. */
export type PersonHead = Pick<
  ProfilePerson,
  | "id"
  | "username"
  | "displayName"
  | "bio"
  | "avatarUrl"
  | "bannerUrl"
  | "walletAddress"
  | "createdAt"
  | "badges"
  | "followersCount"
  | "followingCount"
  | "viewerFollows"
  | "notifyOn"
  | "mutualFollowers"
  | "mutualCount"
  | "portfolio"
  | "trading"
  | "sample"
>;

/** What a follower is told about: the three the server keeps. */
export type NotifyOn = ProfilePerson["notifyOn"];
