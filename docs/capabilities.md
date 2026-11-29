# Upstash capabilities

- `agent/extensions/agentkit.ts` — single wiring point for long-term
  **memory** (`agentkit__recall_memory`/`agentkit__save_memory`), **RAG** over
  a Redis Search index (`documents` placeholder — replace the schema with
  your domain documents; the index is created reactively on first use), and
  durable **chat history**. See the
  [extension configuration reference](https://upstash.com/docs/redis/sdks/agentkit/eve#extension-configuration-reference).
  Memory and chat history are keyed by the caller's principal id, so a user who
  [signs in](configuration.md#sign-in) has their own. The exception is
  anonymous callers, who all share one principal id and are keyed by session id
  instead (`agent/lib/agentkit-user.ts`), and that anonymous data expires 24
  hours after the session's last turn (`agent/hooks/anonymous-expiry.ts`).
  Both memory tools are adam's own (`agent/tools/agentkit__recall_memory.ts`,
  `agent/tools/agentkit__save_memory.ts`), with the extension's names and input
  schemas: in a built agent the extension's own memory tools read a copy of its
  config that the mount never binds, so they would ignore both the key above and
  the recall settings. The memory store and those settings are in
  `agent/lib/agentkit-memory.ts`. A recall with a query returns the top 5 by
  keyword score; one with no query lists up to 100 memories, newest first, and
  says when there are more.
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
