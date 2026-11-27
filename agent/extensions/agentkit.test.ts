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

let tools: {
  save_memory: Tool;
  recall_memory: Tool;
  read_chat_history: DynamicTool;
  search_chat_history: DynamicTool;
};

/** Commands sent to the stubbed Upstash REST endpoint since the last test. */
const commands: string[][] = [];

/** Requests made to the stubbed Upstash REST endpoint since the last test. */
let roundTrips = 0;

/** The path of each of those requests: `/pipeline`, `/multi-exec` or `/`. */
const paths: string[] = [];

/** The sets the stubbed database holds; every other key reads as absent. */
const sets = new Map<string, Set<string>>();

/** While set, the stubbed endpoint fails every request, as an outage would. */
let unavailable = false;

/** The extension's own save_memory, which adam's replaces at runtime. */
let extensionSave: Tool;

beforeAll(async () => {
  for (const [key, value] of Object.entries(validEnv)) vi.stubEnv(key, value);
  // Answers as an empty database: no document at any key, no search hits.
  // Like Upstash, it answers in base64 only when the request asks for it
  // with `Upstash-Encoding: base64`; the client decides whether to ask.
  vi.stubGlobal(
    "fetch",
    async (url: unknown, init: { body: string; headers?: HeadersInit }) => {
      const encode =
        new Headers(init.headers).get("Upstash-Encoding") === "base64"
          ? (value: string) => Buffer.from(value).toString("base64")
          : (value: string) => value;
      roundTrips++;
      paths.push(new URL(String(url)).pathname);
      if (unavailable) {
        return Response.json({ error: "ERR unavailable" }, { status: 400 });
      }
      const answer = (command: string[]) => {
        commands.push(command);
        const [name, key = "", ...members] = command.map(String);
        switch (name.toUpperCase()) {
          case "SADD":
            sets.set(key, new Set([...(sets.get(key) ?? []), ...members]));
            return { result: members.length };
          case "SMEMBERS":
            return { result: [...(sets.get(key) ?? [])].map(encode) };
          case "SEARCH.QUERY":
            return { result: [] };
          default:
            return { result: null };
        }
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
  tools = {
    ...(await import("@upstash/agentkit-eve-extension/tools")),
  } as unknown as typeof tools;
  extensionSave = tools.save_memory;
  // adam's own save_memory, which replaces the extension's at runtime.
  tools.save_memory = (await import("#tools/agentkit__save_memory"))
    .default as unknown as Tool;
});

beforeEach(() => {
  commands.length = 0;
  roundTrips = 0;
  paths.length = 0;
  sets.clear();
  vi.restoreAllMocks();
  unavailable = false;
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
    const written = [
      ...new Set(
        sent
          .flat()
          .map(String)
          .filter((arg) => documentKey.test(arg)),
      ),
    ];
    expect(written).toEqual([
      expect.stringMatching(/^agentkit:memory:visitor-1:/),
      "agentkit:chat:visitor-1:visitor-1",
    ]);

    const from = commands.length;
    await expireAnonymousSession(ctx as never);

    const expired = commands
      .slice(from)
      .filter(([name]) => String(name).toUpperCase() === "EXPIRE");
    expect(expired.map(([, key]) => key).sort()).toEqual(
      [...written, "adam:session-memory-keys:visitor-1"].sort(),
    );
    for (const [, , seconds] of expired) expect(seconds).toBe(86_400);
  });
});

// adam's save_memory replaces the extension's to save an anonymous memory
// and record it for the expiry in one transaction; see
// agent/lib/anonymous-expiry.ts. These pin that it stores what the
// extension would, and what it costs, which with the expiry is the whole of
// adam's own cost per turn.
describe("adam's save_memory", () => {
  const user = {
    attributes: {},
    authenticator: "oidc",
    principalId: "user-7",
    principalType: "user",
  };

  /** The key and parsed document of each JSON.SET sent since `from`. */
  function documentsWritten(from: number) {
    return commands
      .slice(from)
      .filter(([name]) => name === "JSON.SET")
      .map(([, key, path, value]) => ({
        key: String(key),
        path,
        document: JSON.parse(String(value)) as Record<string, unknown>,
      }));
  }

  it("answers as the extension's own does", async () => {
    const saved = await tools.save_memory.execute(
      { text: "prefers oolong" },
      session("session-a", anonymous),
    );

    expect(saved).toEqual({ id: expect.any(String), saved: true });
  });

  // adam writes an anonymous memory itself, so that it can share a
  // transaction. If AgentKit changes its key layout or document, recall
  // would silently stop finding adam's memories; this fails first.
  it("writes an anonymous memory exactly where and as the extension's own save does", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const ctx = session("session-a", anonymous);

    await extensionSave.execute({ text: "prefers oolong" }, ctx);
    const [theirs] = documentsWritten(0);
    const from = commands.length;
    await tools.save_memory.execute({ text: "prefers oolong" }, ctx);
    const [ours] = documentsWritten(from);

    const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    const layout = new RegExp(`^agentkit:memory:session-a:${uuid}$`);
    expect(theirs?.key).toMatch(layout);
    expect(ours?.key).toMatch(layout);
    expect(ours?.path).toBe(theirs?.path);
    expect(ours?.document).toEqual(theirs?.document);
  });

  it("saves an anonymous memory and records it in one transaction, in one round trip", async () => {
    await tools.save_memory.execute(
      { text: "prefers oolong" },
      session("session-a", anonymous),
    );

    const key = String(commands[0]?.[1]);
    expect(key).toMatch(/^agentkit:memory:session-a:/);
    expect(paths).toEqual(["/multi-exec"]);
    expect(commands.map((command) => command.slice(0, 3))).toEqual([
      ["JSON.SET", key, "$"],
      ["sadd", "adam:session-memory-keys:session-a", key],
      ["expire", key, 86_400],
      ["expire", "adam:session-memory-keys:session-a", 86_400],
    ]);
  });

  it("leaves a signed-in caller's save to the extension alone", async () => {
    await tools.save_memory.execute(
      { text: "prefers oolong" },
      session("session-a", user),
    );

    expect(roundTrips).toBe(1);
    expect(commands.map(([name]) => name)).toEqual(["JSON.SET"]);
    expect(documentsWritten(0)[0]?.key).toMatch(/^agentkit:memory:user-7:/);
  });

  // An anonymous turn that saves m memories, with the expiry at its end:
  // m + 2 round trips and 3 + 5m commands, neither depending on what else
  // the database holds. The extension's own save would have cost m of each.
  it("costs an anonymous turn one round trip per save and 2 more", async () => {
    const ctx = session("session-a", anonymous);
    for (const text of ["prefers oolong", "lives in Lisbon"]) {
      await tools.save_memory.execute({ text }, ctx);
    }
    await expireAnonymousSession(ctx as never);

    expect(roundTrips).toBe(2 + 2);
    expect(commands).toHaveLength(3 + 5 * 2);
  });

  it("fails an anonymous save whose transaction fails, and writes nothing else", async () => {
    unavailable = true;

    await expect(
      tools.save_memory.execute(
        { text: "prefers oolong" },
        session("session-a", anonymous),
      ),
    ).rejects.toThrow("ERR unavailable");
    // The one request was the transaction; no write went out on its own.
    expect(paths).toEqual(["/multi-exec"]);
  });
});
