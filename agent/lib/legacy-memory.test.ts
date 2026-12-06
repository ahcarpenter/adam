import { redisMemory } from "@upstash/agentkit-eve/memory";
import { AgentMemory } from "@upstash/agentkit-sdk";
import { Redis } from "@upstash/redis";
import type { MemoryTurnStartedContext } from "eve/memory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyingLegacyFacts, legacyUserId } from "./legacy-memory";
import { createUpstash } from "./upstash.fixtures";

// Intent: a signed-in caller's facts saved before the move are found under
// the key adam used then (ADAM-32, "Copy each signed-in caller's saved
// facts"). The scope values are the two shapes eve's byPrincipal returns.
describe("legacyUserId", () => {
  it("takes the principal id from a signed-in caller's scope, with : written as _ as AgentKit keyed it", () => {
    const scope = JSON.stringify([
      "user",
      "vercel-sign-in",
      "https://issuer.example",
      "https://issuer.example:user_1",
    ]);

    expect(legacyUserId(scope)).toBe("https_//issuer.example_user_1");
  });

  it("is local-dev for local development", () => {
    expect(legacyUserId("local-dev")).toBe("local-dev");
  });

  it.each([
    ["a value that is not a principal scope", "not json"],
    ["a scope tuple", ["a", "b"]],
    ["an empty list", "[]"],
  ])("is null for %s", (_, scope) => {
    expect(legacyUserId(scope)).toBeNull();
  });
});

// Intent: ADAM-32's "Copy each signed-in caller's saved facts on their next
// turn": the slot recalls a fact saved before the move on the caller's first
// turn, reads the old keys once, and keeps another caller's facts apart.
describe("copyingLegacyFacts", () => {
  const issuer = "https://issuer.example";
  const upstash = createUpstash();
  let close: () => Promise<void>;
  let redis: Redis;

  beforeAll(async () => {
    const database = await upstash.listen();
    close = database.close;
    redis = new Redis({ url: database.url, token: "test" });
  });

  afterAll(() => close());

  const scope = (sub: string) => ({
    key: `memscope1__${sub}`,
    namespace: "test",
    value: JSON.stringify([
      "user",
      "vercel-sign-in",
      issuer,
      `${issuer}:${sub}`,
    ]),
  });

  /** The context eve gives a recall at the start of a caller's turn. */
  const turn = (sub: string, input: string) =>
    ({
      memory: { scope: scope(sub), slot: "agentkit" },
      session: { id: `session-${sub}`, auth: {} },
      turn: {
        id: "turn_0",
        sequence: 0,
        input: [{ role: "user", content: input }],
      },
      messages: [{ role: "user", content: input }],
      operationId: `${sub}-${input}`,
      abortSignal: new AbortController().signal,
    }) as unknown as MemoryTurnStartedContext;

  const provider = () =>
    copyingLegacyFacts(
      redisMemory({ redis, rememberMessages: "all", replayCacheTtlSeconds: 0 }),
      redis,
    );
  const recalled = async (sub: string, input: string) => {
    const result = await provider().recall["turn.started"](turn(sub, input));
    return result?.messages.map((message) => message.content).join("\n");
  };
  const oldIndexReads = () =>
    upstash.searches.filter((search) => search.index === "agentkit").length;

  it("recalls a fact the caller saved before the move, reading the old keys once", async () => {
    await new AgentMemory({ redis }).add({
      text: "Lives in Lisbon.",
      userId: `${issuer}:user_1`.replaceAll(":", "_"),
    });

    expect(await recalled("user_1", "Where do I live?")).toContain(
      "Lives in Lisbon.",
    );
    const reads = oldIndexReads();
    expect(reads).toBeGreaterThan(0);

    expect(await recalled("user_1", "And now?")).toContain("Lives in Lisbon.");
    expect(oldIndexReads()).toBe(reads);
  });

  it("recalls nothing of another caller's old facts, and still marks the copy done", async () => {
    expect(await recalled("user_2", "Where do I live?")).not.toContain(
      "Lisbon",
    );
    expect(
      await redis.get("adam:memory-copied:memscope1__user_2"),
    ).not.toBeNull();
  });
});
