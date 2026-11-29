import { recall_memory } from "@upstash/agentkit-eve-extension/tools";
import { AgentMemory } from "@upstash/agentkit-sdk";
import { Redis } from "@upstash/redis";
import { defineTool } from "eve/tools";
import { agentkitStoreUserId } from "#lib/agentkit-user";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

/** The most memories one listing returns. */
const memoryListLimit = 100;

let store: AgentMemory | undefined;

/**
 * The extension's own memory store, built the way the extension builds it:
 * the same client from the environment and the same shared `agentkit` index.
 */
function memory(): AgentMemory {
  store ??= new AgentMemory({ redis: Redis.fromEnv() });
  return store;
}

/**
 * AgentKit's recall_memory, with the call that lists every memory fixed.
 *
 * A recall with a query is the extension's own, unchanged: the top 5 by
 * keyword score, from agent/extensions/agentkit.ts. A recall with no query
 * is the tool's way to list every memory, and the extension serves it from
 * the same top 5, so a caller with more than 5 memories saw an arbitrary 5
 * of them with no sign that any were missing.
 *
 * Here a listing returns up to 100 memories, newest first, and says when
 * there were more, so the model knows to narrow with a query. The search
 * index has no order, so past 100 the 100 it returns are any 100; it asks
 * for one more than it returns only to tell whether that happened.
 */
export default defineTool({
  description: `Recall the user's long-term memories. Pass \`query\` to find memories about a specific topic. To list ALL of the user's memories, call this with NO \`query\` at all - do not pass a placeholder like "everything" or "all". A listing returns up to ${memoryListLimit} memories, newest first; when \`truncated\` is true the user has more, so search with a \`query\` to find the rest.`,
  inputSchema: recall_memory.inputSchema,
  async execute(input, ctx) {
    if (input.query?.trim()) return recall_memory.execute(input, ctx);

    const found = await memory().list({
      userId: agentkitStoreUserId(ctx),
      limit: memoryListLimit + 1,
    });
    const memories = found
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, memoryListLimit)
      .map(({ text, createdAt }) => ({
        text,
        ...(createdAt > 0
          ? { savedAt: new Date(createdAt).toISOString() }
          : {}),
      }));
    return { memories, truncated: found.length > memoryListLimit };
  },
});
