import { recall_memory } from "@upstash/agentkit-eve-extension/tools";
import { defineTool } from "eve/tools";
import { memory, memoryRecall } from "#lib/agentkit-memory";
import { agentkitStoreUserId } from "#lib/agentkit-user";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

/** The most memories one listing returns. */
const memoryListLimit = 100;

/**
 * AgentKit's recall_memory, served from adam's own memory store
 * (agent/lib/agentkit-memory.ts). Only the extension's input schema is
 * reused; its execute would search under a user and with settings read
 * from an extension config that a built agent never binds.
 *
 * A recall with a query answers as the extension's does: the caller's top
 * 5 memories by keyword score, as `{ text, score }`.
 *
 * A recall with no query is the tool's way to list every memory, and the
 * extension serves it from the same top 5, so a caller with more than 5
 * memories saw an arbitrary 5 of them with no sign that any were missing.
 * Here a listing returns up to 100 memories, newest first, and says when
 * there were more, so the model knows to narrow with a query. The search
 * index has no order, so past 100 the 100 it returns are any 100; it asks
 * for one more than it returns only to tell whether that happened.
 */
export default defineTool({
  description: `Recall the user's long-term memories. Pass \`query\` to find memories about a specific topic. To list ALL of the user's memories, call this with NO \`query\` at all - do not pass a placeholder like "everything" or "all". A listing returns up to ${memoryListLimit} memories, newest first; when \`truncated\` is true the user has more, so search with a \`query\` to find the rest.`,
  inputSchema: recall_memory.inputSchema,
  async execute({ query }, ctx) {
    const userId = agentkitStoreUserId(ctx);

    if (query?.trim()) {
      const hits = await memory().recall({ query, userId, ...memoryRecall });
      return hits.map(({ text, score }) => ({ text, score }));
    }

    const found = await memory().list({ userId, limit: memoryListLimit + 1 });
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
