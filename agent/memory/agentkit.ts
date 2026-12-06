import { redisMemory } from "@upstash/agentkit-eve/memory";
import { Redis } from "@upstash/redis";
import { defineMemory } from "eve/memory";
import { byPrincipal } from "eve/memory/scope";
import { copyingLegacyFacts } from "#lib/legacy-memory";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

const redis = Redis.fromEnv();

// adam's memory and chat history, in one eve memory slot named agentkit so
// that the model sees agentkit__save_memory and the other slot tools under
// the names the docs use. Read "Memory" in docs/capabilities.md.
//
// byPrincipal gives a signed-in caller their own memory and a visitor none
// (ADR-007). Rate limiting stays in agent/channels/eve.ts.
//
// rememberMessages "all" keeps both the caller's messages and the agent's
// replies, as adam's chat history did, and recalls the top 5 facts saved
// with save_memory. The library then offers no forget_memory: a stored
// reply would keep a copy of a fact the caller asked to forget, so a caller
// cannot have an entry erased (ADR-007).
export default defineMemory({
  description:
    "What the caller has told this agent before, kept across conversations.",
  provider: copyingLegacyFacts(
    redisMemory({ redis, topK: 5, rememberMessages: "all" }),
    redis,
  ),
  scope: byPrincipal,
});
