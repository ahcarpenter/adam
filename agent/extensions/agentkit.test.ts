import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { expireAnonymousSession } from "#lib/anonymous-expiry";
import { validEnv } from "#lib/env.fixtures";

// These tests run the extension's own tools over this repository's mount and
// read the commands they send to Upstash, because the keys in those commands
// are what decides whether two callers share memory and chat history.

// eve binds a mount's config under the extension's namespace, which its
// bundler supplies. Outside a build the package falls back to this ambient
// scope, so setting it before the package loads lets the mount bind as it
// does at runtime.
const configScope = Symbol.for("eve.ext-config-scope");
const ambient = globalThis as Record<symbol, unknown>;

type Tool = { execute(input: unknown, ctx: unknown): Promise<unknown> };

// The chat-history tools are defineDynamic() definitions, which eve resolves
// before each model call. eve keeps the resolver under this registered
// symbol, so that separately bundled copies of eve can read each other's
// definitions; calling it is what eve does.
const resolver: unique symbol = Symbol.for("eve.dynamic");
type DynamicTool = { [resolver](ctx: unknown): Tool | null };

/** adam's agent/tools/agentkit__recall_memory.ts, which replaces the extension's. */
let recallOverride: Tool;

let tools: {
  save_memory: Tool;
  recall_memory: Tool;
  read_chat_history: DynamicTool;
  search_chat_history: DynamicTool;
};

/** Commands sent to the stubbed Upstash REST endpoint since the last test. */
const commands: string[][] = [];

/** The keys the stubbed database holds, for the one command that lists keys. */
let stored: string[] = [];

/**
 * The memory documents the stubbed search index holds, in the index's own
 * order, which is not the order they were saved in. Every search returns
 * them, up to its LIMIT, whatever its filter.
 */
let indexed: { key: string; text: string; createdAt: number }[] = [];

/** What Upstash sends for one search hit: the key, a score, the document. */
function hit({ key, ...document }: (typeof indexed)[number]) {
  return [key, "1", [["$", JSON.stringify(document)]]];
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(validEnv)) vi.stubEnv(key, value);
  // Answers as an empty database: no document at any key, no search hits.
  // Like Upstash, it answers in base64 only when the request asks for it
  // with `Upstash-Encoding: base64`; the client decides whether to ask.
  vi.stubGlobal(
    "fetch",
    async (_url: unknown, init: { body: string; headers?: HeadersInit }) => {
      const encodeString =
        new Headers(init.headers).get("Upstash-Encoding") === "base64"
          ? (value: string) => Buffer.from(value).toString("base64")
          : (value: string) => value;
      const encode = (value: unknown): unknown =>
        typeof value === "string"
          ? encodeString(value)
          : Array.isArray(value)
            ? value.map(encode)
            : value;
      const answer = (command: string[]) => {
        commands.push(command);
        if (String(command[0]).toUpperCase() === "SCAN") {
          const prefix = String(command[3]).replace(/\*$/, "");
          const found = stored.filter((key) => key.startsWith(prefix));
          return { result: [encode("0"), found.map(encode)] };
        }
        if (command[0] !== "SEARCH.QUERY") return { result: null };
        const limit = Number(command[command.indexOf("LIMIT") + 1]);
        return { result: encode(indexed.slice(0, limit).map(hit)) };
      };
      const body = JSON.parse(init.body) as string[] | string[][];
      return Response.json(
        Array.isArray(body[0])
          ? (body as string[][]).map(answer)
          : answer(body as string[]),
      );
    },
  );
  ambient[configScope] = "agentkit";
  await import("./agentkit");
  tools = (await import(
    "@upstash/agentkit-eve-extension/tools"
  )) as unknown as typeof tools;
  recallOverride = (await import("../tools/agentkit__recall_memory"))
    .default as unknown as Tool;
});

beforeEach(() => {
  commands.length = 0;
  stored = [];
  indexed = [];
});

afterAll(() => {
  delete ambient[configScope];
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

function session(id: string, caller: typeof anonymous) {
  return { session: { id, auth: { current: caller, initiator: caller } } };
}

function historyTool(tool: DynamicTool, ctx: unknown): Tool {
  const resolved = tool[resolver](ctx);
  if (!resolved) throw new Error("the mount did not enable chat history");
  return resolved;
}

/**
 * One caller using everything the extension keys by user: saving and
 * recalling a memory, then reading and searching chat history. Returns the
 * Upstash commands that took.
 */
async function visit(ctx: ReturnType<typeof session>) {
  const from = commands.length;
  await tools.save_memory.execute({ text: "prefers oolong" }, ctx);
  await tools.recall_memory.execute({ query: "tea" }, ctx);
  await historyTool(tools.read_chat_history, ctx).execute(
    { sessionId: ctx.session.id },
    ctx,
  );
  await historyTool(tools.search_chat_history, ctx).execute(
    { query: "tea" },
    ctx,
  );
  return commands.slice(from);
}

/** A document key, which carries its user as `agentkit:<store>:<userId>:<id>`. */
const documentKey = /^agentkit:(memory|chat):([^:]+):/;

/**
 * The searches a set of commands ran, with the store each searched and the
 * user its exact-match `userId` filter names. Memory and chat history share
 * one index, `agentkit`; a chat document is the one with a session id, so a
 * memory search excludes documents that have one.
 */
function searchesOf(sent: string[][]) {
  return sent
    .filter(([name, index]) => name === "SEARCH.QUERY" && index === "agentkit")
    .map(([, , query]) => ({
      store: /"\$mustNot":\[\{"sessionId"/.test(String(query))
        ? "memory"
        : "chat",
      userId: /"userId":\{"\$eq":"([^"]+)"\}/.exec(String(query))?.[1],
    }));
}

/**
 * The user ids a set of commands reads or writes under, per store: from the
 * document keys it names and the user filters of its searches.
 */
function userIdsOf(sent: string[][]) {
  const ids = { memory: new Set<string>(), chat: new Set<string>() };
  for (const command of sent) {
    for (const arg of command.map(String)) {
      const key = documentKey.exec(arg);
      if (key) ids[key[1] as keyof typeof ids].add(key[2] as string);
    }
  }
  for (const { store, userId } of searchesOf(sent)) {
    ids[store as keyof typeof ids].add(String(userId));
  }
  return ids;
}

describe("agentkit extension user keys", () => {
  it("keeps two anonymous sessions' memory and chat history apart", async () => {
    const first = await visit(session("session-a", anonymous));
    const second = await visit(session("session-b", anonymous));

    expect(userIdsOf(first)).toEqual({
      memory: new Set(["session-a"]),
      chat: new Set(["session-a"]),
    });
    expect(userIdsOf(second)).toEqual({
      memory: new Set(["session-b"]),
      chat: new Set(["session-b"]),
    });
    // Both searches ran, each filtered to its own session.
    expect(searchesOf(first)).toEqual([
      { store: "memory", userId: "session-a" },
      { store: "chat", userId: "session-a" },
    ]);
    expect(searchesOf(second)).toEqual([
      { store: "memory", userId: "session-b" },
      { store: "chat", userId: "session-b" },
    ]);
    // The id every anonymous caller shares never reaches the store.
    expect(JSON.stringify([first, second])).not.toContain("anonymous");
  });

  it("writes an anonymous session's memory and reads its history under its own key", async () => {
    const sent = await visit(session("session-a", anonymous));

    expect(sent.map((command) => command.slice(0, 2))).toEqual(
      expect.arrayContaining([
        ["JSON.SET", expect.stringMatching(/^agentkit:memory:session-a:/)],
        ["JSON.GET", "agentkit:chat:session-a:session-a"],
      ]),
    );
  });

  it("keeps a signed-in caller on one key across sessions", async () => {
    const user = {
      attributes: {},
      authenticator: "oidc",
      principalId: "https://issuer.example:user-7",
      principalType: "user",
    };

    const first = await visit(session("session-a", user));
    const second = await visit(session("session-b", user));

    // The extension replaces `:`, Redis's key separator, in a user id.
    const key = "https_//issuer.example_user-7";
    for (const sent of [first, second]) {
      expect(userIdsOf(sent)).toEqual({
        memory: new Set([key]),
        chat: new Set([key]),
      });
    }
  });

  // agent/lib/anonymous-expiry.ts expires an anonymous session's data by
  // key, and the key layout is this extension's, not adam's. If a new
  // version writes anywhere else, the expiry would silently stop reaching
  // it, so this runs the extension and the expiry against each other. The
  // chat key is taken from the read: the extension builds a chat's key in
  // one place for reads and writes, and its write runs in a hook the
  // package does not export.
  it("keeps an anonymous session's data where adam's 24-hour expiry reaches it", async () => {
    const ctx = session("visitor-1", anonymous);
    const sent = await visit(ctx);
    stored = [
      ...new Set(
        sent
          .flat()
          .map(String)
          .filter((arg) => documentKey.test(arg)),
      ),
    ];
    expect(stored).toEqual([
      expect.stringMatching(/^agentkit:memory:/),
      expect.stringMatching(/^agentkit:chat:/),
    ]);

    const from = commands.length;
    await expireAnonymousSession(ctx as never);

    const expired = commands
      .slice(from)
      .filter(([name]) => String(name).toUpperCase() === "EXPIRE");
    expect(expired.map(([, key]) => key).sort()).toEqual([...stored].sort());
    for (const [, , seconds] of expired) expect(seconds).toBe(86_400);
  });
});

/** The memory searches a set of commands ran, as their filter and LIMIT. */
function memorySearchesOf(sent: string[][]) {
  return sent
    .filter(([name, index]) => name === "SEARCH.QUERY" && index === "agentkit")
    .map((command) => ({
      filter: JSON.parse(String(command[2])) as unknown,
      limit: Number(command[command.indexOf("LIMIT") + 1]),
    }));
}

/** `count` memories for one user, saved one minute apart, oldest first. */
function memoriesOf(userId: string, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    key: `agentkit:memory:${userId}:m${i}`,
    text: `fact ${i}`,
    createdAt: Date.UTC(2026, 0, 1) + i * 60_000,
  }));
}

/** Shuffles deterministically, so the index's order is not the saved order. */
function unordered<T>(items: T[]): T[] {
  return items
    .map((item, i) => ({ item, rank: (i * 7_919) % items.length }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

describe("recall_memory override", () => {
  const user = {
    attributes: {},
    authenticator: "oidc",
    principalId: "https://issuer.example:user-7",
    principalType: "user",
  };
  const userKey = "https_//issuer.example_user-7";

  it("lists every memory, newest first, when there are more than the 5 a query recalls", async () => {
    indexed = unordered(memoriesOf(userKey, 30));

    const listed = (await recallOverride.execute(
      {},
      session("session-a", user),
    )) as { memories: { text: string; savedAt: string }[]; truncated: boolean };

    expect(listed.truncated).toBe(false);
    expect(listed.memories.map(({ text }) => text)).toEqual(
      Array.from({ length: 30 }, (_, i) => `fact ${29 - i}`),
    );
    expect(listed.memories[0]?.savedAt).toBe("2026-01-01T00:29:00.000Z");
  });

  it("asks the index for one more than it lists, filtered to the caller's memories", async () => {
    await recallOverride.execute({}, session("session-a", user));

    expect(memorySearchesOf(commands)).toEqual([
      {
        filter: {
          userId: { $eq: userKey },
          $mustNot: [{ sessionId: { $regex: ".+" } }],
        },
        limit: 101,
      },
    ]);
  });

  it("lists 100 and says it is truncated when the caller has more", async () => {
    indexed = unordered(memoriesOf(userKey, 150));

    const listed = (await recallOverride.execute(
      {},
      session("session-a", user),
    )) as { memories: { text: string }[]; truncated: boolean };

    expect(listed.truncated).toBe(true);
    expect(listed.memories).toHaveLength(100);
    const order = listed.memories.map(({ text }) =>
      Number(text.replace("fact ", "")),
    );
    expect(order).toEqual([...order].sort((a, b) => b - a));
  });

  it("is not truncated at exactly 100", async () => {
    indexed = unordered(memoriesOf(userKey, 100));

    const listed = (await recallOverride.execute(
      {},
      session("session-a", user),
    )) as { memories: unknown[]; truncated: boolean };

    expect(listed).toMatchObject({ truncated: false });
    expect(listed.memories).toHaveLength(100);
  });

  it("leaves out the save time of a memory stored without one", async () => {
    indexed = [
      { key: `agentkit:memory:${userKey}:old`, text: "old", createdAt: 0 },
    ];

    const listed = await recallOverride.execute({}, session("session-a", user));

    expect(listed).toEqual({ memories: [{ text: "old" }], truncated: false });
  });

  it("treats a blank query as a listing, as the extension does", async () => {
    await recallOverride.execute({ query: "  " }, session("session-a", user));

    expect(memorySearchesOf(commands).map(({ limit }) => limit)).toEqual([101]);
  });

  it("lists an anonymous session's own memories", async () => {
    await recallOverride.execute({}, session("session-a", anonymous));

    expect(searchesOf(commands)).toEqual([
      { store: "memory", userId: "session-a" },
    ]);
  });

  it("leaves a recall with a query exactly as the extension's", async () => {
    indexed = memoriesOf(userKey, 8);
    const ctx = session("session-a", user);

    const ours = await recallOverride.execute({ query: "tea" }, ctx);
    const oursSent = memorySearchesOf(commands);
    commands.length = 0;
    const theirs = await tools.recall_memory.execute({ query: "tea" }, ctx);

    expect(ours).toEqual(theirs);
    expect(oursSent).toEqual(memorySearchesOf(commands));
    expect(oursSent).toEqual([
      expect.objectContaining({
        filter: expect.objectContaining({ text: { $smart: "tea" } }),
        limit: 5,
      }),
    ]);
    expect(ours).toHaveLength(5);
  });
});
