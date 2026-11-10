import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";

/**
 * Shape-only diagnosis of a secret-key env value, safe to log.
 *
 * Built 2026-11-10 after NFT_MINT_AUTHORITY_SECRET_KEY read "invalid" on beta
 * and the one-line reason ("Non-base58 character (length 89)") did not say
 * WHICH character or WHERE. Everything reported here is either a property of
 * the value's shape (length, form, the position of a character that is not in
 * the base58 alphabet, that character's code point — which, being outside
 * the alphabet, is by definition not key material) or PUBLIC data (the
 * address the key derives to). Never a substring of the value itself.
 */

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]$/;

export type SecretKeyDiagnosis = {
  /** "base58" | "json-array" | "path-like" | "empty" */
  form: string;
  /** Length after trim(), and before trim() when it differs. */
  length: number;
  rawLength: number;
  /** A base58 64-byte secret key encodes to 87 or 88 characters. */
  expectedLength: string;
  /** Every character that is not base58: its 0-based index and code point. */
  badChars: { index: number; codePoint: string; name: string }[];
  /** Decoded byte count (64 expected) when the value is valid base58. */
  decodedBytes: number | null;
  /** Public address the key derives to, when it parses. Public data. */
  derivedAddress: string | null;
  /** Shape hints: quotes, NAME= prefix, whitespace, invisible characters. */
  hints: string[];
  /** The parser's verdict in words, with no key material. */
  verdict: string;
};

function nameOf(cp: number): string {
  const named: Record<number, string> = {
    0x09: "TAB", 0x0a: "LF (newline)", 0x0d: "CR", 0x20: "SPACE", 0x22: "double quote", 0x27: "single quote",
    0x25: "'%' (zsh's no-newline marker copied from the terminal?)", 0x3d: "'='", 0x30: "'0' (not in base58)",
    0x4f: "'O' (not in base58)", 0x49: "'I' (not in base58)", 0x6c: "'l' (not in base58)", 0x2b: "'+' (base64?)",
    0x2f: "'/' (base64?)", 0xa0: "NO-BREAK SPACE", 0x200b: "ZERO WIDTH SPACE", 0x200c: "ZERO WIDTH NON-JOINER",
    0x200d: "ZERO WIDTH JOINER", 0x2060: "WORD JOINER", 0xfeff: "BYTE ORDER MARK", 0x2028: "LINE SEPARATOR",
    0x201c: "left curly quote", 0x201d: "right curly quote", 0x2018: "left curly single quote", 0x2019: "right curly single quote",
  };
  if (named[cp]) return named[cp];
  if (cp < 0x20 || cp === 0x7f) return "control character";
  if (cp > 0x7e) return "non-ASCII character";
  return `'${String.fromCodePoint(cp)}'`;
}

export function diagnoseSecretKey(rawIn: string | undefined): SecretKeyDiagnosis {
  const rawStr = rawIn ?? "";
  const raw = rawStr.trim();
  const d: SecretKeyDiagnosis = {
    form: "base58", length: [...raw].length, rawLength: [...rawStr].length, expectedLength: "87–88 (base58 of 64 bytes)",
    badChars: [], decodedBytes: null, derivedAddress: null, hints: [], verdict: "",
  };
  if (!raw) { d.form = "empty"; d.verdict = "empty after trim"; return d; }
  if (raw.startsWith("[")) d.form = "json-array";
  else if (raw.startsWith("/") || raw.startsWith("~") || raw.startsWith(".")) d.form = "path-like";

  if (d.rawLength !== d.length) d.hints.push(`trim() removed ${d.rawLength - d.length} leading/trailing whitespace character(s)`);
  if (/^["'“‘]|["'”’]$/.test(raw)) d.hints.push("wrapped in quotes — paste the value only");
  if (/^[A-Z0-9_]+\s*=/.test(raw)) d.hints.push("starts with NAME= — paste the value only");

  if (d.form === "base58") {
    [...raw].forEach((ch, index) => {
      if (BASE58.test(ch)) return;
      const cp = ch.codePointAt(0)!;
      d.badChars.push({ index, codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, name: nameOf(cp) });
    });
    if (d.badChars.length) {
      const last = d.length - 1;
      const where = d.badChars.map((b) => (b.index === 0 ? "first" : b.index === last ? "last" : `index ${b.index}`));
      d.verdict = `${d.badChars.length} non-base58 character(s) at ${where.join(", ")}`;
      return d;
    }
    let bytes: Uint8Array;
    try { bytes = bs58.decode(raw); } catch (e) { d.verdict = `base58 decode failed: ${e instanceof Error ? e.constructor.name : "error"}`; return d; }
    d.decodedBytes = bytes.length;
    if (bytes.length !== 64) { d.verdict = `decodes to ${bytes.length} bytes, a secret key is 64 (truncated or a public key?)`; return d; }
    try {
      d.derivedAddress = Keypair.fromSecretKey(bytes).publicKey.toBase58();
      d.verdict = "parses";
    } catch {
      d.verdict = "64 bytes but the public half does not match the secret half (corrupted or two keys spliced)";
    }
    return d;
  }

  if (d.form === "json-array") {
    try {
      const arr = JSON.parse(raw) as unknown;
      if (!Array.isArray(arr)) { d.verdict = "JSON but not an array"; return d; }
      d.decodedBytes = arr.length;
      if (arr.length !== 64) { d.verdict = `JSON array of ${arr.length} numbers, 64 expected`; return d; }
      d.derivedAddress = Keypair.fromSecretKey(Uint8Array.from(arr as number[])).publicKey.toBase58();
      d.verdict = "parses";
    } catch (e) {
      d.verdict = `JSON array does not parse as a key: ${e instanceof Error ? e.constructor.name : "error"}`;
    }
    return d;
  }

  d.verdict = "looks like a file path — a path does not exist on Vercel; paste the base58 value";
  return d;
}

/** Env names that look like `expected` but are not it — a typo, a stray
 *  space, a lowercase letter, a prefix — so a misnamed variable is visible.
 *  Names only; never values. */
export function nearMissEnvNames(expected: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const target = norm(expected);
  return Object.keys(env).filter((k) => k !== expected && (norm(k) === target || (norm(k).includes("NFTMINT") && norm(k).includes("KEY"))))
    .map((k) => JSON.stringify(k));
}

/** One log line from a diagnosis. */
export function formatDiagnosis(d: SecretKeyDiagnosis): string {
  const bad = d.badChars.length ? ` bad=[${d.badChars.map((b) => `${b.index}:${b.codePoint} ${b.name}`).join("; ")}]` : "";
  const hints = d.hints.length ? ` hints=[${d.hints.join("; ")}]` : "";
  const bytes = d.decodedBytes != null ? ` decodedBytes=${d.decodedBytes}` : "";
  const addr = d.derivedAddress ? ` derivesTo=${d.derivedAddress}` : "";
  return `form=${d.form} length=${d.length} (expected ${d.expectedLength}) rawLength=${d.rawLength}${bytes}${addr}${bad}${hints} verdict="${d.verdict}"`;
}
