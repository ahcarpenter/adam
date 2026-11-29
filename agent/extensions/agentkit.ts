import agentkit from "@upstash/agentkit-eve-extension";
import { s } from "@upstash/redis";
import { agentkitUserId } from "#lib/agentkit-user";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// Single wiring point for Upstash AgentKit. Rate limiting stays in
// agent/channels/eve.ts (createRateLimitAuth from @upstash/agentkit-eve).
// The two memory tools are adam's own, in agent/tools/, so their store and
// recall settings are in agent/lib/agentkit-memory.ts rather than here.
export default agentkit({
  // Chat history is keyed by this, and adam's memory tools by the same
  // rule. The extension's default would give every anonymous caller the
  // same key; see agent/lib/agentkit-user.ts.
  userId: agentkitUserId,
  // Minimal placeholder index: replace the schema and indexName with your
  // domain documents. The index is created reactively on first use.
  search: {
    schema: s.object({
      title: s.string(),
      content: s.string(),
    }),
    indexName: "documents",
  },
  chatHistory: true,
});
