// One card for each model: its key, its wallet, its rules. And how it comes by a wallet.
//
// ── A WALLET IS PROVED, NOT NAMED ──
// The browser does not say which address is the model's. It hands in the token Privy
// signed for whoever is signed in there, Privy's own record is asked for the wallets of
// that person, and the model is given one that was made beside their own
// (privy/selectWallet.ts). That it is the same person as the account's is held against
// the wallet the account was given at sign-up.

import "server-only";
import { keyTableExists, readKeyStatuses } from "@/lib/connected-apps/store";
import { isKeyProvider, NO_KEY } from "@/lib/connected-apps/providers";
import { prisma } from "@/lib/prisma";
import { walletsForIdentityToken } from "@/lib/privy/server";
import { caip2For } from "@/lib/wallets/chains";
import { canHear } from "./ear";
import { withPerps } from "./perps/book";
import { mainnet, readPurse, walletOn, type Purse } from "./purse";
import { OFFERED } from "./rules";
import { giveWallet, rulesOf, shown, tablesThere, takenOf, underWay, walletOf, walletsOf, type AgentWallet } from "./store";
import { MODEL_IDS, type MaxState, type ModelCard, type ModelId, type SetUpAnswer } from "./types";

type Keys = Awaited<ReturnType<typeof readKeyStatuses>>;
const keysOf = async (userId: string): Promise<Keys> => ((await keyTableExists()) ? readKeyStatuses(userId) : { grok: NO_KEY, claude: NO_KEY });

/** `purse`: null where it could not be read. */
async function cardWith(model: ModelId, keys: Keys, w: AgentWallet | null, purse: Purse | null): Promise<ModelCard> {
  // ChatGPT has no way in yet (connected-apps/providers.ts).
  const key = isKeyProvider(model) ? keys[model] : NO_KEY;
  return { model, connected: key.connected, hint: key.hint, wallet: w && (await withPerps(w, walletOn(w.solana, purse), purse?.todayUsd ?? null)), rules: w && rulesOf(w), paused: !!w?.pausedAt };
}
async function drawn(model: ModelId, keys: Keys, w: AgentWallet | null): Promise<ModelCard> {
  const purse = w
    ? await readPurse(w, mainnet()).catch((e: unknown) => {
        console.warn("[max] a wallet could not be read:", e instanceof Error ? `${e.name}: ${e.message}` : e);
        return null;
      })
    : null;
  return cardWith(model, keys, w, purse);
}
/** The same, out of what was read for this turn already. */
export const cardOfTurn = async (w: AgentWallet, purse: Purse | null): Promise<ModelCard> => cardWith(w.model as ModelId, await keysOf(w.userId), w, purse);

export async function modelCard(userId: string, model: ModelId): Promise<ModelCard> {
  return drawn(model, await keysOf(userId), await walletOf(userId, model));
}

export async function stateOf(userId: string): Promise<MaxState> {
  const keys = await keysOf(userId);
  const wallets = await walletsOf(userId);
  return {
    unlocked: true,
    models: await Promise.all(MODEL_IDS.map((m) => drawn(m, keys, wallets.find((w) => w.model === m) ?? null))),
    working: wallets.length > 0 ? (await underWay(userId)).map(shown) : [],
    kinds: [...OFFERED],
    hears: canHear(),
  };
}
/** For an account that MAXX AI is not open to. Nothing of it is read. */
export const LOCKED: MaxState = {
  unlocked: false,
  models: MODEL_IDS.map((model) => ({ model, connected: false, hint: null, wallet: null, rules: null, paused: false })),
  working: [],
  kinds: [...OFFERED],
  hears: false,
};

/** Give this model its wallet, once. `make`: there is none to give yet, and the device has
 *  to make one. A string is why not. */
export async function setUp(userId: string, model: ModelId, identityToken: string): Promise<SetUpAnswer | string> {
  if (!(await tablesThere())) return "I can't set up a wallet right now.";
  const keys = await keysOf(userId);
  if (!isKeyProvider(model) || !keys[model].connected) return "Connect it first, then set up its wallet.";
  const has = await walletOf(userId, model);
  if (has) return { card: await drawn(model, keys, has) };

  const theirs = await walletsForIdentityToken(identityToken);
  if (!theirs) return "Your sign-in has run out. Sign in again, then set it up.";
  const linked = new Set(
    (await prisma.wallet.findMany({ where: { userId, caip2: caip2For("solana"), provider: "PRIVY_EMBEDDED" }, select: { address: true } })).map((w) => w.address)
  );
  if (!theirs.own.some((w) => w.chainType === "solana" && linked.has(w.address))) return "Your own wallet is still being set up. Try again in a moment.";

  const spare = theirs.more.filter((w) => w.chainType === "solana" && w.embedded && !w.imported).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  for (;;) {
    const taken = await takenOf(spare.map((w) => w.address));
    const free = spare.find((w) => !taken.has(w.address));
    // Two requests at once: whoever was second has what the first one gave. And where the
    // first one was for another model, the next free one.
    const given = (free && (await giveWallet(userId, model, { address: free.address, id: free.privyWalletId }))) || (await walletOf(userId, model));
    if (given) return { card: await drawn(model, keys, given) };
    if (!free) return { make: true };
  }
}
