// An imitation of how Privy read a list of rules, for the orders' own checks and
// proofs. NOT Privy: their pages say what a rule means, and this does what they
// say, as strictly as they can be read (an address is compared letter by letter,
// an address out of a lookup table never matches, a method with no rule is
// refused). What only the real service can show is on the list for the test
// network (scripts/spot-orders-privy-check.ts).

import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { decodeFunctionData, parseTransaction, type Abi, type Hex } from "viem";

export interface ImitationRule {
  name: string;
  method: string;
  conditions: Record<string, unknown>[];
  action: string;
}

/** One thing a rule can be asked about: an instruction, or a transaction. */
interface Subject {
  read(condition: Record<string, unknown>): string | null;
}

// ── Reading an instruction by a program's own description ──

type Idl = {
  instructions: { name: string; discriminator: number[]; accounts: { name: string }[]; args: { name: string; type: unknown }[] }[];
};

/** One borsh value: as text where it can be compared, else null; and what is left. */
function readArg(type: unknown, data: Uint8Array, at: number): { text: string | null; next: number } {
  const int = (bytes: number) => {
    if (at + bytes > data.length) throw new Error("too short");
    let n = 0n;
    for (let i = bytes - 1; i >= 0; i--) n = (n << 8n) | BigInt(data[at + i]);
    return { text: n.toString(), next: at + bytes };
  };
  if (type === "u8") return int(1);
  if (type === "u16") return int(2);
  if (type === "u32") return int(4);
  if (type === "u64") return int(8);
  if (type === "u128") return int(16);
  if (type === "bool") {
    const b = int(1);
    if (b.text !== "0" && b.text !== "1") throw new Error("not a bool");
    return { text: b.text === "1" ? "true" : "false", next: b.next };
  }
  if (type === "pubkey") {
    if (at + 32 > data.length) throw new Error("too short");
    return { text: bs58.encode(data.slice(at, at + 32)), next: at + 32 };
  }
  const of = type as { vec?: unknown; array?: [unknown, number] };
  if (of.array) {
    let next = at;
    for (let i = 0; i < of.array[1]; i++) next = readArg(of.array[0], data, next).next;
    return { text: null, next };
  }
  if (of.vec !== undefined) {
    const n = int(4);
    let next = n.next;
    for (let i = 0; i < Number(n.text); i++) next = readArg(of.vec, data, next).next;
    return { text: null, next };
  }
  throw new Error(`a type this imitation does not read: ${JSON.stringify(type)}`);
}

function readInstruction(idl: Idl, field: string, data: Uint8Array, accounts: (string | null)[]): string | null {
  const ix = idl.instructions.find((i) => i.discriminator.length > 0 && i.discriminator.every((b, k) => data[k] === b));
  if (!ix) return null;
  if (field === "instruction_name") return ix.name;
  const [name, kind, what] = field.split(".");
  if (name !== ix.name) return null;
  if (kind === "accounts") {
    const place = ix.accounts.findIndex((a) => a.name === what);
    return place < 0 ? null : (accounts[place] ?? null);
  }
  if (kind !== "args") return null;
  try {
    let at = ix.discriminator.length;
    let found: string | null = null;
    // All of them must be there, or it is not this instruction.
    for (const arg of ix.args) {
      const r = readArg(arg.type, data, at);
      if (arg.name === what) found = r.text;
      at = r.next;
    }
    return found;
  } catch {
    return null;
  }
}

/** Every top-level instruction of a transaction, each a subject of its own. */
export function solanaSubjects(tx: VersionedTransaction): Subject[] {
  const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
  // An address that comes out of a table cannot be compared.
  const key = (i: number): string | null => keys[i] ?? null;
  return tx.message.compiledInstructions.map((ix) => ({
    read(c) {
      if (c.field_source === "solana_program_instruction") return c.field === "programId" ? key(ix.programIdIndex) : null;
      if (c.field_source === "solana_instruction_data") {
        return readInstruction(c.idl as Idl, String(c.field), ix.data, ix.accountKeyIndexes.map(key));
      }
      return null;
    },
  }));
}

/** An Ethereum transaction as it was handed in. */
export function ethereumSubject(tx: { to?: string; value?: string | number; data?: Hex; chain_id?: number | string }): Subject {
  return {
    read(c) {
      if (c.field_source === "ethereum_transaction") {
        if (c.field === "to") return tx.to ?? null;
        if (c.field === "value") return tx.value === undefined ? null : BigInt(tx.value).toString();
        if (c.field === "chain_id") return tx.chain_id === undefined ? null : BigInt(tx.chain_id).toString();
        return null;
      }
      if (c.field_source === "ethereum_calldata") {
        if (!tx.data) return null;
        try {
          const { functionName, args } = decodeFunctionData({ abi: c.abi as Abi, data: tx.data });
          const item = (c.abi as { name?: string; inputs?: { name?: string }[] }[]).find((i) => i.name === functionName);
          // (Where one part of a call has no name, some readers of calls name none of them.)
          if (item?.inputs?.some((i) => !i.name)) return null;
          if (c.field === "function_name") return functionName;
          const [fn, arg] = String(c.field).split(".");
          if (fn !== functionName) return null;
          const at = item?.inputs?.findIndex((i) => i.name === arg) ?? -1;
          const value = at < 0 ? undefined : (args as readonly unknown[])[at];
          return typeof value === "bigint" ? value.toString() : typeof value === "string" ? value : null;
        } catch {
          return null;
        }
      }
      return null;
    },
  };
}

// ── The rules themselves ──

const NUMBER = /^-?\d+$/;

function holds(c: Record<string, unknown>, subject: Subject, nowSeconds: number): boolean {
  const said = c.field_source === "system" ? (c.field === "current_unix_timestamp" ? String(nowSeconds) : null) : subject.read(c);
  if (said === null) return false;
  if (c.operator === "in") {
    if (!Array.isArray(c.value) || c.value.length > 100) throw new Error("a list of values was expected");
    return (c.value as string[]).includes(said);
  }
  if (typeof c.value !== "string") throw new Error("a value is text");
  if (c.operator === "eq") return said === c.value;
  if (!NUMBER.test(said) || !NUMBER.test(c.value)) return false;
  const [a, b] = [BigInt(said), BigInt(c.value)];
  if (c.operator === "lt") return a < b;
  if (c.operator === "lte") return a <= b;
  if (c.operator === "gt") return a > b;
  if (c.operator === "gte") return a >= b;
  throw new Error(`an operator this imitation does not know: ${String(c.operator)}`);
}

/** Null: allowed. Otherwise what stood in the way. */
export function refusedBy(rules: readonly ImitationRule[], method: string, subjects: readonly Subject[], nowSeconds: number): string | null {
  if (subjects.length === 0) return "nothing was asked";
  for (const [i, subject] of subjects.entries()) {
    const met = rules.filter((r) => (r.method === method || r.method === "*") && r.conditions.every((c) => holds(c, subject, nowSeconds)));
    if (met.some((r) => r.action === "DENY")) return `part ${i + 1} is denied`;
    if (!met.some((r) => r.action === "ALLOW")) return `no rule allows part ${i + 1}`;
  }
  return null;
}

/** What Privy ask of a list before they keep it, as far as their pages say. */
export function listProblem(rules: unknown): string | null {
  if (!Array.isArray(rules)) return "rules must be a list";
  let idls = 0;
  for (const r of rules as ImitationRule[]) {
    const keys = Object.keys(r).filter((k) => k !== "id");
    if (keys.sort().join() !== "action,conditions,method,name") return `a rule has other fields: ${keys.join()}`;
    if (typeof r.name !== "string" || r.name.length < 1 || r.name.length > 50) return "a rule's name is 1 to 50 characters";
    if (r.action !== "ALLOW" && r.action !== "DENY") return "an action is ALLOW or DENY";
    for (const c of r.conditions) {
      const values = Array.isArray(c.value) ? c.value : [c.value];
      if (!values.every((v) => typeof v === "string") || values.length > 100) return "a value is text, or a list of at most 100";
      if (c.field_source === "solana_instruction_data") {
        const size = JSON.stringify(c.idl).length;
        if (size > 32 * 1024) return "a program's description is too long";
        idls += size;
        const idl = c.idl as Idl;
        if (!idl?.instructions?.every((ix) => Array.isArray(ix.discriminator) && ix.discriminator.length > 0)) return "a description needs its discriminators";
      }
      if (c.field_source === "ethereum_calldata" && (!Array.isArray(c.abi) || c.abi.length > 200)) return "a call's description is a list of at most 200";
    }
  }
  return idls > 128 * 1024 ? "the programs' descriptions are too long together" : null;
}

export const readSolana = (base64: string): VersionedTransaction => VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
export const readEthereum = (raw: Hex) => parseTransaction(raw);
export const isAddress = (text: string): boolean => {
  try {
    return new PublicKey(text).toBase58() === text;
  } catch {
    return false;
  }
};
