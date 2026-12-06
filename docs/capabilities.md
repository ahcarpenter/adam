# Upstash capabilities

- `agent/memory/agentkit.ts` - long-term **memory** and **chat history**, in one
  [eve memory slot](https://eve.dev/docs/memory) named `agentkit` that runs
  `redisMemory` from `@upstash/agentkit-eve`. The model sees its tools as
  `agentkit__save_memory`, `agentkit__search_memory` and `agentkit__read_session`.
  Before every turn the slot recalls the caller's top 5 saved facts, by keyword
  and by meaning. It stores every caller message and every reply as one record
  each, reached with `search_memory` and `read_session`. The slot is scoped by
  eve's `byPrincipal`, so a user who [signs in](configuration.md#sign-in) has
  their own, kept apart from every other principal's, and a visitor who has not
  signed in has none ([ADR-006](decisions/006-keep-memory-in-eves-memory-slot.md)).
  There is no `forget_memory` tool: the library leaves it out when replies are
  stored, because a reply about a deletion would keep a copy of what was deleted.
  Each deployment environment and preview branch keeps separate memory, through
  eve's default namespace. Facts saved before the move are copied into the slot on
  each signed-in caller's first turn (`agent/lib/legacy-memory.ts`); see
  [Memory before the slot](configuration.md#memory-before-the-slot).
- `agent/tools/agentkit__search*.ts` - **RAG** over a Redis Search index
  (`documents` placeholder - replace the schema in `agent/lib/document-search.ts`
  with your domain documents; the index is created reactively on first use):
  `search`, `search_aggregate` and `search_count`, offered to every caller.
- `agent/channels/eve.ts` — sliding-window rate limit per address (the limit is in
  [Anonymous access](configuration.md#anonymous-access), 403 over it) via
  `createRateLimitAuth` from `@upstash/agentkit-eve`, ahead of the real
  authenticators.
- For expensive tools, memoize with `defineCachedTool` from
  `@upstash/agentkit-eve` (`agentkit:toolCache:*` keys).

## Adding tools

A tool file in `agent/tools/` may import shared _authored_ helpers from
`agent/lib/` (import-only slot): every file there does, and
`agent/caller-tools.test.ts` pins that it works in a built and started agent.
Five of them are eve's own shell, file and web-fetch tools,
offered per caller on a deployment open to anonymous callers; see
[Anonymous access](configuration.md#anonymous-access).
