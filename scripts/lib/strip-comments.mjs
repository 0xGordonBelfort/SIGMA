// ONE comment stripper, for every gate that reads source as text.
//
// ── WHY THIS IS A MODULE ──
// Six gates each carried their own two-line regex version. It was wrong in the
// direction that makes checks PASS: the block pass ran first, so a `//` comment
// containing `/*` opened a block that swallowed everything to the next `*/`.
// That deleted 29,684 of 35,271 characters from one route file, and the checks
// reading it went green because what they searched for could no longer be
// contradicted.
//
// ── AND THE FIRST REWRITE WAS ALSO WRONG, IN THE SAME DIRECTION ──
// A hand-rolled scanner replaced it, and an adversarial sweep found three ways
// it leaked comments into what a gate reads as code. All three are fixed here
// and pinned by self-tests in scripts/verify-stripper.mjs:
//
//   1. A bare `'` was a string delimiter unconditionally. Rust lifetimes
//      (`<'info>`, `&'a`) and ordinary apostrophes ("can't", "creator's") then
//      opened a MULTI-LINE pseudo-string in which nothing was stripped — 141
//      comment lines survived into four files the gates read. A deleted
//      `require!` in programs/sigma-dex could sit inside such a span with its
//      describing comment intact, and a gate checking for the rail would match
//      the comment.
//   2. The template-literal branch scanned flat to the next backtick with no
//      `${}` depth tracking, so a NESTED template inverted string/code parity.
//      A `/*` in the inner segment then opened a block comment that never
//      closed and deleted the rest of the file with no error.
//   3. A `/` that began no regex was consumed to end of line anyway, so a
//      division on a continuation line, and every JSX `</div>`, copied out any
//      comment later on that line verbatim.
//
// The lesson each time: a stripper that removes too much and a stripper that
// removes too little BOTH make gates pass. It has to be exact.
//
// Usage:  stripComments(src)            — JS / TS / TSX / Solidity
//         stripComments(src, ".rs")     — Rust: `'` is a lifetime, not a string

/** Characters after which a `/` may begin a regex literal rather than a division. */
const REGEX_ALLOWED_BEFORE = new Set([
  "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "~", "^",
]);

/** Does an unescaped `q` close on this line? JS and Solidity string literals may
 *  not contain a raw newline, so "no close before the newline" means the quote
 *  was never a delimiter — an apostrophe in prose, or a Rust lifetime. */
function closesOnSameLine(src, start, q) {
  for (let i = start; i < src.length; i += 1) {
    const c = src[i];
    if (c === "\\") {
      i += 1;
      continue;
    }
    if (c === "\n") return false;
    if (c === q) return true;
  }
  return false;
}

/** End index (exclusive) of a regex literal starting at `start`, or -1 if the
 *  `/` closes no regex on this line — in which case it was division. */
function regexEnd(src, start) {
  let inClass = false;
  for (let i = start; i < src.length; i += 1) {
    const c = src[i];
    if (c === "\\") {
      i += 1;
      continue;
    }
    if (c === "\n") return -1;
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) return i + 1;
  }
  return -1;
}

/**
 * Remove `//` and block comments, preserving every byte that is not a comment.
 * Newlines inside comments are kept so line numbers do not shift.
 *
 * @param {string} src
 * @param {string} [path] file path or extension; ".rs" selects Rust quoting
 */
export function stripComments(src, path = "") {
  const rust = /\.rs$/.test(path) || path === "rust";
  // ⚠️ SQL COMMENTS ARE `--`, AND ONLY IN SQL.
  // A gate read a .sql migration through this function and got the file back
  // BYTE FOR BYTE — so "commented out the DDL" was invisible, which is the
  // ordinary way a blocking constraint gets disabled during a migration. The
  // language guard is not optional here: `--` is the decrement operator in
  // JS, Rust and Solidity, so treating it as a comment anywhere else would
  // silently eat live code.
  const sql = /\.sql$/.test(path) || path === "sql";
  if (sql) {
    let out = "";
    let i = 0;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      // Single-quoted string literals — a `--` inside one is data, not a comment.
      if (c === "'") {
        out += c;
        i += 1;
        while (i < n) {
          out += src[i];
          // '' is an escaped quote inside a SQL string.
          if (src[i] === "'" && src[i + 1] === "'") {
            out += src[i + 1];
            i += 2;
            continue;
          }
          if (src[i] === "'") {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (c === '"') {
        // Double quotes are IDENTIFIERS in Postgres ("Collection"), still a
        // run this must copy verbatim.
        out += c;
        i += 1;
        while (i < n && src[i] !== '"') {
          out += src[i];
          i += 1;
        }
        if (i < n) {
          out += src[i];
          i += 1;
        }
        continue;
      }
      if (c === "-" && src[i + 1] === "-") {
        while (i < n && src[i] !== "\n") i += 1;
        continue;
      }
      if (c === "/" && src[i + 1] === "*") {
        // ⚠️ POSTGRESQL BLOCK COMMENTS NEST. This closed at the FIRST `*/`, so
        //
        //   /* off
        //   /* why */
        //   ALTER TABLE "Collection" ADD CONSTRAINT c CHECK (x);
        //   */
        //
        // stripped only as far as the inner `*/` and emitted the ALTER TABLE —
        // and the trailing `*/` — as LIVE CODE. Verified by execution before
        // the fix: stripComments(that, ".sql") returned the DDL intact.
        //
        // That is exactly GW-136, the defect this whole SQL branch was added to
        // close (a commented-out migration that the gate reading it still
        // matched), reachable through the other comment syntax. Postgres is
        // explicit that block comments nest, so a commented-out block
        // containing any commented-out line is ordinary, not exotic.
        //
        // Count depth. An unterminated comment consumes to EOF, which is what
        // Postgres does with it too.
        let depth = 0;
        while (i < n) {
          if (src[i] === "/" && src[i + 1] === "*") {
            depth += 1;
            i += 2;
            continue;
          }
          if (src[i] === "*" && src[i + 1] === "/") {
            depth -= 1;
            i += 2;
            if (depth === 0) break;
            continue;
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
  let out = "";
  let i = 0;
  const n = src.length;

  // ⚠️ NEWLINES ARE NOT MEANINGFUL TOKENS.
  // This skipped only spaces, tabs and CR, so a `/` at the start of a
  // continuation line saw `\n` — which was in the allowed set — and went into
  // regex mode. `const rate = totalFees\n  / totalVolume; // x` then found the
  // comment's own first slash as the closing delimiter and swallowed it.
  // Skipping newlines asks the real question — what was the last token — and
  // gets `s` (division) for that case and `=` (regex) for a genuine
  // `const re =\n  /^abc$/`. `<` is also absent from the set, so JSX `</div>`
  // and `</>` are never regex starts.
  const lastMeaningful = () => {
    for (let k = out.length - 1; k >= 0; k -= 1) {
      const c = out[k];
      if (c !== " " && c !== "\t" && c !== "\r" && c !== "\n") return c;
    }
    return "{";
  };

  /** Copy a quoted run starting at the opening delimiter. Handles `${}` depth
   *  for templates so a NESTED template cannot invert string/code parity. */
  const copyQuoted = (quote) => {
    out += src[i];
    i += 1;
    while (i < n) {
      const c = src[i];
      if (c === "\\") {
        out += c + (src[i + 1] ?? "");
        i += 2;
        continue;
      }
      if (quote === "`" && c === "$" && src[i + 1] === "{") {
        // Interpolated CODE. Recurse so comments inside it are stripped and a
        // nested template is tracked rather than mistaken for the outer close.
        out += "${";
        i += 2;
        let depth = 1;
        const start = i;
        while (i < n && depth > 0) {
          const d = src[i];
          if (d === "\\") { i += 2; continue; }
          // ⚠️ COMMENTS INSIDE THE INTERPOLATION MUST BE SKIPPED HERE TOO.
          // This depth scan only finds the closing `}`; the recursive call
          // below does the stripping. It used to read a `//` comment as code,
          // so the apostrophe in `// usdOf's whole dollars` opened a phantom
          // string that ran to the next `'` anywhere in the file, inverted
          // parity, and leaked 18 comment lines of PumpMaxActionModal.tsx.
          // A `{`/`}` or quote inside a comment is prose, not structure.
          if (d === "/" && src[i + 1] === "/") {
            while (i < n && src[i] !== "\n") i += 1;
            continue;
          }
          if (d === "/" && src[i + 1] === "*") {
            i += 2;
            while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i += 1;
            i += 2;
            continue;
          }
          if (d === '"' || d === "'" || d === "`") {
            const q = d;
            i += 1;
            while (i < n) {
              if (src[i] === "\\") { i += 2; continue; }
              if (src[i] === q) { i += 1; break; }
              i += 1;
            }
            continue;
          }
          if (d === "{") depth += 1;
          else if (d === "}") depth -= 1;
          i += 1;
        }
        out += stripComments(src.slice(start, Math.max(start, i - 1)), path);
        out += "}";
        continue;
      }
      out += c;
      i += 1;
      if (c === quote) break;
    }
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i += 1;
      continue;
    }

    if (c === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }

    if (c === '"' || c === "`") {
      copyQuoted(c);
      continue;
    }

    if (c === "'") {
      // Rust: a lifetime (`'info`) or a char literal (`'a'`), never a
      // multi-line string. JS/Solidity: a string that MUST close on this line.
      if (rust) {
        const isChar = src[i + 2] === "'" || (src[i + 1] === "\\" && src[i + 3] === "'");
        if (isChar) {
          copyQuoted("'");
        } else {
          out += c;
          i += 1;
        }
      } else if (closesOnSameLine(src, i + 1, "'")) {
        copyQuoted("'");
      } else {
        // An apostrophe in prose or JSX text. Not a delimiter.
        out += c;
        i += 1;
      }
      continue;
    }

    if (c === "/" && REGEX_ALLOWED_BEFORE.has(lastMeaningful())) {
      // LOOK AHEAD before committing. A `/` that closes no regex on this line
      // is division; consuming to end of line regardless is how a trailing
      // comment used to survive.
      const end = regexEnd(src, i + 1);
      if (end > 0) {
        out += src.slice(i, end);
        i = end;
        continue;
      }
    }

    out += c;
    i += 1;
  }
  return out;
}
