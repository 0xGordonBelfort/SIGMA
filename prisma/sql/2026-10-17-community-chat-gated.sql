-- 2026-10-17 — the backend chat becomes optional, and gating gets an explicit off.
--
-- Every launch keeps its communities-page entry (the Community row). `chatEnabled`
-- is the creation-time toggle for the backend chat room; `gated` is the explicit
-- "no token gate" state that did not exist (minHoldRaw 0 still meant "hold at
-- least one base unit"). Both default true, so every existing row keeps exactly
-- its current behaviour. docs/creation-flow-audit-2026-10-17.md §9.
--
-- ADDITIVE ONLY — two nullable-free columns with defaults, nothing dropped or
-- rewritten. Applied by hand on 2026-10-17 with the founder's approval of this
-- exact text.
ALTER TABLE "Community" ADD COLUMN "chatEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Community" ADD COLUMN "gated" BOOLEAN NOT NULL DEFAULT true;
