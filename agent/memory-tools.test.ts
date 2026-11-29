import { Client } from "eve/client";
import type { Delivery } from "eve/sessions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validEnv } from "#lib/env.fixtures";
import {
  adamFile,
  adamSource,
  deployScratchApp,
  removeScratchApps,
  type ScratchApp,
} from "#lib/scratch-app.fixtures";
import { createUpstash } from "#lib/upstash.fixtures";
import { startIssuer } from "#lib/vercel-sign-in.fixtures";

// In a built agent, adam's memory tools and the AgentKit extension mount
// beside them do not share one copy of the extension: the package's ./tools
// export, which the tool files import, is built as a second copy, and eve
// binds the mount's config to the first only. No unit test can reproduce
// that build, so this saves and recalls through eve itself, built and
// started as a deployment is: a real server, real HTTP requests, and adam's
// own agent/agent.ts, mount, memory tools and anonymous-expiry hook. Three things are stood in for. The model is eve's mockModel, which
// makes the tool call each message names and replies with its output, so no
// model is called. Upstash is a local server that keeps and searches what is
// written to it (agent/lib/upstash.fixtures.ts). And Vercel, as the issuer
// of sign-in tokens, is a local server too.

const clientId = "cl_adam_test";

let vercel: Awaited<ReturnType<typeof startIssuer>>;
let upstash: ReturnType<typeof createUpstash>;
let closeUpstash: () => Promise<void>;
let app: ScratchApp;

/** The scratch app's files, all of them adam's own but the model and auth. */
async function scratchFiles(): Promise<Record<string, string>> {
  const reexport = (path: string) =>
    `export { default } from ${adamFile(path)};\n`;
  return {
    "agent/instructions.md": "A test agent.\n",
    // adam's agent definition with only the model replaced. Each message is
    // one tool call, as JSON; the model makes it, then replies with what the
    // tool returned, as JSON.
    "agent/agent.ts": `import { defineAgent } from "eve";
import { mockModel } from "eve/evals";
import adam from ${adamFile("agent/agent.ts")};

export default defineAgent({
  ...adam,
  model: mockModel(({ messages, lastUserMessage, toolResults }) =>
    messages.at(-1)?.role === "tool"
      ? JSON.stringify(toolResults.at(-1)?.output)
      : { toolCalls: [JSON.parse(lastUserMessage ?? "")] },
  ),
  modelContextWindowTokens: 100_000,
});
`,
    // eve reads a mount itself to find the package it mounts.
    "agent/extensions/agentkit.ts": await adamSource(
      "agent/extensions/agentkit.ts",
    ),
    "agent/tools/agentkit__recall_memory.ts": reexport(
      "agent/tools/agentkit__recall_memory.ts",
    ),
    "agent/tools/agentkit__save_memory.ts": reexport(
      "agent/tools/agentkit__save_memory.ts",
    ),
    "agent/hooks/anonymous-expiry.ts": reexport(
      "agent/hooks/anonymous-expiry.ts",
    ),
    // The two entries of adam's auth list that decide who a caller is on an
    // open deployment. The rate limiter is left out, so that its counters
    // are not in the database this test reads.
    "agent/channels/eve.ts": `import { none } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";
import { vercelSignIn } from ${adamFile("agent/lib/vercel-sign-in.ts")};

export default eveChannel({
  auth: [
    vercelSignIn({
      clientId: ${JSON.stringify(clientId)},
      issuer: process.env.TEST_ISSUER,
    }),
    none(),
  ],
});
`,
  };
}

beforeAll(async () => {
  vercel = await startIssuer();
  upstash = createUpstash();
  const database = await upstash.listen();
  closeUpstash = database.close;
  const environment = {
    ...process.env,
    ...validEnv,
    UPSTASH_REDIS_REST_URL: database.url,
    // Under vitest's NODE_ENV=test eve swaps every authored model for its
    // own bootstrap model, which makes no tool calls.
    NODE_ENV: "production",
    ALLOW_ANONYMOUS_ACCESS: "true",
    TEST_ISSUER: vercel.issuer,
  };
  app = await deployScratchApp({
    name: "memory-tools",
    files: await scratchFiles(),
    built: environment,
    started: environment,
  });
}, 300_000);

afterAll(async () => {
  await app?.stop();
  await closeUpstash?.();
  await vercel?.close();
  await removeScratchApps();
});

function caller(sub?: string) {
  return new Client({
    baseUrl: app.host,
    ...(sub
      ? { auth: { bearer: vercel.idToken({ aud: clientId, sub }) } }
      : {}),
  });
}

/** A message that has the mock model call `name` with `input`. */
const call = (name: string, input: unknown) => JSON.stringify({ name, input });

/** What the tool a message called returned, as the mock model replies. */
async function output(delivery: Delivery): Promise<unknown> {
  const result = await delivery.result();
  if (result.status === "failed" || result.reply === undefined) {
    throw new Error(
      `the message ended ${result.status} (${result.outcome}):\n${JSON.stringify(result.error, null, 2)}\n${app.log()}`,
    );
  }
  return JSON.parse(result.reply);
}

const fact = "User's favorite tea is oolong.";

describe("memory, in a built and started agent", () => {
  it("recalls an anonymous visitor's memory by a word it contains", async () => {
    const { session, delivery } = await caller().sessions.create({
      message: call("agentkit__save_memory", { text: fact }),
    });
    expect(await output(delivery)).toEqual({
      id: expect.any(String),
      saved: true,
    });

    const recalled = await output(
      await session.send(call("agentkit__recall_memory", { query: "oolong" })),
    );

    expect(recalled).toEqual([{ text: fact, score: expect.any(Number) }]);
    // The recall searched this session's memories alone, by keyword, for
    // the top 5.
    const user = delivery.sessionId.replaceAll(":", "_");
    expect(upstash.searches.at(-1)).toEqual({
      index: "agentkit",
      filter: {
        userId: { $eq: user },
        $mustNot: [{ sessionId: { $regex: ".+" } }],
        text: { $smart: "oolong" },
      },
      limit: 5,
    });
    // The mount's own config is bound in this build: the extension kept the
    // session's chat history under the session too. So only the memory
    // tools' copy of the extension went unbound, as in a deployment.
    expect(upstash.documents.has(`agentkit:chat:${user}:${user}`)).toBe(true);
  }, 90_000);

  it("recalls a signed-in caller's memory by a word it contains, in a later session", async () => {
    const first = await caller("user_1").sessions.create({
      message: call("agentkit__save_memory", { text: "Lives in Lisbon." }),
    });
    expect(await output(first.delivery)).toEqual({
      id: expect.any(String),
      saved: true,
    });

    const later = await caller("user_1").sessions.create({
      message: call("agentkit__recall_memory", { query: "Lisbon" }),
    });

    expect(await output(later.delivery)).toEqual([
      { text: "Lives in Lisbon.", score: expect.any(Number) },
    ]);
  }, 90_000);
});
