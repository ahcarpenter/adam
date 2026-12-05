import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  budgetSummary,
  isOverBudget,
  measureBudget,
  overBudgetMessage,
  type WorkflowJob,
} from "#scripts/pr-budget";
import {
  coveredSources,
  describeSelection,
  PROCESS_BOUNDARY_GUARD,
  selectTests,
} from "#scripts/test-selection";

// The entry point for the pull request workflow's checks
// (.github/workflows/pull-request.yml). It runs git, Vitest and GitHub's API;
// what it decides is in scripts/test-selection.ts and scripts/pr-budget.ts.

const USAGE = `usage:
  node scripts/ci.ts affected-tests [--base <ref>]
      Run the tests the change since <ref> can affect (HEAD^1 by default:
      on a pull request's merge commit, the base it is tested on).
  node scripts/ci.ts budget <job>...
      Time the named jobs of this GitHub Actions run against the budget.`;

const root = fileURLToPath(new URL("..", import.meta.url));

// Resolved when a command runs Vitest, not at load: the budget job runs this
// script on bare Node, without the project's dependencies installed.
function vitestBin(): string {
  return join(
    dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
    "vitest.mjs",
  );
}

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function listTestFiles(args: string[]): string[] {
  const listed = execFileSync(
    process.execPath,
    [vitestBin(), "list", "--filesOnly", "--json", ...args],
    { cwd: root, encoding: "utf8" },
  );
  return (JSON.parse(listed) as { file: string }[]).map(({ file }) =>
    relative(root, file),
  );
}

/** Writes to the job summary on GitHub Actions, and to the log everywhere. */
function summarize(text: string): void {
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.stdout.write(text);
}

function setOutput(name: string, value: string): void {
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

interface CoverageSettings {
  test: { coverage: { include: string[]; exclude: string[] } };
}

async function affectedTests(base: string): Promise<number> {
  const changed = git(["diff", "--name-only", "--no-renames", base])
    .split("\n")
    .filter(Boolean);
  const selection = selectTests(changed);
  const total = listTestFiles([]).length;

  let vitestArgs: string[] | undefined;
  let ran = 0;
  let coverageNote =
    "Coverage: not checked, since no file it measures changed.";
  if (selection.tests === "all") {
    vitestArgs = ["run", "--coverage"];
    ran = total;
    coverageNote =
      "Coverage: the project's thresholds, with the report sent to Codecov.";
  } else if (selection.tests === "affected") {
    const files = [
      ...new Set([
        ...listTestFiles(["--changed", base]),
        PROCESS_BOUNDARY_GUARD,
      ]),
    ];
    // The settings are read from the file Vitest reads, so the partial run
    // measures exactly what a whole-suite run would among the changed files.
    const settings = (
      await import(pathToFileURL(join(root, "vitest.config.ts")).href)
    ).default as CoverageSettings;
    const present = selection.changed.filter((path) =>
      existsSync(join(root, path)),
    );
    const measured = coveredSources(present, settings.test.coverage);
    const coverageArgs = measured.flatMap((path) => [
      "--coverage.include",
      path,
    ]);
    vitestArgs = [
      "run",
      ...(measured.length > 0 ? ["--coverage", ...coverageArgs] : []),
      ...files,
    ];
    ran = files.length;
    if (measured.length > 0) {
      coverageNote = `Coverage: the thresholds, over ${measured.join(", ")} only. No report goes to Codecov, which would read a partial one as lost coverage.`;
    }
  }

  summarize(`${describeSelection(selection, ran, total)}\n\n${coverageNote}\n`);
  setOutput("upload-coverage", String(selection.tests === "all"));
  if (vitestArgs === undefined) return 0;
  return (
    spawnSync(process.execPath, [vitestBin(), ...vitestArgs], {
      cwd: root,
      stdio: "inherit",
    }).status ?? 1
  );
}

async function getJson(url: string): Promise<unknown> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "adam-ci",
    "x-github-api-version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN)
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(url, { headers });
  if (!response.ok)
    throw new Error(`GitHub answered ${response.status} for ${url}`);
  return response.json();
}

async function budget(names: string[]): Promise<number> {
  const {
    GITHUB_REPOSITORY,
    GITHUB_RUN_ID,
    GITHUB_RUN_ATTEMPT = "1",
  } = process.env;
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  if (!GITHUB_REPOSITORY || !GITHUB_RUN_ID || names.length === 0) {
    console.error(
      `${USAGE}\nIt reads GITHUB_REPOSITORY and GITHUB_RUN_ID, which GitHub Actions sets.`,
    );
    return 2;
  }
  // The attempt, not the run: a re-run is timed from its own start.
  const attempt = `${api}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}`;
  const run = (await getJson(attempt)) as { run_started_at: string };
  const { jobs } = (await getJson(`${attempt}/jobs?per_page=100`)) as {
    jobs: WorkflowJob[];
  };
  const result = measureBudget(run.run_started_at, jobs, names);
  summarize(budgetSummary(result));
  if (!isOverBudget(result)) return 0;
  console.log(
    `::error title=Over the pull request budget::${overBudgetMessage(result)}`,
  );
  return 1;
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { base: { type: "string", default: "HEAD^1" } },
});
const [command, ...rest] = positionals;
try {
  if (command === "affected-tests")
    process.exitCode = await affectedTests(values.base);
  else if (command === "budget") process.exitCode = await budget(rest);
  else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  console.log(
    `::error::${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
