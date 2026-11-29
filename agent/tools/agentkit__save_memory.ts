import { save_memory } from "@upstash/agentkit-eve-extension/tools";
import { defineTool } from "eve/tools";
import { memory } from "#lib/agentkit-memory";
import { agentkitStoreUserId } from "#lib/agentkit-user";
import { anonymousUser, saveAnonymousMemory } from "#lib/anonymous-expiry";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// AgentKit's save_memory, served from adam's own memory store
// (agent/lib/agentkit-memory.ts). Only the extension's description and
// input schema are reused; its execute would key the memory by a user rule
// read from an extension config that a built agent never binds.
//
// An anonymous caller's memory is saved together with its entry in the
// session's set of memory keys, in one transaction, so the 24-hour expiry
// always finds it without searching the keyspace; see
// agent/lib/anonymous-expiry.ts. Any other caller's memory is saved under
// their own key, as the extension's own save would.
export default defineTool({
  description: save_memory.description,
  inputSchema: save_memory.inputSchema,
  async execute({ text }, ctx) {
    const user = anonymousUser(ctx);
    const id =
      user === null
        ? (await memory().add({ text, userId: agentkitStoreUserId(ctx) })).id
        : await saveAnonymousMemory(user, text);
    return { id, saved: true };
  },
});
