# Realtime channel privacy (P0-6b)

**Status: BLOCKED on a Supabase dashboard action. Do not flip the code first.**

Every Supabase Realtime channel in this app is a **default-public** channel: no
`.channel()` call anywhere passes a config object, so none is subject to
authorization. Clients can both subscribe and broadcast — the app proves it
itself at `src/components/stream/AudioSpaceLayout.tsx:957-966`, which
`.send()`s a broadcast straight from the browser.

## Why the code change cannot land first

Marking a channel `private: true` makes Supabase authorize it against **RLS
policies on `realtime.messages`**. If those policies do not exist, every
private channel is refused and **all realtime silently stops**: live chat,
reactions, host/layout sync, co-host invites, super-chat banners, DMs,
notifications, auction bids, prediction-market updates.

There are **no RLS policies in this repo** — `prisma/migrations/**` covers the
app schema only; `realtime` is a Supabase-managed schema. It cannot be
confirmed from the codebase, and the database is frozen (no SQL from tooling),
so confirmation is a dashboard step.

### Step 1 — confirm or create the policies (Supabase dashboard → SQL editor)

```sql
-- Does anything already govern realtime.messages?
select policyname, cmd, roles
from pg_policies
where schemaname = 'realtime' and tablename = 'messages';
```

If that returns zero rows, private channels will refuse everything. Minimum
viable policy set — authenticated users may read and write realtime messages:

```sql
alter table realtime.messages enable row level security;

create policy "authenticated can read realtime messages"
  on realtime.messages for select
  to authenticated
  using (true);

create policy "authenticated can send realtime messages"
  on realtime.messages for insert
  to authenticated
  with check (true);
```

`using (true)` is a **starting point, not the destination** — it restores
function while removing anonymous access. Tighten per topic afterwards (e.g.
only stream participants may read `stream:{id}:*`, only the service role may
emit `ended` and `invite`).

### Step 2 — only then, flip the code

55 `.channel()` call sites across 32 files, 15 distinct namespaces:

| Namespace | Sites | Carries |
|---|---|---|
| `stream:{id}:layout` | 12 | stage layout sync |
| `chat:{id}` | 5 | live-room chat |
| `stream:{id}:requests` | 4 | speak requests |
| `stream:{id}:reactions` | 4 | emoji reactions |
| `stream:{id}:hosts` | 4 | host/speaker changes |
| `stream:{id}` | 3 | room lifecycle incl. `ended` |
| `prediction-market:{id}` | 3 | market price/engagement |
| `super_chats:{id}` | 2 | tip banners |
| `inbox:{id}` | 2 | DM inbox list |
| `dm:{id}` | 2 | **DM message bodies** |
| `cohost:user:{id}` | 2 | co-host invites (app-wide toast) |
| `callouts:{id}` | 2 | callout rewards |
| `stream:{id}:copilot` | 2 | AI co-pilot |
| `stream:{id}:max-stage` | 1 | Max stage chat |
| `notifications:{id}` | 1 | notification badge |

Split: **21 server files emit** (`src/app/api/**`, `src/lib/**` — these use
`supabaseAdmin`, i.e. the service role, which bypasses RLS) and **11 client
files subscribe** (`src/components/**`). Both sides take the same config:

```ts
supabase.channel(`dm:${id}`, { config: { private: true } })
```

Server emitters on the service role keep working regardless; the client
subscribers are what the policies must admit.

### Step 3 — verify

Live chat, reactions, a co-host invite, a DM, and a notification badge must all
still work **signed in**, and a signed-out browser console must fail to
subscribe. If anything goes quiet, the policies are too narrow — widen them
rather than reverting to public channels.

---

## Promoted finding: DM bodies are on a public channel

`src/app/api/conversations/[id]/messages/route.ts:151-162` broadcasts the
message **body and attachment** to `dm:{conversationId}`:

```ts
const shaped = { id, body: message.body, attachment, createdAt, sender };
await supabaseAdmin.channel(`dm:${id}`)
  .send({ type: "broadcast", event: "message", payload: shaped })
```

On a public channel, anyone who learns a conversation id can subscribe and read
that conversation in real time. This is a confidentiality leak, and it is a
harder failure than the spoofing the audit originally flagged.

It has a fix that does **not** depend on the RLS work: broadcast only a
signal (`{ conversationId, messageId }`) and have the client fetch the message
over the authenticated REST route it already uses. That removes plaintext from
the transport entirely and is worth doing whether or not channels go private.

Not implemented here — it changes the DM realtime path on both sides and
warrants its own pass with a signed-in session to verify.

## What was already shipped

`91cc770` hardened the app-wide co-host listener (shape validation + avatar
host allowlist). That closes the arbitrary-render leg on the most exposed
subscriber; it does **not** make any channel authentic. This document is the
remaining work.
