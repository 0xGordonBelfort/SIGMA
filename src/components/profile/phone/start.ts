// Where the phone's profile opens, from the address.
//
// ⚠️ No "use client" here: the server's page reads this, and a value from a
// client file is not a value there once the app is built (profile-tabs.ts).

import type { ActKind } from "./ActivityList";
import type { ProfileTab } from "./PhoneTabs";

/** The phone has three tabs to the desktop's five. A link to one of the
 *  desktop's opens the one that has the same thing in it. */
export function phoneStart(asked: string | undefined): { tab: ProfileTab; kind?: ActKind } {
  switch (asked) {
    case "thesis":
    case "callouts":
      return { tab: "thesis" };
    case "activity":
      return { tab: "activity" };
    case "posts":
      return { tab: "activity", kind: "posts" };
    case "launches":
      return { tab: "activity", kind: "launches" };
    default:
      return { tab: "positions" };
  }
}
