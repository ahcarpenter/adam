import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { validEnv } from "#lib/env.fixtures";
import { createUpstash } from "#lib/upstash.fixtures";

// The process's own pipelines would send their exports through the fetch
// stubbed below, so they stay off.
vi.mock("#lib/telemetry", () => ({ ensureTelemetry: () => {} }));

// adam's two memory tools, run as a built agent runs them. In eve's build
// output, the AgentKit extension that agent/extensions/agentkit.ts mounts
// and the package's ./tools export that the tool files import are two
// copies of the extension, and eve binds the mount's config to the first
// only. So in a deployment anything the tools take from the extension sees
// an empty config: no user rule and no recall settings. This file imports
// the tools and never the mount, which leaves the tools' copy unbound here
// too. agent/extensions/agentkit.test.ts loads both into one module
// instance, so it cannot tell the copies apart.

type Tool = { execute(input: unknown, ctx: unknown): Promise<unknown> };

let save: Tool;
let recall: Tool;

const upstash = createUpstash();

beforeAll(async () => {
  for (const [key, value] of Object.entries(validEnv)) vi.stubEnv(key, value);
  vi.stubGlobal("fetch", upstash.fetch);
  save = (await import("#tools/agentkit__save_memory")).default as never;
  recall = (await import("#tools/agentkit__recall_memory")).default as never;
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// What eve's none() returns for every caller it accepts.
const anonymous = {
  attributes: {},
  authenticator: "none",
  principalId: "anonymous",
  principalType: "anonymous",
};

// A caller signed in with Vercel (agent/lib/vercel-sign-in.ts).
const signedIn = {
  attributes: {},
  authenticator: "vercel-sign-in",
  principalId: "https://vercel.com:user_123",
  principalType: "user",
};

function session(id: string, caller: typeof anonymous) {
  return { session: { id, auth: { current: caller, initiator: caller } } };
}

describe("memory tools with no extension config bound", () => {
  it("recalls an anonymous visitor's memory by a word it contains", async () => {
    const visitor = session("session-a", anonymous);

    await save.execute({ text: "User's favorite tea is oolong." }, visitor);
    const recalled = await recall.execute({ query: "oolong" }, visitor);

    expect(recalled).toEqual([
      { text: "User's favorite tea is oolong.", score: 1 },
    ]);
  });

  it("searches an anonymous visitor's own memories, by keyword, for the top 5", async () => {
    await recall.execute({ query: "tea" }, session("session-b", anonymous));

    expect(upstash.searches.at(-1)).toEqual({
      index: "agentkit",
      filter: {
        userId: { $eq: "session-b" },
        $mustNot: [{ sessionId: { $regex: ".+" } }],
        text: { $smart: "tea" },
      },
      limit: 5,
    });
  });

  it("does not recall one anonymous visitor's memory for another", async () => {
    await save.execute(
      { text: "Lives in Porto." },
      session("session-c", anonymous),
    );

    const recalled = await recall.execute(
      { query: "Porto" },
      session("session-d", anonymous),
    );

    expect(recalled).toEqual([]);
  });

  it("saves a signed-in caller's memory under their own key, recalled in a later session", async () => {
    const saved = (await save.execute(
      { text: "Lives in Lisbon." },
      session("session-e", signedIn),
    )) as { id: string; saved: boolean };

    // AgentKit replaces `:`, Redis's key separator, in a user id.
    const key = `agentkit:memory:https_//vercel.com_user_123:${saved.id}`;
    expect(saved).toEqual({ id: expect.any(String), saved: true });
    expect(upstash.documents.get(key)).toEqual({
      text: "Lives in Lisbon.",
      userId: "https_//vercel.com_user_123",
      createdAt: expect.any(Number),
    });
    expect(
      await recall.execute({ query: "Lisbon" }, session("session-f", signedIn)),
    ).toEqual([{ text: "Lives in Lisbon.", score: 1 }]);
  });
});
