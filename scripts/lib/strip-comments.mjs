// ONE comment stripper, for every gate that reads source as text.
//
// ── WHY THIS IS A MODULE ──
// Six gates each carried their own two-line version:
//
//     src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1")
//
// It is wrong, and it was wrong in a direction that makes checks PASS. The
// block pass runs first, so a `//` line comment containing the characters `/*`
// — for example a real one in metadata/route.ts describing `/api/upload/*` —
// opens a block that swallows everything up to the next `*/`. That deleted
// 29,684 of 35,271 characters from that file, and two gate checks reading it
// went green because what they were looking for could no longer be contradicted
// by anything: the code they searched had ceased to exist.
//
// The copies had also already drifted: some carried the `[^:]` guard that keeps
// `https://` from eating a line, some did not, and one gate stripped its
// Robinhood source but not its Solana one — so the same check was rigorous on
// one chain and vacuous on the other.
//
// This walks the source once, tracking which construct it is inside, so a
// comment marker inside a string, a template literal or a regex is left alone.
// Not a parser, and it does not need to be: it needs to never treat data as a
// comment, and never treat a comment as data.
//
// Usage:  import { stripComments } from "./lib/strip-comments.mjs";

/** Characters after which a `/` begins a regex literal rather than a division. */
const REGEX_ALLOWED_BEFORE = new Set([
  "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "\n", "+", "-", "*", "%", "<", ">", "~", "^",
]);

/**
 * Remove `//` and block comments from JS/TS/Solidity/Rust-like source,
 * preserving every byte that is not a comment (comment bodies become nothing;
 * newlines inside them are kept so line numbers do not shift).
 */
export function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;

  const lastMeaningful = () => {
    for (let k = out.length - 1; k >= 0; k -= 1) {
      const c = out[k];
      if (c !== " " && c !== "\t" && c !== "\r") return c;
    }
    return "\n";
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    // ── line comment ──
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i += 1;
      continue; // the newline itself is copied by the next iteration
    }

    // ── block comment ──
    if (c === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n"; // keep line numbering usable
        i += 1;
      }
      i += 2;
      continue;
    }

    // ── string / template literal ──
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += c;
      i += 1;
      while (i < n) {
        if (src[i] === "\\") {
          out += src[i] + (src[i + 1] ?? "");
          i += 2;
          continue;
        }
        out += src[i];
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // ── regex literal ──
    // Only when a `/` cannot be division: judged by the previous meaningful
    // character. A wrong guess here costs precision, never correctness of the
    // comment removal itself.
    if (c === "/" && REGEX_ALLOWED_BEFORE.has(lastMeaningful())) {
      out += c;
      i += 1;
      let inClass = false;
      while (i < n && src[i] !== "\n") {
        if (src[i] === "\\") {
          out += src[i] + (src[i + 1] ?? "");
          i += 2;
          continue;
        }
        if (src[i] === "[") inClass = true;
        else if (src[i] === "]") inClass = false;
        out += src[i];
        if (src[i] === "/" && !inClass) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    out += c;
    i += 1;
  }
  return out;
}
