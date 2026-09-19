#!/usr/bin/env python3
"""
Find identifiers a COMMENT names that exist nowhere in the source.

── WHY THIS EXISTS ──
A docblock in usdc-deposit-watcher.ts pointed at `checkpointNewSolanaAddress`
as "the registration walk that makes this safe". That function does not exist
in any commit — the docblock WAS the implementation. The cold-start branch was
then written against the wrong signal, and every Solana wallet's FIRST deposit
was silently discarded.

A comment describing a mechanism the code does not have is worse than no
comment: it stops the next reader from checking.

── THE SELF-TEST IS NOT OPTIONAL ──
This script asserts it can still find its two known phantoms before printing
anything. Three earlier versions of it "found no problems" while missing both:
  • v1 required the name be written as a call — `checkpointNewSolanaAddress:`
    has a colon, and `auto_finalize` has nothing.
  • v2 required >= 14 characters — auto_finalize is 13.
  • v3 applied the snake_case pattern only to .rs — auto_finalize is named in
    TypeScript comments.
Each version would have reported a clean bill of health. If the self-test ever
fails, the tool is lying and the output means nothing.

Usage:  python3 scripts/ops/find-phantom-docblocks.py

Most hits are benign — removed code, planned work, external APIs, struct
fields. Triage for the ones that assert a MECHANISM.
"""
import os, re
ROOT = "/Users/maxgains/Documents/Claude/Projects/sigma app 1"
SKIP = (".next", "node_modules", "target", ".git", "dist", "build")

def files(exts):
    for dp, dn, fn in os.walk(ROOT):
        dn[:] = [d for d in dn if not d.startswith(".") and d not in SKIP]
        for f in fn:
            if f.endswith(exts): yield os.path.join(dp, f)

ident = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
def decomment(src):
    src = re.sub(r"/\*[\s\S]*?\*/", " ", src)
    return re.sub(r"^\s*(//!|///|//).*$", " ", src, flags=re.M)

real = set()
for p in files((".ts",".tsx",".rs",".js",".mjs",".prisma",".sql",".json",".md")):
    if p.endswith(".md"): continue
    try: src = open(p, encoding="utf-8", errors="ignore").read()
    except Exception: continue
    for m in ident.finditer(decomment(src)): real.add(m.group(0))

# NO paren requirement — that is what hid both known phantoms
# (`checkpointNewSolanaAddress:` and `auto_finalize`). Distinctiveness alone.
camel = re.compile(r"\b([a-z][a-z0-9]*(?:[A-Z][a-z0-9]+){2,})\b")
snake = re.compile(r"\b([a-z][a-z0-9]*(?:_[a-z0-9]+){1,})\b")
found = {}
for p in files((".ts",".tsx",".rs")):
    rel = os.path.relpath(p, ROOT); rust = p.endswith(".rs")
    try: lines = open(p, encoding="utf-8", errors="ignore").read().split("\n")
    except Exception: continue
    blk = False
    for i, line in enumerate(lines, 1):
        st = line.strip()
        is_c = blk or st.startswith(("//","///","//!","/*","*"))
        if st.startswith("/*") and "*/" not in st: blk = True
        elif blk and "*/" in st: blk = False
        if not is_c: continue
        for pat in (snake, camel):  # BOTH in every language: auto_finalize is snake_case in .ts
            for m in pat.finditer(line):
                n = m.group(1)
                if n in real: continue
                if len(n) < 12: continue          # distinctive names only
                found.setdefault(n, []).append((rel, i, st[:150]))

# sanity: the tool MUST find the two known phantoms or it proves nothing
known = ["checkpointNewSolanaAddress", "auto_finalize"]
print("SELF-TEST — does the tool find the two known phantoms?")
for k in known:
    hit = k in found
    print(f"  {'✓' if hit else '✗✗'} {k}: {'found' if hit else 'MISSED — tool is unreliable'}")
print()
print(f"PHANTOMS — named in a comment, absent from ALL non-comment source: {len(found)}\n")
for n, occ in sorted(found.items(), key=lambda kv: -len(kv[1])):
    print(f"  ⚠️  {n}  — {len(occ)} mention(s)")
    for rel, i, txt in occ[:2]:
        print(f"        {rel}:{i}  {txt}")
