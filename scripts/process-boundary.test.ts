import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import config from "../vitest.config";

// A pull request that changes only tests, scripts/ or evals/ runs the tests
// whose imports reach a changed file, by Vitest's import graph
// (scripts/test-selection.ts, rule 4). The graph sees only what a test imports
// in its own process, so the choice holds only while no test outside agent/
// starts another process or thread, or imports a module named at run time.
// This fails when one does: widen the rule to cover it before it lands.
//
// It reads the test sources, so it catches the usual ways in, not every one: a
// child_process or worker_threads import, and a dynamic import whose argument
// is not a plain string. Comments count too, so describe such a call in words.

const crossesProcessBoundary = [
  /from\s+["'](?:node:)?(?:child_process|worker_threads)["']/,
  /(?:import|require)\s*\(\s*["'](?:node:)?(?:child_process|worker_threads)["']\s*\)/,
  /\bimport\s*\((?!\s*["'][^"'`]*["']\s*\))/,
];

const root = fileURLToPath(new URL("..", import.meta.url));

function testsOutsideAgent(): string[] {
  const include = config.test?.include ?? [];
  return include
    .filter((pattern) => !pattern.startsWith("agent/"))
    .flatMap((pattern) => globSync(pattern, { cwd: root }));
}

describe("tests outside agent/", () => {
  it("run nothing in another process, so the import graph sees all they depend on", () => {
    const files = testsOutsideAgent();
    expect(files.length).toBeGreaterThan(0);
    const crossing = files.filter((file) => {
      const source = readFileSync(join(root, file), "utf8");
      return crossesProcessBoundary.some((pattern) => pattern.test(source));
    });
    expect(crossing).toEqual([]);
  });
});
