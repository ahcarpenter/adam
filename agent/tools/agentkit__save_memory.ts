import { save_memory } from "@upstash/agentkit-eve-extension/tools";
import { defineTool } from "eve/tools";
import { anonymousUser, saveAnonymousMemory } from "#lib/anonymous-expiry";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// The AgentKit extension's save_memory, except that an anonymous caller's
// memory is saved together with its entry in the session's set of memory
// keys, in one transaction, so the 24-hour expiry always finds it without
// searching the keyspace; see agent/lib/anonymous-expiry.ts. Any other
// caller's save is the extension's own.
export default defineTool({
  ...save_memory,
  execute(input, ctx) {
    const user = anonymousUser(ctx);
    if (user === null) return save_memory.execute(input, ctx);
    return saveAnonymousMemory(user, input.text).then((id) => ({
      id,
      saved: true,
    }));
  },
});
