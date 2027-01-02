// One turn: what was said, and what Max says to it.
//
//   listen    what was held down is made out, or the words that were typed are taken
//   answer    a bare yes or no is about what he read back, and no model sees it
//   think     everything else goes to the model that was picked, with its tools
//
// A yes counts from the moment the request came in, not from when it was made out: the
// person said it in time.

import "server-only";
import { isKeyProvider } from "@/lib/connected-apps/providers";
import { no, say, unsure, yes, type Told, type Who } from "./act";
import { think } from "./brain";
import { hear } from "./ear";
import { house } from "./house";
import { bookOr } from "./perps/book";
import { mainnet, readPurse } from "./purse";
import { shown, waitingOf, walletOf } from "./store";
import type { TurnAbout, TurnAnswer } from "./types";
import { answerIn, SAY } from "./words";

/** From the request to the last word of the model. The route has a minute. */
const THINKS_MS = 44_000;

export interface TurnIn {
  userId: string;
  about: TurnAbout;
  said: { audio: Blob } | { text: string };
  /** When the request came in. */
  at: Date;
  stocksHere: boolean;
  perpsHere: boolean;
  demo: boolean;
}

export async function turn({ userId, about, said, at, stocksHere, perpsHere, demo }: TurnIn): Promise<TurnAnswer> {
  const { model, looking, waiting } = about;
  // Read while he listens: both take about a second.
  const wallet = model ? await walletOf(userId, model) : null;
  const reading = wallet
    ? readPurse(wallet, mainnet()).catch((e: unknown) => {
        console.warn("[max] the wallet could not be read:", e instanceof Error ? `${e.name}: ${e.message}` : e);
        return null;
      })
    : null;
  const perps = wallet ? bookOr(wallet, "unread" as const) : null;

  let text: string;
  let sure = true;
  if ("audio" in said) {
    const heard = await hear(said.audio);
    if (typeof heard === "string") return { heard: null, ...(heard === "deaf" ? { deaf: true as const } : {}), reply: SAY.notCaught, action: null, job: null };
    ({ text, sure } = heard);
  } else text = said.text;

  const out = ({ reply, action, job, show }: Told): TurnAnswer => ({ heard: text, reply, ...(show ? { show } : {}), action: action && shown(action), job });
  if (!model) return out(say(await house(text, about.said, demo)));

  const who: Who | null = wallet && { userId, model, wallet, stocksHere, perpsHere };
  if (who) {
    const is = answerIn(text);
    // A yes that was hardly heard is asked for again.
    const told = is === "no" ? await no(who) : is === "yes" && sure ? await yes(who, waiting, at, /\bconfirm/i.test(text)) : is ? await unsure(who) : null;
    if (told) return out(told);
  }

  if (!isKeyProvider(model)) return out(say(SAY.noModel));
  return out(
    await think({ userId, model, who, purse: await reading, perps: await perps, waiting: await waitingOf(userId), looking, said: about.said, text, until: at.getTime() + THINKS_MS })
  );
}
