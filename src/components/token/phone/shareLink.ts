import { toast } from "@/lib/ui/toast";
import { copyText } from "./copyText";

/** The phone's share sheet about a page of the app; where there is none, or it
 *  is dismissed, the link is copied. `path` starts with a slash. */
export async function shareLink(title: string, path: string): Promise<void> {
  const url = `${window.location.origin}${path}`;
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return;
    } catch {
      // Dismissed, or refused: fall back to the link.
    }
  }
  toast((await copyText(url)) ? "Link copied" : "Couldn't copy the link");
}
