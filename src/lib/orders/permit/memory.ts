// Spot orders: the two small tables of orders that fill by themselves, in memory.
// For the checks and the proofs on local chains, and the reference for what the
// ones on the database answer (server/permitStore.check.ts). Never used in the app.

import type { Try, TryStore } from "../hand/ports";
import type { PermitRow, PermitStore } from "./ports";
import type { PermitWallet } from "./types";

const same = (a: PermitWallet, b: PermitWallet) => a.chain === b.chain && a.network === b.network && a.address === b.address;

export function createMemoryPermitStore(): PermitStore & { rows: PermitRow[] } {
  const rows: PermitRow[] = [];
  const at = (id: string) => rows.find((r) => r.id === id);
  const out = (r: PermitRow): PermitRow => structuredClone(r);
  const sending = (r: PermitRow, now: number) => r.ask !== null && r.ask.takenAt !== null && r.ask.expiresAt > now;
  const each = (userId: string, wallets: readonly PermitWallet[], then: (r: PermitRow) => void = () => {}) => {
    for (const wallet of wallets) {
      let row = rows.find((r) => r.userId === userId && same(r.wallet, wallet));
      if (!row) {
        row = { id: `permit-${rows.length + 1}`, userId, wallet: { ...wallet }, walletId: null, listId: null, signerId: null, grants: null, rulesVersion: 0, verifiedAt: null, ask: null, offAt: null };
        rows.push(row);
      }
      then(row);
    }
  };
  return {
    rows,
    ofAccount: async (userId, on) => rows.filter((r) => r.userId === userId && on.some((o) => o.chain === r.wallet.chain && o.network === r.wallet.network)).map(out),
    async ofWallet(userId, wallet) {
      const row = rows.find((r) => r.userId === userId && same(r.wallet, wallet));
      return row ? out(row) : null;
    },
    async allow(userId, wallets, askedAt) {
      each(userId, wallets, (r) => {
        if (r.offAt !== null && r.offAt < askedAt) r.offAt = null;
      });
    },
    async turnOff(userId, wallets, askedAt) {
      each(userId, wallets, (r) => {
        if (r.offAt === null || r.offAt < askedAt) Object.assign(r, { offAt: askedAt, verifiedAt: null });
      });
    },
    async add(userId, wallets) {
      each(userId, wallets);
    },
    async setList(id, was, is, now) {
      const r = at(id);
      if (!r || r.listId !== was || sending(r, now)) return false;
      Object.assign(r, { walletId: is.walletId, listId: is.listId, signerId: is.signerId, verifiedAt: null, ask: null });
      return true;
    },
    async setAsk(id, ask, now) {
      const r = at(id);
      if (!r || r.offAt !== null || sending(r, now)) return false;
      r.ask = { ...structuredClone(ask), takenAt: null };
      return true;
    },
    async takeAsk(id, askId, now) {
      const r = at(id);
      if (!r || r.offAt !== null || r.ask?.id !== askId || r.ask.takenAt !== null || r.ask.expiresAt <= now) return null;
      r.ask.takenAt = now;
      return out(r);
    },
    async verified(id, askId, rulesVersion, now) {
      const r = at(id);
      if (!r || r.offAt !== null || r.signerId === null || r.ask?.id !== askId) return false;
      Object.assign(r, { grants: r.ask.grants, rulesVersion, verifiedAt: now, ask: null });
      return true;
    },
    async dropAsk(id, askId) {
      const r = at(id);
      if (r?.ask?.id === askId) r.ask = null;
    },
    async signerGone(id, now) {
      const r = at(id);
      if (!r || (r.ask !== null && r.ask.expiresAt > now)) return false;
      Object.assign(r, { signerId: null, verifiedAt: null });
      return true;
    },
    async doubt(id, was) {
      const r = at(id);
      if (r && r.verifiedAt === was) r.verifiedAt = null;
    },
  };
}

export function createMemoryTryStore(): TryStore & { rows: Map<string, Try> } {
  const rows = new Map<string, Try>();
  return {
    rows,
    of: async (ids) => new Map(ids.flatMap((id) => (rows.has(id) ? [[id, structuredClone(rows.get(id) as Try)]] : []))),
    async put(one) {
      if ((rows.get(one.orderId)?.slide ?? 0) <= one.slide) rows.set(one.orderId, structuredClone(one));
    },
  };
}
