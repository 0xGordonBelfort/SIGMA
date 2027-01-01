// The tools' own sentences, as a phone says them: nobody is told of a chain, a deploy, a
// transaction or what the network can't do yet (founder, 2026-12-25: no status words on the
// phone). What a sentence promises about money stays as it is.

const SAID: Record<string, string> = {
  "Royalties aren't available on this network yet.": "Can't show your royalties right now.",
  "This collection has no royalty splitter on chain.": "This collection has no resale royalties.",
  "Creating on chain isn't available right now \u2014 try again shortly.": "Can't create it right now.",
  "Minting isn't available right now \u2014 try again shortly.": "Can't mint it right now.",
  "Minting isn't available here yet.": "Can't do that right now.",
  "Public minting isn't available right now \u2014 try again shortly.": "Can't open it to buyers right now.",
  "Your mint was sent and is still confirming. Tap Mint again in a minute to check \u2014 you won't be charged twice.": "It's still being finished. Slide again in a minute: you won't be charged twice.",
  "That transaction is not confirmed yet. Try again in a moment.": "It's still being finished. Slide again in a minute: you won't be charged twice.",
  "This is still being finished. Press the same button in a minute: you won't be charged again.": "It's still being finished. Slide again in a minute: you won't be charged twice.",
  "Couldn't check on your earlier one just now. Press the same button in a minute: you won't be charged twice.": "Couldn't check on your earlier one just now. Slide again in a minute: you won't be charged twice.",
  "That mint is already recorded, or its piece was taken first. Refresh the page and mint again.": "Somebody got that piece first. Try again for the next one.",
  "Someone minted that piece a moment ago \u2014 nothing was sent. Press Mint again.": "Somebody got that piece first. Try again for the next one.",
  "There's no earlier deploy to pick up \u2014 press Deploy to start a new one.": "There's nothing left to finish. Create it again.",
  "This deploy was prepared for a different wallet than the one you're signed in with. Reload the page and try again.": "It was started with another of your wallets. Load the page again.",
  "Couldn't read this collection from the chain just now. Try again.": "Couldn't load this collection. Try again.",
};

/** What a phone has no word for. */
const NEVER = /\b(chain|deploy\w*|transaction|network|splitter|bps|composit\w*|asset|regenerat\w*)\b/i;

export function plain(words: string | null): string | null {
  if (words === null) return null;
  return SAID[words] ?? (NEVER.test(words) ? "That didn't go through. Try again." : words);
}
