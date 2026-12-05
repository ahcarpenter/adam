import { describe, expect, it } from "vitest";
import config from "../vitest.config";
import {
  coveredSources,
  describeSelection,
  selectTests,
} from "./test-selection";

// The rules are the approved CI plan's gate 2 (CONTRIBUTING.md, "How CI checks
// a change"). Each change below is the file list of a commit on main, unless
// its comment says otherwise.

describe("selectTests", () => {
  it("runs no tests when only documentation changed", () => {
    // #84: the README and its thumbnail.
    expect(
      selectTests([
        "README.md",
        "docs/assets/thumbnail.html",
        "docs/assets/thumbnail.png",
      ]),
    ).toEqual({ tests: "none", reason: "only documentation changed" });
    // #61: the license, which also touched the pull request template.
    expect(
      selectTests([
        ".github/pull_request_template.md",
        "CONTRIBUTING.md",
        "LICENSE",
        "README.md",
      ]),
    ).toEqual({ tests: "none", reason: "only documentation changed" });
  });

  it("runs every test when a file outside agent/, scripts/ and evals/ changed", () => {
    // 2156da8: Renovate's and pnpm's release-age settings.
    expect(selectTests(["pnpm-workspace.yaml", "renovate.json"])).toEqual({
      tests: "all",
      reason:
        "pnpm-workspace.yaml changed, which can change how every test builds or runs",
    });
    // #79: the workflow and package.json, beside documentation and a test.
    expect(
      selectTests([
        ".github/pull_request_template.md",
        ".github/workflows/ci.yml",
        "CONTRIBUTING.md",
        "README.md",
        "package.json",
        "scripts/sign-in.test.ts",
      ]),
    ).toEqual({
      tests: "all",
      reason:
        ".github/workflows/ci.yml changed, which can change how every test builds or runs",
    });
  });

  it("runs every test when a file under agent/ other than a test changed", () => {
    // #72: the environment validation and its test.
    expect(selectTests(["agent/lib/env.test.ts", "agent/lib/env.ts"])).toEqual({
      tests: "all",
      reason:
        "agent/lib/env.ts changed, and the tests that start eve compile all of agent/",
    });
    // eve compiles the agent's instructions, so they are not documentation. No
    // commit on main has changed only this file yet.
    expect(selectTests(["agent/instructions.md"])).toEqual({
      tests: "all",
      reason:
        "agent/instructions.md changed, and the tests that start eve compile all of agent/",
    });
  });

  it("leaves the choice to the import graph when only tests, scripts/ or evals/ changed", () => {
    // 2952641: one test file, isolated from the others.
    expect(selectTests(["agent/lib/observability.test.ts"])).toEqual({
      tests: "affected",
      changed: ["agent/lib/observability.test.ts"],
    });
  });
});

describe("coveredSources", () => {
  it("keeps only the changed files a whole-suite run measures", () => {
    const { include, exclude } = config.test?.coverage ?? {};
    if (include === undefined || exclude === undefined) {
      throw new Error("vitest.config.ts lists no coverage include or exclude");
    }
    // #83: tests, fixtures, eve-run extension and tool files, and documentation
    // beside one measured source file.
    expect(
      coveredSources(
        [
          "agent/caller-tools.test.ts",
          "agent/extensions/agentkit.test.ts",
          "agent/extensions/agentkit.ts",
          "agent/lib/agentkit-memory.test.ts",
          "agent/lib/agentkit-memory.ts",
          "agent/lib/scratch-app.fixtures.ts",
          "agent/lib/upstash.fixtures.ts",
          "agent/memory-tools.test.ts",
          "agent/tools/agentkit__recall_memory.ts",
          "agent/tools/agentkit__save_memory.ts",
          "docs/capabilities.md",
          "docs/configuration.md",
          "specs/enterprise-boilerplate.md",
        ],
        { include, exclude },
      ),
    ).toEqual(["agent/lib/agentkit-memory.ts"]);
  });
});

describe("describeSelection", () => {
  it("says how many test files ran and why", () => {
    expect(
      describeSelection(
        { tests: "none", reason: "only documentation changed" },
        0,
        27,
      ),
    ).toBe("Ran 0 of 27 test files: only documentation changed.");
    expect(
      describeSelection(
        {
          tests: "all",
          reason:
            "package.json changed, which can change how every test builds or runs",
        },
        27,
        27,
      ),
    ).toBe(
      "Ran all 27 test files: package.json changed, which can change how every test builds or runs.",
    );
    expect(
      describeSelection(
        {
          tests: "affected",
          changed: ["scripts/sign-in.ts", "scripts/sign-in.test.ts"],
        },
        2,
        27,
      ),
    ).toBe(
      "Ran 2 of 27 test files: those whose imports reach what changed (scripts/sign-in.ts, scripts/sign-in.test.ts), and scripts/process-boundary.test.ts, which keeps that choice sound.",
    );
  });
});
