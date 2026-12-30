// npx tsx src/components/launchpad/phone/launchWords.check.ts
//
// What the phone says when a launch fails: one plain sentence, whatever threw.

import { readFileSync } from "node:fs";
import { AS_WRITTEN, BY_CODE, launchFailure } from "./launchWords";

let bad = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || got === undefined ? "" : ` (${JSON.stringify(got)})`}`);
};
const thrown = (code: string | null, message: string, logs?: string[]) => Object.assign(new Error(message), code ? { code } : {}, logs ? { logs } : {});

/** A code, an address, or a word of the machinery or of what is switched on where. */
const MACHINERY = /[{}<>_]|0x[0-9a-f]+|\b(bps|rpc|http|tx|gas|bytes?|cluster|config|account|program|transaction|authority|mint keypair|undefined|null)\b|devnet|deploy|on[- ]chain|not live|coming|may have|might/i;

check("every sentence of ours is plain", Object.values(BY_CODE).every((s) => !MACHINERY.test(s)), Object.values(BY_CODE).filter((s) => MACHINERY.test(s)));
check("none ends in a full stop, none is longer than two lines", Object.values(BY_CODE).every((s) => !s.endsWith(".") && s.length <= 90), Object.values(BY_CODE).filter((s) => s.endsWith(".") || s.length > 90));

// Every refusal the launch can throw, read out of its own source.
const plain = (raw: string) => raw.replace(/["`]\s*\+\s*["`]/g, "").replace(/\$\{[^}]*\}/g, "x").replace(/^["`]|["`]$/g, "");
const text = `(?:["\`](?:[^"\`\\\\]|\\\\.)*["\`]\\s*\\+?\\s*)+`;
const refusals: { code: string; message: string }[] = [];
for (const file of ["solana/useSigma", "solana/launchPipeline", "solana/launchSplit", "evm/useEvmLaunch"]) {
  const src = readFileSync(`src/lib/${file}.ts`, "utf8");
  for (const m of src.matchAll(new RegExp(`message:\\s*(${text})[^}]{0,200}?code:\\s*"([A-Z0-9_]+)"`, "g"))) refusals.push({ code: m[2], message: plain(m[1].trim()) });
  for (const m of src.matchAll(new RegExp(`code:\\s*"([A-Z0-9_]+)",\\s*message:\\s*(${text})`, "g"))) refusals.push({ code: m[1], message: plain(m[2].trim()) });
  for (const m of src.matchAll(new RegExp(`new EvmLaunchError\\(\\s*"([A-Z0-9_]+)",\\s*(${text})`, "g"))) refusals.push({ code: m[1], message: plain(m[2].trim()) });
}
check("its refusals were found", refusals.length > 60, refusals.length);
const rough = refusals.map((r) => launchFailure(thrown(r.code, r.message))).filter((s) => MACHINERY.test(s));
check("not one of them is said in the machine's words", rough.length === 0, rough);
check("the ones kept as written are really thrown", [...AS_WRITTEN].filter((c) => c !== "TICKER_TAKEN" && c !== "HASHTAG_TAKEN").every((c) => refusals.some((r) => r.code === c)), [...AS_WRITTEN]);

const says = (name: string, e: unknown, want: RegExp) => check(name, want.test(launchFailure(e)), launchFailure(e));
const SHORT = /^Not enough in your balance to launch$/;
says("an empty wallet on Robinhood", thrown(null, "insufficient funds for gas * price + value: have 0 want 21000"), SHORT);
says("an empty wallet on Solana", thrown("SEND_FAILED", "Send failed: Transaction simulation failed: Attempt to debit an account but found no record of a prior credit."), SHORT);
says("one the logs alone tell", thrown("SEND_FAILED", "Send failed: Transaction simulation failed", ["Program 11111111111111111111111111111111 invoke [2]", "Transfer: insufficient lamports 5000, need 2039280"]), SHORT);
says("one told by its number", thrown("SEND_FAILED", "Send failed: Error processing Instruction 1: custom program error: 0x1"), SHORT);
says("a longer number is another refusal", thrown("SEND_FAILED", "Send failed: Error processing Instruction 1: custom program error: 0x1774"), /^It didn't go through\. Nothing was launched, slide again$/);
says("it couldn't be signed, on Robinhood", new Error("The wallet couldn't sign it."), /^It didn't go through\. Nothing was launched, slide again$/);
says("it couldn't be signed, on Solana", thrown("SIGN_REJECTED", "Wallet refused to sign: Unable to sign"), /^It didn't go through\. Nothing was launched, slide again$/);
says("the wallet never answered", thrown("SIGN_REJECTED", "Wallet refused to sign: The wallet timed out before it signed."), /^The network didn't answer/);
for (const lost of ["Load failed", "Failed to fetch", "NetworkError when attempting to fetch resource.", "HTTP request failed.", "The request timed out."]) says(`no connection: ${lost}`, new TypeError(lost), /^The network didn't answer/);
for (const none of ["Wallet not connected", "Sigma wallet not ready to sign"]) says(`no wallet yet: ${none}`, thrown("SEND_FAILED", none), /^Your wallet isn't ready yet\. Slide again in a moment$/);
says("a taken hashtag, in its own words", thrown("HASHTAG_TAKEN", "Another campaign already uses that hashtag. Pick another one."), /^Another campaign already uses that hashtag\. Pick another one$/);
says("anything else at all", { odd: true }, /^It didn't go through/);
says("nothing at all", undefined, /^It didn't go through/);

console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
