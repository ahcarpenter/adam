import { AgentMemory } from "@upstash/agentkit-sdk";
import { Redis } from "@upstash/redis";

let store: AgentMemory | undefined;

/**
 * The AgentKit memory store that adam's memory tools,
 * agent/tools/agentkit__save_memory.ts and agent/tools/agentkit__recall_memory.ts,
 * read and write. It is built the way the extension builds its own: the
 * same client from the environment and the same shared `agentkit` index, so
 * it holds the memories the extension saved before adam replaced its tools.
 *
 * The tools keep the extension's names, descriptions and input schemas, but
 * run nothing of the extension's own. Its tools read their settings and
 * their user rule from the config agent/extensions/agentkit.ts mounts, and
 * in a built agent the copy of the extension they import is not the copy
 * that mount binds: they read an empty config, with no error. Every memory
 * read and write therefore goes through this store, keyed by
 * agentkitStoreUserId (agent/lib/agentkit-user.ts).
 */
export function memory(): AgentMemory {
  store ??= new AgentMemory({ redis: Redis.fromEnv() });
  return store;
}

/**
 * How a recall with a query is ranked: the top 5, with a keyword score of
 * at least 1. minScore keeps recall to keyword matching, as it was before
 * AgentKit 0.20 indexed memory for hybrid search too. Remove it to recall by
 * meaning as well.
 */
export const memoryRecall = { topK: 5, minScore: 1 };
