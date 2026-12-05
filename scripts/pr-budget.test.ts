import { describe, expect, it } from "vitest";
import {
  budgetSummary,
  isOverBudget,
  measureBudget,
  overBudgetMessage,
  type WorkflowJob,
} from "./pr-budget";

// The approved CI plan's gate 2 budget: each check's wait and run time and the
// total against 5 minutes, failing over it with the total and its largest
// part. The runs are GitHub's answers for two of this repository's pull
// request runs, from before CI split into checks, when one job named ci ran
// everything; GitHub deletes runs after 90 days, so they are kept here.

// Run 46222607551, attempt 1: a typical run.
const typicalStart = "2026-11-29T03:56:54Z";
const typicalJobs: WorkflowJob[] = [
  {
    name: "ci",
    created_at: "2026-11-29T03:56:54Z",
    started_at: "2026-11-29T03:56:56Z",
    completed_at: "2026-11-29T03:57:42Z",
  },
];

// Run 45939830828, attempt 1: a test setup that hung until the run was cancelled.
const hungStart = "2026-11-27T04:25:15Z";
const hungJobs: WorkflowJob[] = [
  {
    name: "ci",
    created_at: "2026-11-27T04:25:16Z",
    started_at: "2026-11-27T04:25:17Z",
    completed_at: "2026-11-27T04:56:06Z",
  },
];

describe("measureBudget", () => {
  it("times each check's wait and run, and the total from the run's start", () => {
    const budget = measureBudget(typicalStart, typicalJobs, ["ci"]);
    expect(budget.checks).toEqual([
      { name: "ci", waitedSeconds: 2, ranSeconds: 46 },
    ]);
    expect(budget.totalSeconds).toBe(48);
    expect(isOverBudget(budget)).toBe(false);
  });

  it("finds a run over 5 minutes over the budget, and its largest part", () => {
    const budget = measureBudget(hungStart, hungJobs, ["ci"]);
    expect(budget.totalSeconds).toBe(1851);
    expect(budget.largest).toEqual({
      name: "ci",
      activity: "running",
      seconds: 1849,
    });
    expect(isOverBudget(budget)).toBe(true);
  });

  it("refuses to time a check the run does not have", () => {
    expect(() =>
      measureBudget(typicalStart, typicalJobs, ["ci", "rules"]),
    ).toThrow("No job named rules finished in this run.");
  });
});

describe("budgetSummary", () => {
  it("shows the verdict and each check's times", () => {
    expect(
      budgetSummary(measureBudget(typicalStart, typicalJobs, ["ci"])),
    ).toBe(
      [
        "### Pull request checks: 48 s of the 5 min budget",
        "",
        "| Check | Waited for a runner | Ran |",
        "| --- | --- | --- |",
        "| ci | 2 s | 46 s |",
        "",
        "Total, from the run's start to the last check finishing: 48 s.",
        "",
      ].join("\n"),
    );
    expect(budgetSummary(measureBudget(hungStart, hungJobs, ["ci"]))).toBe(
      [
        "### Pull request checks: 30 min 51 s, over the 5 min budget",
        "",
        "| Check | Waited for a runner | Ran |",
        "| --- | --- | --- |",
        "| ci | 1 s | 30 min 49 s |",
        "",
        "Total, from the run's start to the last check finishing: 30 min 51 s.",
        "",
      ].join("\n"),
    );
  });
});

describe("overBudgetMessage", () => {
  it("names the total, its largest part, and how to get back under", () => {
    expect(overBudgetMessage(measureBudget(hungStart, hungJobs, ["ci"]))).toBe(
      "The checks took 30 min 51 s, over the 5 min budget. The largest part: ci, running for 30 min 49 s. Speed up the slowest tests, or narrow what this kind of change selects in scripts/test-selection.ts. Time spent waiting for a runner is GitHub's queue: run the checks again.",
    );
  });
});
