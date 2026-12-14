import { Client, ClientError, SessionNotActiveError } from "eve/client";
import type { Delivery } from "eve/sessions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validEnv } from "#lib/env.fixtures";
import {
  adamFile,
  deployScratchApp,
  removeScratchApps,
  type ScratchApp,
} from "#lib/scratch-app.fixtures";
import { startIssuer } from "#lib/vercel-sign-in.fixtures";

// Which tools a caller is offered is decided inside eve, before every model
// call, from files eve compiles. So this runs eve itself, built and
// started as a deployment is: a real server, real HTTP requests, real route
// auth, and adam's own agent/agent.ts, agent/tools/ and sign-in
// authenticator. Only two things are stood in for. The model is eve's
// mockModel, which answers with the names of the tools eve offered it, so
// no model is called. And Vercel, as the issuer of sign-in tokens, is a
// local server.
//
// The agent under test is a scratch eve app that imports adam's files from
// where they are, because the model is part of agent/agent.ts and cannot be
// swapped from outside. No test here runs a sandbox tool: a sandbox needs
// Docker or a package adam does not install, and what is under test is
// which tools a caller is offered, not what the tools do.

const clientId = "cl_adam_test";

// The five of eve's default tools that can be decided per caller.
const perCaller = ["bash", "edit_file", "read_file", "web_fetch", "write_file"];

// What eve offers a caller who gets those five, sorted as the mock model
// reports them. eve adds its task tools, eve__task_wait and eve__task_cancel,
// to a turn whose caller gets bash, which can hand a long command to a
// background task. It also adds them to every later turn of a session that
// has started a task; no session here starts one, because that takes a
// sandbox.
const offeredWithBash = [
  "bash",
  "edit_file",
  "eve__task_cancel",
  "eve__task_wait",
  "read_file",
  "web_fetch",
  "write_file",
];

let vercel: Awaited<ReturnType<typeof startIssuer>>;

/** The scratch app's files, all of them adam's own but the model. */
function scratchFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  // adam's own tool files, re-exported from where they are.
  for (const tool of perCaller) {
    files[`agent/tools/${tool}.ts`] =
      `export { default } from ${adamFile(`agent/tools/${tool}.ts`)};\n`;
  }
  files["agent/instructions.md"] = "A test agent.\n";
  // adam's agent definition with only the model replaced.
  files["agent/agent.ts"] = `import { defineAgent } from "eve";
import { mockModel } from "eve/evals";
import adam from ${adamFile("agent/agent.ts")};

export default defineAgent({
  ...adam,
  model: mockModel(({ tools }) =>
    JSON.stringify(tools.map((tool) => tool.name).sort()),
  ),
  modelContextWindowTokens: 100_000,
});
`;
  // The two entries of adam's auth list that decide who a caller is on an
  // open deployment. The rate limiter is left out: it needs Upstash.
  files["agent/channels/eve.ts"] = `import { none } from "eve/channels/auth";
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
`;
  return files;
}

/** The environment a scratch app runs in, under one state of the setting. */
function environment(allowAnonymousAccess: "true" | "false") {
  return {
    ...process.env,
    ...validEnv,
    // Under vitest's NODE_ENV=test eve swaps every authored model for its
    // own bootstrap model, which does not report the tools.
    NODE_ENV: "production",
    ALLOW_ANONYMOUS_ACCESS: allowAnonymousAccess,
    TEST_ISSUER: vercel.issuer,
  };
}

/**
 * Builds the scratch app under one state of the setting and starts the
 * built output under another, the way a deployment is built and then run.
 */
function deploy(input: {
  built: "true" | "false";
  started: "true" | "false";
}): Promise<ScratchApp> {
  return deployScratchApp({
    name: "caller-tools",
    files: scratchFiles(),
    built: environment(input.built),
    started: environment(input.started),
  });
}

beforeAll(async () => {
  vercel = await startIssuer();
});

afterAll(async () => {
  await vercel.close();
  await removeScratchApps();
});

function caller(host: string, sub?: string) {
  return new Client({
    baseUrl: host,
    ...(sub
      ? { auth: { bearer: vercel.idToken({ aud: clientId, sub }) } }
      : {}),
  });
}

/** A send refused because the session is not active to this caller, and no other error. */
async function expectNotActive(sent: Promise<unknown>) {
  const error = await sent.then(
    () => undefined,
    (failure: unknown) => failure,
  );
  expect(SessionNotActiveError.is(error)).toBe(true);
  expect((error as SessionNotActiveError).code).toBe("session_not_active");
}

/** The tools eve offered the model on one turn, as the mock model reports. */
async function offered(
  server: ScratchApp,
  delivery: Delivery,
): Promise<string[]> {
  const result = await delivery.result();
  if (result.status === "failed" || result.reply === undefined) {
    throw new Error(
      `the message ended ${result.status} (${result.outcome}):\n${JSON.stringify(result.error, null, 2)}\n${server.log()}`,
    );
  }
  try {
    return JSON.parse(result.reply) as string[];
  } catch {
    throw new Error(
      `the model was not adam's mock: ${result.reply}\n${server.log()}`,
    );
  }
}

// eve's default tools that stay off for every caller on an open deployment,
// because eve fixes them when the agent is built.
const offForEveryone = ["agent", "web_search"];

describe("tools per caller, on a deployment open to anonymous callers", () => {
  let open: ScratchApp;

  beforeAll(async () => {
    open = await deploy({ built: "true", started: "true" });
  }, 300_000);

  afterAll(() => open?.stop());

  const tools = async (sub?: string) => {
    const { delivery } = await caller(open.host, sub).sessions.create({
      message: "hello",
    });
    return offered(open, delivery);
  };

  // The memory slot and document search are not in the scratch app, so the
  // list of an anonymous caller is empty rather than search.
  it("offers an anonymous caller none of eve's default tools, nor bash's task tools", async () => {
    expect(await tools()).toEqual([]);
  }, 60_000);

  it("offers a signed-in caller the shell, file and web-fetch tools, with bash's task tools", async () => {
    expect(await tools("user_1")).toEqual(offeredWithBash);
  }, 60_000);

  it.each(offForEveryone)(
    "offers no caller the %s tool",
    async (tool) => {
      expect(await tools("user_1")).not.toContain(tool);
    },
    60_000,
  );

  // A session created since eve records members serves its routes only to
  // them (eve's channel docs, "Session access"), so a caller who is not a
  // member is refused, whatever it is offered, and the members' turns are
  // each judged for the caller who sends them. Sessions created before that
  // stay open to every caller the auth admits, and callers sharing a
  // principal share sessions; this test covers sessions created since.
  it("offers each member's turn the tools its caller may use, and refuses a non-member", async () => {
    const { session, delivery } = await caller(
      open.host,
      "user_1",
    ).sessions.create({ message: "hello" });
    expect(await offered(open, delivery)).toEqual(offeredWithBash);

    const anonymous = caller(open.host).sessions.attach(delivery.sessionId);
    await expectNotActive(anonymous.send("hello again"));

    expect(await offered(open, await session.send("and again"))).toEqual(
      offeredWithBash,
    );
  }, 90_000);

  it("refuses a caller who signs in on an anonymous session it is not a member of", async () => {
    const { session, delivery } = await caller(open.host).sessions.create({
      message: "hello",
    });
    expect(await offered(open, delivery)).toEqual([]);

    const signedIn = caller(open.host, "user_1").sessions.attach(
      delivery.sessionId,
    );
    await expectNotActive(signedIn.send("hello again"));

    expect(await offered(open, await session.send("and again"))).toEqual([]);
  }, 90_000);

  it("resolves every tool without an error", () => {
    // eve logs a resolver that throws, or that answers differently when it
    // runs again, under these messages.
    expect(open.log()).not.toMatch(
      /Dynamic value ".*" (failed|didn't evaluate|returned something different)/,
    );
  });
});

// agent/agent.ts and the per-caller tool files read ALLOW_ANONYMOUS_ACCESS
// when the agent is built, and the tool files read it again when it starts,
// through offeredToIdentifiedCallers (agent/lib/caller.ts). The
// dangerous disagreement is an agent built closed, with eve's default tools
// compiled in, started open: anonymous callers are admitted. This pins what
// eve does then, which is refuse every request, so an upgrade that started
// serving such an agent would fail here rather than in production.
describe.each([
  { built: "false", started: "true", detail: "to provide an execute function" },
  { built: "true", started: "false", detail: "to be created by defineDynamic" },
] as const)(
  "an agent built with ALLOW_ANONYMOUS_ACCESS=$built and started with $started",
  ({ built, started, detail }) => {
    let mismatched: ScratchApp;

    beforeAll(async () => {
      mismatched = await deploy({ built, started });
    }, 300_000);

    afterAll(() => mismatched?.stop());

    it.each([
      ["an anonymous caller", undefined],
      ["a signed-in caller", "user_1"],
    ])(
      "answers %s 500 and runs no turn",
      async (_, sub) => {
        const failure = await caller(mismatched.host, sub)
          .sessions.create({ message: "hello" })
          .then(
            () => undefined,
            (error: unknown) => error,
          );

        expect(failure).toBeInstanceOf(ClientError);
        expect((failure as ClientError).status).toBe(500);
        expect(mismatched.log()).toContain(detail);
        expect(mismatched.log()).toMatch(/from "tools\/\w+\.ts"/);
      },
      60_000,
    );
  },
);
