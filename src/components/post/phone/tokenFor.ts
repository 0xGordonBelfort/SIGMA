// The page of a token that a card or a row names: off the board that is up, and by its address for
// the rest. Null where there is none to open.

import { boardTokenFor } from "@/components/feed/home/LaunchRows";
import { foundLaunch, foundThesis } from "@/components/token/phone/linkable";
import { lastBoard } from "@/lib/terminal/useTerminalColumns";
import type { PostThesis } from "@/lib/thesis/tokenTheses";

export function tokenFor(card: PostThesis, every: Parameters<typeof foundThesis>[2], demo: boolean) {
  const columns = lastBoard("trending", demo);
  const launches = columns ? [...columns.graduated, ...columns.mid, ...columns.new].map((e) => foundLaunch(boardTokenFor(e), e.launch)) : [];
  return foundThesis(card.thesis, launches, every, card)?.open() ?? null;
}
