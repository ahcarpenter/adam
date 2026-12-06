# ADR-007: Keep memory in eve's memory slot with AgentKit redisMemory

## Status

Accepted

## Date

2026-12-05

## Context

adam kept saved facts and chat history through `@upstash/agentkit-eve-extension`, with
its own memory tools in `agent/tools/`, its own visitor keying and a 24-hour expiry hook
([ADR-002](002-opt-in-anonymous-access.md)). The extension rewrote a session's whole
transcript on every message, 18.20 MB over a 50-turn session (upstream issue 116). Its
memory tools read a config that a built agent never bound, which is why adam replaced
them. eve now has memory slots, and `@upstash/agentkit-eve` ships a provider for one,
`redisMemory`, that writes one record per message.

## Decision

Memory and chat history move into one eve memory slot, `agent/memory/agentkit.ts`, named
`agentkit` so the model keeps `agentkit__save_memory`. It runs `redisMemory` with
`rememberMessages: "all"` and is scoped by eve's `byPrincipal`:

- **Visitors who do not sign in get no memory.** `byPrincipal` turns the slot off for
  them, so adam stores nothing of theirs and the keying and expiry code goes. This
  replaces the session memory of ADR-002; the rest of ADR-002 stands. A visitor's own
  session still remembers what was said in it, through eve's session history.
- **Both the caller's messages and the agent's replies are stored,** as the chat history
  was. The library then offers no `forget_memory` tool, because a stored reply about a
  deletion keeps a copy of the deleted text, so a caller cannot have an entry erased.
- **Facts saved before the move are copied** into the slot on each signed-in caller's
  first turn, through the slot's own `save_memory`. Nothing is deleted; the docs list the
  old keys and how to remove them ([Memory before the slot](../configuration.md#memory-before-the-slot)).
- **Document search** moves to `defineSearchTools` in `agent/lib/document-search.ts`,
  exported by three tool files with their old names, offered to every caller.
- Recall uses the library's defaults: the top 5 saved facts, by keyword and meaning. The
  100-memory listing of the old recall tool goes; the slot offers no listing.
- The rate limit is unchanged.

## Alternatives Considered

### A second slot for visitors, or the same slot scoped by session

- Pros: visitors keep some memory within a session.
- Rejected: a second slot or an adam wrapper that expires records is code to own for a
  memory a visitor's own session already has.

### Capture only the caller's messages, to keep `forget_memory`

- Pros: a caller can have an entry erased; half the stored records.
- Rejected: past conversations stop including the agent's replies, which was wanted.

### Start fresh without copying old facts

- Pros: no copy code.
- Rejected: returning signed-in callers would lose what they asked the agent to remember.

### Keep the extension and its memory tools

- Rejected: the whole-transcript rewrite remains, along with adam's replacements for the
  extension's own tools and 773 lines of keying and expiry code.

## Consequences

- Signed-in callers' data lives under `agentkit:memorySlot` and its own index, separate
  per deployment environment and preview branch through eve's default namespace.
- A caller who asks to be forgotten cannot get an entry removed through the agent. An
  operator removes one person's records in Redis, as
  [Erasing one person's memory](../configuration.md#erasing-one-persons-memory) describes.
- The slot uses one of the database's search indexes besides `documents`.
- `agent/lib/legacy-memory.ts` is removed in a later release.
