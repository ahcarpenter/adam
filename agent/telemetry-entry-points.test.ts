import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validEnv } from "#lib/env.fixtures";

// Every file eve loads from these directories is an entry point: eve decides
// which of them a process loads, and in what order, so each one bootstraps
// telemetry itself (agent/lib/telemetry.ts). This finds them on disk, so a
// file added later is checked without being listed here.
const entryPointDirectories = [
  "channels",
  "hooks",
  "instrumentation",
  "tools",
  "memory",
];

const agentRoot = fileURLToPath(new URL(".", import.meta.url));

function entryPoints(): string[] {
  return entryPointDirectories.flatMap((directory) =>
    readdirSync(join(agentRoot, directory), { recursive: true })
      .map(String)
      .filter(
        (file) =>
          file.endsWith(".ts") &&
          !file.endsWith(".test.ts") &&
          !file.endsWith(".fixtures.ts"),
      )
      .map((file) => join(directory, file))
      .sort(),
  );
}

const ensureTelemetry = vi.hoisted(() => vi.fn());
vi.mock("#lib/telemetry", () => ({ ensureTelemetry }));

describe("every entry point bootstraps telemetry", () => {
  beforeEach(() => {
    for (const [key, value] of Object.entries(validEnv)) vi.stubEnv(key, value);
    vi.resetModules();
    ensureTelemetry.mockClear();
  });

  // eve 1.11's dev server imports every file in instrumentation/, test files
  // included, and stops on the import of vitest.
  it("keeps test files out of instrumentation/", () => {
    expect(
      readdirSync(join(agentRoot, "instrumentation")).filter((file) =>
        /\.(test|spec)\./.test(file),
      ),
    ).toEqual([]);
  });

  it("finds the entry points", () => {
    expect(entryPoints()).toEqual(
      expect.arrayContaining([
        join("channels", "eve.ts"),
        join("hooks", "observability.ts"),
        join("instrumentation", "startup.ts"),
        join("tools", "bash.ts"),
        join("memory", "agentkit.ts"),
      ]),
    );
  });

  it.each(entryPoints())(
    "%s calls ensureTelemetry() at import",
    async (file) => {
      await import(join(agentRoot, file));

      expect(ensureTelemetry).toHaveBeenCalled();
    },
  );
});
