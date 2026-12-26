import "server-only";
import { headers } from "next/headers";

/** True when the browser asking calls itself a phone's. A hint for which of a
 *  page's two layouts to send first, never a rule: the window's real width
 *  decides once the page is awake (components/rewards/phone/TwoLayouts). */
export async function likelyPhone(): Promise<boolean> {
  const name = (await headers()).get("user-agent") ?? "";
  return /iPhone|iPod|Android.+Mobile|Mobile.+Firefox|Windows Phone/i.test(name);
}
