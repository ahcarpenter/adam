import { redisMemory } from "@upstash/agentkit-eve/memory";
import { AgentMemory } from "@upstash/agentkit-sdk";
import { Redis } from "@upstash/redis";
import type { MemoryProvider, MemoryTurnStartedContext } from "eve/memory";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import winston from "winston";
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
    [
      "a JSON string rather than a list",
      JSON.stringify("https://issuer.example:user_1"),
    ],
  ])("is null for %s", (_, scope) => {
    expect(legacyUserId(scope)).toBeNull();
  });
});

// Intent: ADAM-32's "Copy each signed-in caller's saved facts on their next
// turn": the slot recalls a fact saved before the move on the caller's first
// turn, reads the old keys once, and keeps another caller's facts apart.
const issuer = "https://issuer.example";

const scope = (sub: string) => ({
  key: `memscope1__${sub}`,
  namespace: "test",
  value: JSON.stringify(["user", "vercel-sign-in", issuer, `${issuer}:${sub}`]),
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

describe("copyingLegacyFacts", () => {
  const upstash = createUpstash();
  let close: () => Promise<void>;
  let redis: Redis;

  beforeAll(async () => {
    const database = await upstash.listen();
    close = database.close;
    redis = new Redis({ url: database.url, token: "test" });
  });

  afterAll(() => close());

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

  // The old index exists on a database that ran the old code, because the
  // old code's first read created it.
  const oldIndexExists = () =>
    new AgentMemory({ redis }).list({ userId: "none", limit: 1 });

  it("recalls a fact the caller saved before the move, reading the old keys once", async () => {
    await new AgentMemory({ redis }).add({
      text: "Lives in Lisbon.",
      userId: `${issuer}:user_1`.replaceAll(":", "_"),
    });
    await oldIndexExists();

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

  it("copies every old fact when there are more than one batch of them", async () => {
    const memory = new AgentMemory({ redis });
    for (let n = 0; n < 25; n += 1) {
      await memory.add({
        text: `Fact number ${n}.`,
        userId: `${issuer}:user_3`.replaceAll(":", "_"),
      });
    }
    await oldIndexExists();

    await recalled("user_3", "What do you know?");

    const copied = [...upstash.documents.keys()].filter((key) =>
      key.startsWith("agentkit:memorySlot:memscope1__user_3:"),
    );
    expect(copied).toHaveLength(25);
  });

  it("leaves the caller's turn alone, and the copy to be tried again, when the copy fails", async () => {
    // user_6 has an old fact and the old index exists, so the copy reaches
    // the slot's save_memory and fails there.
    await new AgentMemory({ redis }).add({
      text: "Plays the cello.",
      userId: `${issuer}:user_6`.replaceAll(":", "_"),
    });
    await oldIndexExists();
    const error = vi
      .spyOn(winston, "error")
      .mockImplementation(() => undefined as never);
    const slot: MemoryProvider = {
      recall: {
        "turn.started": async () => ({ messages: [{ content: "recalled" }] }),
      },
      // A slot with no save_memory makes the copy of old facts fail.
      tools: async () => null,
    };

    const result = await copyingLegacyFacts(slot, redis).recall["turn.started"](
      turn("user_6", "hello"),
    );

    expect(result).toEqual({ messages: [{ content: "recalled" }] });
    expect(error).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith("copy of earlier memory failed", {
      event: "memory_copy_failed",
      sessionId: "session-user_6",
      reason: "the memory slot offers no save_memory",
    });
    expect(await redis.get("adam:memory-copied:memscope1__user_6")).toBeNull();
    error.mockRestore();
  });

  it("logs a slot with no tools as having no save_memory", async () => {
    await new AgentMemory({ redis }).add({
      text: "Keeps bees.",
      userId: `${issuer}:user_7`.replaceAll(":", "_"),
    });
    await oldIndexExists();
    const error = vi
      .spyOn(winston, "error")
      .mockImplementation(() => undefined as never);
    const slot: MemoryProvider = {
      recall: { "turn.started": async () => ({ messages: [] }) },
    };

    await copyingLegacyFacts(slot, redis).recall["turn.started"](
      turn("user_7", "hello"),
    );

    expect(error).toHaveBeenLastCalledWith("copy of earlier memory failed", {
      event: "memory_copy_failed",
      sessionId: "session-user_7",
      reason: "the memory slot offers no save_memory",
    });

    error.mockRestore();
  });

  it("logs a failure that is not an Error by its text", async () => {
    const error = vi
      .spyOn(winston, "error")
      .mockImplementation(() => undefined as never);
    const slot: MemoryProvider = {
      recall: { "turn.started": async () => ({ messages: [] }) },
    };
    const unreachable = new Proxy(redis, {
      get: (target, key) =>
        key === "get"
          ? async () => {
              throw "connection lost";
            }
          : Reflect.get(target, key),
    });
    await copyingLegacyFacts(slot, unreachable).recall["turn.started"](
      turn("user_8", "hello"),
    );

    expect(error).toHaveBeenLastCalledWith("copy of earlier memory failed", {
      event: "memory_copy_failed",
      sessionId: "session-user_8",
      reason: "connection lost",
    });
    error.mockRestore();
  });
});

describe("copyingLegacyFacts on a database that never had the old index", () => {
  const upstash = createUpstash();
  let close: () => Promise<void>;
  let redis: Redis;

  beforeAll(async () => {
    const database = await upstash.listen();
    close = database.close;
    redis = new Redis({ url: database.url, token: "test" });
  });

  afterAll(() => close());

  it("marks the copy done without creating the old index", async () => {
    const provider = copyingLegacyFacts(
      redisMemory({ redis, replayCacheTtlSeconds: 0 }),
      redis,
    );

    await provider.recall["turn.started"](turn("user_1", "hello"));

    expect(
      await redis.get("adam:memory-copied:memscope1__user_1"),
    ).not.toBeNull();
    expect(
      upstash.searches.filter((search) => search.index === "agentkit"),
    ).toEqual([]);
    // Creating the old index would take one of the database's search
    // indexes; the slot's own index is the only one it should have.
    expect(upstash.indexNames()).toEqual(["agentkit_memorySlot"]);
  });
});
