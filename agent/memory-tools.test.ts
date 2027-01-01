import { AgentMemory } from "@upstash/agentkit-sdk";
import { Redis } from "@upstash/redis";
import { Client } from "eve/client";
import type { Delivery } from "eve/sessions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validEnv } from "#lib/env.fixtures";
import {
  adamFile,
  deployScratchApp,
  removeScratchApps,
  type ScratchApp,
} from "#lib/scratch-app.fixtures";
import { createUpstash } from "#lib/upstash.fixtures";
import { startIssuer } from "#lib/vercel-sign-in.fixtures";
import { withBuildAccess } from "#scripts/access-setting";

// Memory is an eve memory slot, so what a caller is offered and what a turn
// recalls are decided inside eve, per caller, before every model call. No
// unit test sees that, so this saves and recalls through eve
// itself, built and started as a deployment is: a real server, real HTTP
// requests, and adam's own agent/agent.ts, memory slot and search tools.
// Three things are stood in for. The model is eve's mockModel, which makes
// the tool call each message names and replies with its output, so no model
// is called. Upstash is a local server that keeps and searches what is
// written to it (agent/lib/upstash.fixtures.ts). And Vercel, as the issuer
// of sign-in tokens, is a local server too.

const clientId = "cl_adam_test";

let vercel: Awaited<ReturnType<typeof startIssuer>>;
let upstash: ReturnType<typeof createUpstash>;
let database: Awaited<ReturnType<ReturnType<typeof createUpstash>["listen"]>>;
let app: ScratchApp;

/** The scratch app's files, all of them adam's own but the model and auth. */
function scratchFiles(): Record<string, string> {
  const reexport = (path: string) =>
    `export { default } from ${adamFile(path)};\n`;
  return {
    "agent/instructions.md": "A test agent.\n",
    // adam's agent definition with only the model replaced. Each message is
    // a JSON request: a tool call, which the model makes and then replies
    // with what the tool returned; a question whether the turn's context
    // holds some text; or the names of the tools eve offered.
    "agent/agent.ts": `import { defineAgent } from "eve";
import { mockModel } from "eve/evals";
import adam from ${adamFile("agent/agent.ts")};

export default defineAgent({
  ...adam,
  model: mockModel(({ messages, lastUserMessage, toolResults, tools }) => {
    if (messages.at(-1)?.role === "tool") {
      return JSON.stringify(toolResults.at(-1)?.output);
    }
    const request = JSON.parse(lastUserMessage ?? "");
    if (request.offered) {
      return JSON.stringify(tools.map((tool) => tool.name).sort());
    }
    if (request.recalls !== undefined) {
      const context = JSON.stringify(messages.slice(0, -1));
      return JSON.stringify(context.includes(request.recalls));
    }
    return { toolCalls: [request] };
  }),
  modelContextWindowTokens: 100_000,
});
`,
    "agent/memory/agentkit.ts": reexport("agent/memory/agentkit.ts"),
    "agent/tools/agentkit__search.ts": reexport(
      "agent/tools/agentkit__search.ts",
    ),
    "agent/tools/agentkit__search_aggregate.ts": reexport(
      "agent/tools/agentkit__search_aggregate.ts",
    ),
    "agent/tools/agentkit__search_count.ts": reexport(
      "agent/tools/agentkit__search_count.ts",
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
  database = await upstash.listen();
  const environment = withBuildAccess(
    {
      ...process.env,
      ...validEnv,
      UPSTASH_REDIS_REST_URL: database.url,
      // Under vitest's NODE_ENV=test eve swaps every authored model for its
      // own bootstrap model, which makes no tool calls.
      NODE_ENV: "production",
      TEST_ISSUER: vercel.issuer,
    },
    "true",
  );
  app = await deployScratchApp({
    name: "memory-tools",
    files: scratchFiles(),
    built: environment,
    started: environment,
  });
}, 300_000);

afterAll(async () => {
  await app?.stop();
  await database?.close();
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

/** What search_memory found, as the model sees it. */
interface Found {
  memories: { id: string; text: string; source?: string }[];
}

const search = (query: string) => call("agentkit__search_memory", { query });

describe("memory, in a built and started agent", () => {
  it("offers a visitor document search and no memory, and stores nothing of theirs", async () => {
    const visit = await caller().sessions.create({
      message: JSON.stringify({ offered: true }),
    });

    expect(await output(visit.delivery)).toEqual([
      "agentkit__search",
      "agentkit__search_aggregate",
      "agentkit__search_count",
    ]);
    // eve captures a turn after replying and holds the next message until
    // then, so a second turn is read after the first one's capture.
    await output(await visit.session.send(JSON.stringify({ offered: true })));
    expect(
      [...upstash.documents.keys()].filter((key) => key.includes("memorySlot")),
    ).toEqual([]);
  }, 120_000);

  it("recalls a signed-in caller's saved fact in a later session, and gives it to no one else", async () => {
    const first = await caller("user_1").sessions.create({
      message: call("agentkit__save_memory", { text: fact }),
    });
    expect(await output(first.delivery)).toEqual({
      id: expect.any(String),
      saved: true,
    });

    const later = await caller("user_1").sessions.create({
      message: JSON.stringify({ recalls: fact }),
    });
    expect(await output(later.delivery)).toBe(true);
    const found = (await output(
      await later.session.send(search("oolong")),
    )) as Found;
    expect(found.memories.map((memory) => memory.text)).toContain(fact);

    const stranger = await caller("user_2").sessions.create({
      message: JSON.stringify({ recalls: fact }),
    });
    expect(await output(stranger.delivery)).toBe(false);
    const none = (await output(
      await stranger.session.send(search("oolong")),
    )) as Found;
    // The stranger's own messages are stored for them and found; the saved
    // fact is not.
    expect(none.memories.map((memory) => memory.text)).not.toContain(fact);
    expect(none.memories.map((memory) => memory.source)).not.toContain("agent");
  }, 120_000);

  it("keeps both what the caller said and what the agent replied, and offers no forget tool", async () => {
    const turn = await caller("user_3").sessions.create({
      message: call("agentkit__save_memory", {
        text: "Owns a cat named Miso.",
      }),
    });
    await output(turn.delivery);

    const found = (await output(
      await turn.session.send(search("Miso")),
    )) as Found;
    const sources = new Set(found.memories.map((memory) => memory.source));
    expect(sources).toContain("agent");
    expect(sources).toContain("agentMessage");
    expect(sources).toContain("userMessage");

    const tools = await turn.session.send(JSON.stringify({ offered: true }));
    const offered = (await output(tools)) as string[];
    expect(offered).toEqual(
      expect.arrayContaining([
        "agentkit__read_session",
        "agentkit__save_memory",
        "agentkit__search_memory",
      ]),
    );
    expect(offered).not.toContain("agentkit__forget_memory");
  }, 120_000);

  describe("facts saved before the move", () => {
    const old = "Lives in Lisbon.";
    const oldFacts = () =>
      upstash.searches.filter((search) => search.index === "agentkit").length;

    // Written by the code that saved them before the move, to the keys it
    // used, for the id a signed-in caller's token gives.
    beforeAll(async () => {
      const memory = new AgentMemory({
        redis: new Redis({ url: database.url, token: "test" }),
      });
      await memory.add({
        text: old,
        userId: `${vercel.issuer}:user_4`.replaceAll(":", "_"),
      });
      // The old code's first read created the old index.
      await memory.list({ userId: "none", limit: 1 });
    });

    it("are copied on the caller's first turn, once", async () => {
      const first = await caller("user_4").sessions.create({
        message: JSON.stringify({ recalls: old }),
      });
      expect(await output(first.delivery)).toBe(true);
      const copiedAt = oldFacts();
      expect(copiedAt).toBeGreaterThan(0);

      const second = await caller("user_4").sessions.create({
        message: JSON.stringify({ recalls: old }),
      });
      expect(await output(second.delivery)).toBe(true);
      expect(oldFacts()).toBe(copiedAt);
    }, 120_000);

    it("are not given to another caller", async () => {
      const other = await caller("user_5").sessions.create({
        message: JSON.stringify({ recalls: old }),
      });
      expect(await output(other.delivery)).toBe(false);
    }, 120_000);
  });
});
