// Gate 2's budget (CONTRIBUTING.md, "How CI checks a change"): how long a pull
// request's checks took, from GitHub's own timestamps, against 5 minutes.

const BUDGET_SECONDS = 300;

/** The fields of a job in GitHub's "list jobs for a workflow run attempt" answer that the budget reads. */
export interface WorkflowJob {
  readonly name: string;
  readonly created_at: string;
  readonly started_at: string;
  readonly completed_at: string | null;
}

interface CheckTime {
  readonly name: string;
  readonly waitedSeconds: number;
  readonly ranSeconds: number;
}

interface Budget {
  readonly checks: readonly CheckTime[];
  /** From the run's start to the last of the checks finishing. */
  readonly totalSeconds: number;
  readonly limitSeconds: number;
  readonly largest: {
    readonly name: string;
    readonly activity: string;
    readonly seconds: number;
  };
}

const secondsBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 1000;

/**
 * Times the named checks of one run attempt: each one's wait for a runner and
 * its run, and the total from the attempt's start to the last of them finishing.
 */
export function measureBudget(
  runStartedAt: string,
  jobs: readonly WorkflowJob[],
  names: readonly string[],
  limitSeconds = BUDGET_SECONDS,
): Budget {
  const finished = names.map((name) => {
    const job = jobs.find((candidate) => candidate.name === name);
    if (job?.completed_at == null) {
      throw new Error(`No job named ${name} finished in this run.`);
    }
    return { ...job, completed_at: job.completed_at };
  });

  const checks = finished.map((job) => ({
    name: job.name,
    waitedSeconds: secondsBetween(job.created_at, job.started_at),
    ranSeconds: secondsBetween(job.started_at, job.completed_at),
  }));
  const lastCompleted = Math.max(
    ...finished.map((job) => Date.parse(job.completed_at)),
  );
  const [largest] = checks
    .flatMap((check) => [
      {
        name: check.name,
        activity: "waiting for a runner",
        seconds: check.waitedSeconds,
      },
      { name: check.name, activity: "running", seconds: check.ranSeconds },
    ])
    .sort((a, b) => b.seconds - a.seconds);

  return {
    checks,
    totalSeconds: (lastCompleted - Date.parse(runStartedAt)) / 1000,
    limitSeconds,
    largest,
  };
}

export const isOverBudget = (budget: Budget) =>
  budget.totalSeconds > budget.limitSeconds;

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest} s`;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

/** The budget job's summary: a heading with the verdict, then each check's times. */
export function budgetSummary(budget: Budget): string {
  const total = formatDuration(budget.totalSeconds);
  const limit = formatDuration(budget.limitSeconds);
  const heading = isOverBudget(budget)
    ? `### Pull request checks: ${total}, over the ${limit} budget`
    : `### Pull request checks: ${total} of the ${limit} budget`;
  const rows = budget.checks.map(
    (check) =>
      `| ${check.name} | ${formatDuration(check.waitedSeconds)} | ${formatDuration(check.ranSeconds)} |`,
  );
  return [
    heading,
    "",
    "| Check | Waited for a runner | Ran |",
    "| --- | --- | --- |",
    ...rows,
    "",
    `Total, from the run's start to the last check finishing: ${total}.`,
    "",
  ].join("\n");
}

/** The error a run over the budget fails with: the total, its largest part, and what to do. */
export function overBudgetMessage(budget: Budget): string {
  const { name, activity, seconds } = budget.largest;
  return [
    `The checks took ${formatDuration(budget.totalSeconds)}, over the ${formatDuration(budget.limitSeconds)} budget.`,
    `The largest part: ${name}, ${activity} for ${formatDuration(seconds)}.`,
    "Speed up the slowest tests, or narrow what this kind of change selects in scripts/test-selection.ts.",
    "Time spent waiting for a runner is GitHub's queue: run the checks again.",
  ].join(" ");
}
