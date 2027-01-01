import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { validEnv } from "#lib/env.fixtures";
import { withBuildAccess } from "#scripts/access-setting";

const run = promisify(execFile);

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const eve = join(
  dirname(createRequire(import.meta.url).resolve("eve/package.json")),
  "bin/eve.js",
);

type Setting = "true" | "false" | undefined;

/**
 * The tools eve compiles into this agent under one state of the setting.
 * `eve info` compiles the agent the way `eve build` does and prints the
 * tools every caller is offered, so this is eve's own answer, not a reading
 * of agent/agent.ts. Tools decided per caller at run time are not in that
 * list; agent/caller-tools.test.ts covers those.
 */
async function resolvedTools(setting: Setting): Promise<string[]> {
  let env: NodeJS.ProcessEnv = { ...process.env, ...validEnv };
  delete env.ALLOW_ANONYMOUS_ACCESS;
  if (setting !== undefined) env = withBuildAccess(env, setting);
  const { stdout } = await eveInfo(env);
  return (JSON.parse(stdout) as { tools: string[] }).tools;
}

function eveInfo(env: NodeJS.ProcessEnv) {
  return run(process.execPath, [eve, "info", "--json"], { cwd: appRoot, env });
}

// Every tool eve adds to an agent that does not ask for it: the sandbox
// shell and files, web fetch, web search and the sub-agent. eve's task tools
// (eve__task_wait, eve__task_cancel) come with the shell or the sub-agent,
// and `eve info` does not list them.
const defaultTools = [
  "bash",
  "read_file",
  "write_file",
  "edit_file",
  "web_fetch",
  "web_search",
  "agent",
];

describe("agent tool set", () => {
  const tools = new Map<Setting, string[]>();

  beforeAll(async () => {
    for (const setting of [undefined, "false", "true"] as const) {
      tools.set(setting, await resolvedTools(setting));
    }
  }, 120_000);

  // eve run directly passes no condition, so the build holds "false".
  it("does not compile an open setting that its build constant disagrees with", async () => {
    const env = {
      ...process.env,
      ...validEnv,
      ALLOW_ANONYMOUS_ACCESS: "true",
    };

    await expect(eveInfo(env)).rejects.toThrow(
      "eve was started for a build with it false",
    );
  }, 60_000);

  describe.each<Setting>([undefined, "false"])(
    "with ALLOW_ANONYMOUS_ACCESS=%s",
    (setting) => {
      it.each(defaultTools)("keeps eve's default %s tool", (tool) => {
        expect(tools.get(setting)).toContain(tool);
      });
    },
  );

  describe("with ALLOW_ANONYMOUS_ACCESS=true", () => {
    // None is compiled in for every caller. The shell, file and web-fetch
    // tools come back before each model call for callers with an identity.
    it.each(defaultTools)("offers no %s tool", (tool) => {
      expect(tools.get("true")).not.toContain(tool);
    });

    // Only eve's defaults go. Document search (search, search_aggregate,
    // search_count) stays for every caller on purpose: a retrieval demo
    // needs it, and its index is shared. Memory is not in this list: the
    // memory slot's tools are resolved per caller before each model call
    // (agent/memory-tools.test.ts).
    it("keeps every tool that is not an eve default, document search included on purpose", () => {
      const open = tools.get("true");

      expect(open).toEqual(
        tools.get(undefined)?.filter((tool) => !defaultTools.includes(tool)),
      );
      expect(open).toEqual([
        "agentkit__search",
        "agentkit__search_aggregate",
        "agentkit__search_count",
      ]);
    });
  });
});
