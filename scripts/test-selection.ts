import { matchesGlob } from "node:path";

// Which tests a pull request runs (gate 2 in CONTRIBUTING.md, "How CI checks
// a change"). The rules are tried in order and the first that matches wins:
//
// 1. Only documentation changed: no tests. No test reads any of it.
// 2. A file outside agent/, scripts/ and evals/ changed: every test. That is
//    configuration, dependencies and workflows, any of which can change how
//    every test builds or runs; a list of the ones that cannot would not stay
//    true.
// 3. A file under agent/ other than a test changed: every test. The slowest
//    tests have eve compile all of agent/ in a child process, and one finds
//    files with readdirSync, so Vitest's import graph cannot see what they
//    depend on. A finer rule would save under 10 of the suite's 40 seconds.
// 4. Otherwise (tests, scripts/, evals/): the tests whose imports reach a
//    changed file, from Vitest's own graph. That graph is complete only while
//    no test there runs code in another process, so the guard below, which
//    keeps that true, runs with every such selection.

export type TestSelection =
  | { readonly tests: "none"; readonly reason: string }
  | { readonly tests: "all"; readonly reason: string }
  | { readonly tests: "affected"; readonly changed: readonly string[] };

export const PROCESS_BOUNDARY_GUARD = "scripts/process-boundary.test.ts";

// Markdown under agent/ is not documentation: eve compiles the instructions
// and skills there into the agent.
const DOCUMENTATION = [
  "docs/**",
  "specs/**",
  "LICENSE",
  ".github/ISSUE_TEMPLATE/**",
  ".github/CODEOWNERS",
];

function isDocumentation(path: string): boolean {
  if (path.startsWith("agent/")) return false;
  return (
    path.endsWith(".md") ||
    DOCUMENTATION.some((glob) => matchesGlob(path, glob))
  );
}

const TESTED_DIRECTORIES = ["agent/", "scripts/", "evals/"];

/** Chooses the tests for a change from the paths it touches, relative to the repository root. */
export function selectTests(changedPaths: readonly string[]): TestSelection {
  const changed = changedPaths.filter((path) => !isDocumentation(path));
  if (changed.length === 0) {
    return { tests: "none", reason: "only documentation changed" };
  }

  const outside = changed.find(
    (path) =>
      !TESTED_DIRECTORIES.some((directory) => path.startsWith(directory)),
  );
  if (outside !== undefined) {
    return {
      tests: "all",
      reason: `${outside} changed, which can change how every test builds or runs`,
    };
  }

  const agentSource = changed.find(
    (path) => path.startsWith("agent/") && !path.endsWith(".test.ts"),
  );
  if (agentSource !== undefined) {
    return {
      tests: "all",
      reason: `${agentSource} changed, and the tests that start eve compile all of agent/`,
    };
  }

  return { tests: "affected", changed };
}

/**
 * The changed files a partial run measures coverage over: those the coverage
 * settings would measure in a whole-suite run. A partial run has no data on
 * any other file, so measuring them would fail every threshold.
 */
export function coveredSources(
  changedPaths: readonly string[],
  coverage: {
    readonly include: readonly string[];
    readonly exclude: readonly string[];
  },
): string[] {
  const matchesAny = (path: string, globs: readonly string[]) =>
    globs.some((glob) => matchesGlob(path, glob));
  return changedPaths.filter(
    (path) =>
      matchesAny(path, coverage.include) && !matchesAny(path, coverage.exclude),
  );
}

/** The job summary's first line: how many test files ran, and why those. */
export function describeSelection(
  selection: TestSelection,
  ran: number,
  total: number,
): string {
  switch (selection.tests) {
    case "none":
      return `Ran 0 of ${total} test files: ${selection.reason}.`;
    case "all":
      return `Ran all ${total} test files: ${selection.reason}.`;
    case "affected":
      return `Ran ${ran} of ${total} test files: those whose imports reach what changed (${selection.changed.join(", ")}), and ${PROCESS_BOUNDARY_GUARD}, which keeps that choice sound.`;
  }
}
