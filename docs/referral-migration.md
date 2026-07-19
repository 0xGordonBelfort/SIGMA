# Moved — see docs/badge-system-migration.md

This document was consolidated into the single badge-system migration
doc covering ALL schema additions from badge-billing phases 1–3 (the P1
referral columns described here, plus the P3 creator-subscription
models, `Post.audience`, `Stream.subscriberGateEnabled`, and the
`SubscriptionKind.ORG` enum value).

→ **docs/badge-system-migration.md** — one coordinated
`prisma db push && prisma generate` from the primary checkout covers
everything.
