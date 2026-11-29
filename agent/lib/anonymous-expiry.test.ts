import { diag } from "@opentelemetry/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import winston from "winston";
import {
  anonymousRetentionSeconds,
  anonymousUser,
  expireAnonymousSession,
  onAnonymousTurnEnded,
  saveAnonymousMemory,
} from "./anonymous-expiry";
import { validEnv } from "./env.fixtures";

// These tests read the commands adam sends to Upstash, over a stand-in for
// its REST endpoint that holds a small keyspace. They cannot show what a
// real database then does with an expiry: whether a later rewrite of the
// document keeps it, or whether the search index drops an expired memory.

type Command = (string | number)[];

/**
 * Upstash answers in base64 only when the request asks for it with
 * `Upstash-Encoding: base64`, and the client decides whether to ask.
 */
function encoder(headers: HeadersInit | undefined) {
  return new Headers(headers).get("Upstash-Encoding") === "base64"
    ? (value: string) => Buffer.from(value).toString("base64")
    : (value: string) => value;
}

/**
 * Stands in for Upstash's REST endpoint over a keyspace of sets: answers
 * SADD and SMEMBERS from `sets`, encoded as the request asks, and records
 * every request and command sent, with the path it was sent to. A command
 * that walks the keyspace, such as SCAN or KEYS, fails, so no test passes by
 * reading the whole database.
 */
function stubUpstash(sets: Record<string, string[]> = {}) {
  const store = new Map(
    Object.entries(sets).map(([key, members]) => [key, new Set(members)]),
  );
  const commands: Command[] = [];
  const requests: { path: string; commands: Command[] }[] = [];
  let roundTrips = 0;
  const answer = (command: Command, encode: (value: string) => string) => {
    commands.push(command);
    const [name, key, ...rest] = command.map(String);
    switch (name?.toUpperCase()) {
      case "SADD": {
        const members = store.get(key as string) ?? new Set();
        store.set(key as string, members);
        for (const member of rest) members.add(member);
        return { result: rest.length };
      }
      case "SMEMBERS":
        return { result: [...(store.get(key as string) ?? [])].map(encode) };
      case "EXPIRE":
        return { result: store.has(key as string) ? 1 : 0 };
      case "JSON.SET":
        return { result: "OK" };
      default:
        return { error: `ERR the stub does not answer ${name}` };
    }
  };
  vi.stubGlobal(
    "fetch",
    async (url: unknown, init: { body: string; headers?: HeadersInit }) => {
      roundTrips++;
      const encode = encoder(init.headers);
      const body = JSON.parse(init.body) as Command | Command[];
      requests.push({
        path: new URL(String(url)).pathname,
        commands: Array.isArray(body[0])
          ? (body as Command[])
          : [body as Command],
      });
      return Response.json(
        Array.isArray(body[0])
          ? (body as Command[]).map((command) => answer(command, encode))
          : answer(body as Command, encode),
      );
    },
  );
  return {
    commands,
    requests,
    roundTrips: () => roundTrips,
    /** Each key given an expiry, with the seconds it was given. */
    expiries: () =>
      Object.fromEntries(
        commands
          .filter(([name]) => String(name).toUpperCase() === "EXPIRE")
          .map(([, key, seconds]) => [key, seconds]),
      ),
  };
}

// What eve's none() returns for every caller it accepts.
const anonymous = {
  attributes: {},
  authenticator: "none",
  principalId: "anonymous",
  principalType: "anonymous",
};

function principal(principalId: string, principalType: string) {
  return { attributes: {}, authenticator: "test", principalId, principalType };
}

type Auth = Parameters<typeof expireAnonymousSession>[0]["session"]["auth"];

function session(id: string, auth: Partial<Auth>) {
  return { session: { id, auth: auth as Auth } } as Parameters<
    typeof expireAnonymousSession
  >[0];
}

const anonymousSession = (id: string) =>
  session(id, { current: anonymous, initiator: anonymous });

/** The memory keys each anonymous session recorded, as the tool leaves them. */
const recorded = {
  "adam:session-memory-keys:session-a": [
    "agentkit:memory:session-a:m1",
    "agentkit:memory:session-a:m2",
    "agentkit:memory:session-a:m3",
  ],
  "adam:session-memory-keys:session-b": ["agentkit:memory:session-b:m1"],
  "adam:session-memory-keys:session-ab": ["agentkit:memory:session-ab:m1"],
};

/** Every caller that is not anonymous, which must cost nothing. */
const identified = [
  ["a signed-in user", principal("user-7", "user")],
  ["the Vercel team's service principal", principal("team", "service")],
  ["the app's own runtime principal", principal("eve:app", "runtime")],
] as const;

beforeEach(() => {
  for (const [key, value] of Object.entries(validEnv)) vi.stubEnv(key, value);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("saveAnonymousMemory", () => {
  it("saves the memory, records it and gives both 24 hours, in one transaction", async () => {
    const upstash = stubUpstash();
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    const id = await saveAnonymousMemory("session-a", "prefers oolong");

    const key = `agentkit:memory:session-a:${id}`;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(upstash.requests).toEqual([
      {
        path: "/multi-exec",
        commands: [
          [
            "JSON.SET",
            key,
            "$",
            JSON.stringify({
              text: "prefers oolong",
              userId: "session-a",
              createdAt: 1_700_000_000_000,
            }),
          ],
          ["sadd", "adam:session-memory-keys:session-a", key],
          ["expire", key, 86_400],
          ["expire", "adam:session-memory-keys:session-a", 86_400],
        ],
      },
    ]);
  });

  it("gives every memory its own id", async () => {
    stubUpstash();

    const ids = await Promise.all([
      saveAnonymousMemory("session-a", "one"),
      saveAnonymousMemory("session-a", "two"),
    ]);

    expect(new Set(ids).size).toBe(2);
  });

  // Upstash applies a transaction whole or not at all, so a failure cannot
  // leave a memory outside its session's set. What adam must not do is
  // write the memory any other way, or report a failed save as saved.
  it("fails the save, having sent nothing outside the transaction, when the transaction fails", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", async (url: unknown) => {
      paths.push(new URL(String(url)).pathname);
      return Response.json({ error: "ERR unavailable" }, { status: 400 });
    });

    await expect(
      saveAnonymousMemory("session-a", "prefers oolong"),
    ).rejects.toThrow("ERR unavailable");
    expect(paths).toEqual(["/multi-exec"]);
  });
});

describe("anonymousUser", () => {
  it("is the session id for an anonymous turn, with `:` replaced as the extension does", () => {
    expect(anonymousUser(anonymousSession("tenant:s1"))).toBe("tenant_s1");
  });

  it("is the session id for an anonymous turn on a signed-in caller's session", () => {
    expect(
      anonymousUser(
        session("session-a", {
          current: anonymous,
          initiator: principal("user-7", "user"),
        }),
      ),
    ).toBe("session-a");
  });

  it.each(identified)("is null for %s", (_name, caller) => {
    expect(
      anonymousUser(
        session("session-a", { current: caller, initiator: caller }),
      ),
    ).toBeNull();
  });

  it("is null for a session with no caller", () => {
    expect(anonymousUser(session("session-a", {}))).toBeNull();
  });
});

describe("expireAnonymousSession", () => {
  it("is a 24-hour retention", () => {
    expect(anonymousRetentionSeconds).toBe(86_400);
  });

  it("gives an anonymous session's chat history, every memory and its record 24 hours", async () => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(anonymousSession("session-a"));

    expect(upstash.expiries()).toEqual({
      "agentkit:chat:session-a:session-a": 86_400,
      "adam:session-memory-keys:session-a": 86_400,
      "agentkit:memory:session-a:m1": 86_400,
      "agentkit:memory:session-a:m2": 86_400,
      "agentkit:memory:session-a:m3": 86_400,
    });
  });

  // The cost this design exists for: it reads one session's record, never
  // the keyspace, so other sessions' data adds nothing.
  it("costs 2 round trips and 3 commands plus one per memory, whatever the database holds", async () => {
    const crowded: Record<string, string[]> = { ...recorded };
    for (let i = 0; i < 10_000; i++) {
      crowded[`adam:session-memory-keys:other-${i}`] = [
        `agentkit:memory:other-${i}:m1`,
      ];
    }
    const upstash = stubUpstash(crowded);

    await expireAnonymousSession(anonymousSession("session-a"));

    expect(upstash.roundTrips()).toBe(2);
    expect(upstash.commands).toHaveLength(3 + 3);
    expect(upstash.commands[0]).toEqual([
      "smembers",
      "adam:session-memory-keys:session-a",
    ]);
  });

  it("expires the chat history of a session that saved no memory", async () => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(anonymousSession("session-b2"));

    expect(upstash.roundTrips()).toBe(2);
    expect(upstash.expiries()).toEqual({
      "agentkit:chat:session-b2:session-b2": 86_400,
      "adam:session-memory-keys:session-b2": 86_400,
    });
  });

  it.each(identified)("sends nothing for %s", async (_name, caller) => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(
      session("session-a", { current: caller, initiator: caller }),
    );

    expect(upstash.commands).toEqual([]);
  });

  it("sends nothing for a signed-in turn on a session an anonymous caller started", async () => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(
      session("session-a", {
        current: principal("user-7", "user"),
        initiator: anonymous,
      }),
    );

    expect(upstash.commands).toEqual([]);
  });

  it("sends nothing for a session with no caller", async () => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(session("session-a", {}));

    expect(upstash.commands).toEqual([]);
  });

  it("expires only the session-keyed data of an anonymous turn on a signed-in caller's session", async () => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(
      session("session-a", {
        current: anonymous,
        initiator: principal("user-7", "user"),
      }),
    );

    expect(Object.keys(upstash.expiries())).toEqual([
      "agentkit:chat:session-a:session-a",
      "adam:session-memory-keys:session-a",
      "agentkit:memory:session-a:m1",
      "agentkit:memory:session-a:m2",
      "agentkit:memory:session-a:m3",
    ]);
  });

  it("falls back to the initiator when the turn has no caller of its own", async () => {
    const upstash = stubUpstash(recorded);

    await expireAnonymousSession(
      session("session-b", { initiator: anonymous }),
    );

    expect(Object.keys(upstash.expiries())).toEqual([
      "agentkit:chat:session-b:session-b",
      "adam:session-memory-keys:session-b",
      "agentkit:memory:session-b:m1",
    ]);
  });

  it("reaches no other caller's keys through glob characters in a session id", async () => {
    const upstash = stubUpstash({
      ...recorded,
      "adam:session-memory-keys:*": ["agentkit:memory:*:m9"],
    });

    await expireAnonymousSession(anonymousSession("*"));

    expect(upstash.expiries()).toEqual({
      "agentkit:chat:*:*": 86_400,
      "adam:session-memory-keys:*": 86_400,
      "agentkit:memory:*:m9": 86_400,
    });
  });

  it("replaces the key separator in a session id, as the extension does", async () => {
    const upstash = stubUpstash({
      "adam:session-memory-keys:tenant_s1": ["agentkit:memory:tenant_s1:m1"],
    });

    await expireAnonymousSession(anonymousSession("tenant:s1"));

    expect(upstash.expiries()).toEqual({
      "agentkit:chat:tenant_s1:tenant_s1": 86_400,
      "adam:session-memory-keys:tenant_s1": 86_400,
      "agentkit:memory:tenant_s1:m1": 86_400,
    });
  });

  it("expires what saveAnonymousMemory recorded", async () => {
    const upstash = stubUpstash();
    const ctx = anonymousSession("session-c");

    const first = await saveAnonymousMemory("session-c", "one");
    const second = await saveAnonymousMemory("session-c", "two");
    upstash.commands.length = 0;
    await expireAnonymousSession(ctx);

    expect(upstash.expiries()).toEqual({
      "agentkit:chat:session-c:session-c": 86_400,
      "adam:session-memory-keys:session-c": 86_400,
      [`agentkit:memory:session-c:${first}`]: 86_400,
      [`agentkit:memory:session-c:${second}`]: 86_400,
    });
  });
});

describe("onAnonymousTurnEnded", () => {
  it("expires the session of the turn that ended", async () => {
    const upstash = stubUpstash(recorded);

    await onAnonymousTurnEnded(
      { type: "turn.settled" },
      anonymousSession("session-b"),
    );

    expect(upstash.expiries()).toEqual({
      "agentkit:chat:session-b:session-b": 86_400,
      "adam:session-memory-keys:session-b": 86_400,
      "agentkit:memory:session-b:m1": 86_400,
    });
  });

  it("logs a failed expiry instead of failing the turn", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: "ERR unavailable" }, { status: 400 }),
    );
    const warn = vi
      .spyOn(winston, "warn")
      .mockImplementation(() => winston as never);

    await expect(
      onAnonymousTurnEnded(
        { type: "turn.settled" },
        anonymousSession("session-a"),
      ),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      "anonymous session expiry failed",
      expect.objectContaining({
        event: "anonymous_expiry_failed",
        sessionId: "session-a",
        reason: expect.stringContaining("ERR unavailable"),
      }),
    );
  });

  it("logs a non-Error failure as its string form", async () => {
    vi.stubGlobal("fetch", async () => {
      throw "offline";
    });
    const warn = vi
      .spyOn(winston, "warn")
      .mockImplementation(() => winston as never);

    await onAnonymousTurnEnded(
      { type: "turn.settled" },
      anonymousSession("session-a"),
    );

    expect(warn).toHaveBeenCalledWith(
      "anonymous session expiry failed",
      expect.objectContaining({ reason: "offline" }),
    );
  });

  // winston is one of the things that can be failing when Redis is, and a
  // throw from the hook's own log call must not escape the hook either.
  it("contains a failing logger", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: "ERR unavailable" }, { status: 400 }),
    );
    vi.spyOn(winston, "warn").mockImplementation(() => {
      throw new Error("logger down");
    });
    const diagError = vi.spyOn(diag, "error").mockImplementation(() => {});

    await expect(
      onAnonymousTurnEnded(
        { type: "turn.settled" },
        anonymousSession("session-a"),
      ),
    ).resolves.toBeUndefined();

    expect(diagError).toHaveBeenCalledWith(
      "anonymous expiry logging failed",
      expect.objectContaining({ message: "logger down" }),
    );
  });
});
